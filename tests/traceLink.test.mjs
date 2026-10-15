import {selectedFeaturePeak,selectedFeatureImPeak} from '../src/traceLink.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runKey,traceRunKey,traceRequest,traceFileForRun} from '../src/traceLink.ts';
const columns=[
 {kind:'run',label:'filename',sourceIndex:0},
 {kind:'peptide',label:'FullPeptideName',sourceIndex:1},
 {kind:'charge',label:'Charge',sourceIndex:2},
];
test('explicit modified peptidoform + charge is required when precursor ID absent',()=>{
  const request=traceRequest(columns,['/data/RunA.d.zip','PEPT[+80]IDEK','2']);
  assert.equal(request.error,'');
  assert.deepEqual(request.request,{run:'/data/RunA.d.zip',precursorId:null,modifiedSequence:'PEPT[+80]IDEK',precursorCharge:2,featureId:null});
  assert.match(traceRequest(columns,['RunA','PEPTIDEK','']).error,/requires/);
  assert.match(traceRequest(columns.map(c=>c.kind==='peptide'?{...c,label:'Sequence'}:c),['RunA','PEPTIDEK','2']).error,/requires/);
});
test('exact integer precursor ID permits missing charge and modified sequence',()=>{
  const cols=[{kind:'run',label:'source_file',sourceIndex:0},{kind:'precursorId',label:'PRECURSOR_ID',sourceIndex:1}];
  assert.equal(traceRequest(cols,['RunA.raw','123']).request?.precursorId,'123');
  assert.equal(traceRequest(cols,['RunA.raw','9007199254740993']).request?.precursorId,'9007199254740993');
  assert.equal(traceRequest(cols,['RunA.raw','9223372036854775808']).request,null);
});
test('strict run stem matching refuses prefixes and multiple candidate files',()=>{
  assert.equal(runKey('/folder/RunA.d.zip'),'runa');
  assert.equal(traceRunKey('RunA.chrom.xic'),'runa');
  const files=[
    {kind:'xic',path:'/a/RunA.chrom.xic',name:'RunA.chrom.xic'},
    {kind:'xic',path:'/a/RunA2.chrom.xic',name:'RunA2.chrom.xic'},
    {kind:'xim',path:'/a/RunA.mobi.xim',name:'RunA.mobi.xim'},
  ];
  assert.equal(traceFileForRun(files,'RunA.d','xic').file?.name,'RunA.chrom.xic');
  assert.equal(traceFileForRun(files,'RunA.d','xim').file?.name,'RunA.mobi.xim');
  assert.equal(traceFileForRun(files,'RunA3.d','xic').file,null);
  assert.match(traceFileForRun([...files,{...files[0],path:'/b/RunA.chrom.xic'}],'RunA.d','xic').error,/Multiple/);
});

test('64-bit OpenMS FEATURE_ID is preserved exactly for mobilogram matching',()=>{
  const cols=[...columns,{kind:'precursorId',label:'precursor_id',sourceIndex:3},{kind:'featureId',label:'feature_id',sourceIndex:4}];
  const request=traceRequest(cols,['RunA.d','PEPTIDEK','2','144','8486034102168147588']);
  assert.equal(request.request?.featureId,'8486034102168147588');
  assert.equal(JSON.parse(JSON.stringify(request.request)).featureId,'8486034102168147588');
});


test('selected RT peak requires exact feature, run and valid bounds; IM zero never used',()=>{
  const columns=['run','featureId','rt','rtLeft','rtRight','imLeft','imRight'].map((kind,i)=>({kind,label:kind,sourceIndex:i}));
  const row=['runA','9007199254740993','175.810','170.016','182.020','0','0'];
  assert.deepEqual(selectedFeaturePeak(columns,row),{left:170.016,right:182.020,apex:175.810});
  assert.equal(selectedFeaturePeak(columns,['runA','','175.810','170.016','182.020','0','0']),null);
  assert.equal(selectedFeaturePeak(columns,['runA','1','175.810','0','0','0','0']),null);
  assert.equal(selectedFeaturePeak(columns,['runA','1','175.810','176','182','0','0']),null);
  assert.equal(selectedFeaturePeak(columns,['runA','1','NaN','170','182','0','0']),null);
});

test('IM peak region uses exact selected feature and positive ordered 1/K0 boundaries',()=>{
  const cols=['run','featureId','imApex','imLeft','imRight'].map((kind,i)=>({kind,label:kind,sourceIndex:i}));
  const valid=['run.d','7326193046122187822','1.021089072303252','1.007575800000001','1.057468200000001'];
  assert.deepEqual(selectedFeatureImPeak(cols,valid),{left:1.007575800000001,right:1.057468200000001,apex:1.021089072303252});
  assert.equal(selectedFeatureImPeak(cols,['run.d','1','1.02','0','0']),null);
  assert.equal(selectedFeatureImPeak(cols,['run.d','1','1.02','1.03','1.03']),null);
  assert.equal(selectedFeatureImPeak(cols,['run.d','1','1.02','1.07','1.03']),null);
  assert.equal(selectedFeatureImPeak(cols,['run.d','1','NaN','1.0','1.1'])?.apex,null);
  assert.equal(selectedFeatureImPeak(cols,['run.d','','1.02','1','1.1']),null);
  assert.equal(selectedFeatureImPeak(cols,['','1','1.02','1','1.1']),null);
  assert.equal(selectedFeatureImPeak(cols,['run.d','1','','1','1.1'])?.apex,null);
});

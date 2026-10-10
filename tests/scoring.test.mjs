import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreSeries,scoreCutoffFraction,scoredWindowOffset,tooltipAtPoint} from '../src/scoring.ts';

test('rank-1 target/decoy histogram normalizes each population independently',()=>{
  const qc={source:'sample',targetCount:8,decoyCount:2,missingScore:0,missingPrecursor:0,lower:0,upper:2,bins:[{x:0.5,target:4,decoy:1},{x:1.5,target:4,decoy:1}]};
  assert.deepEqual(scoreSeries(qc,true).map(x=>[x.target,x.decoy]),[[50,50],[50,50]]);
  assert.deepEqual(scoreSeries(qc,false).map(x=>[x.target,x.decoy]),[[4,1],[4,1]]);
});

import {scoredTraceCells,SCORED_TRACE_COLUMNS} from '../src/scoring.ts';
import {traceRequest,selectedFeaturePeak,selectedFeatureImPeak} from '../src/traceLink.ts';

test('stored scored candidate preserves 64-bit identity through existing trace linker',()=>{
  const candidate={featureId:'9007199254740993',precursorId:'58110',run:'run_5.mzML',runId:'5',
    peptide:'GALQNIIPASTGAAK',charge:2,decoy:false,rank:1,score:4,qValue:0.005,
    rt:199.038,rtLeft:193.818,rtRight:214.876};
  const cells=scoredTraceCells(candidate);
  assert.equal(traceRequest(SCORED_TRACE_COLUMNS,cells).request?.featureId,candidate.featureId);
  assert.deepEqual(selectedFeaturePeak(SCORED_TRACE_COLUMNS,cells),{left:193.818,right:214.876,apex:199.038});
});

test('stored 1% score threshold is only positioned when it lies on the displayed axis',()=>{
  const qc={lower:-4,upper:4};
  assert.equal(scoreCutoffFraction(qc,0),0.5);
  assert.equal(scoreCutoffFraction(qc,4),1);
  assert.equal(scoreCutoffFraction(qc,null),null);
  assert.equal(scoreCutoffFraction(qc,NaN),null);
  assert.equal(scoreCutoffFraction(qc,5),null);
  assert.equal(scoreCutoffFraction({lower:2,upper:2},2),null);
});

test('virtual scored windows use bounded native queries without paging controls',()=>{
  assert.equal(scoredWindowOffset(0),0);
  assert.equal(scoredWindowOffset(49*35),0);
  assert.equal(scoredWindowOffset(100*35),50);
  assert.equal(scoredWindowOffset(129396*35),129300);
});
test('hover annotation remains beside its datapoint and within plot limits',()=>{
  for (const [x,y] of [[55,20],[758,24],[400,160],[745,228]]) {
    const tip=tooltipAtPoint(x,y,170,45,55,760,20,234);
    assert.ok(tip.x>=55&&tip.x+170<=760);
    assert.ok(tip.y>=20&&tip.y+45<=234);
    assert.ok(tip.y!==20 || y < 75);
  }
});
test('scored trace cells retain supplied peptide and exact IDs',()=>{
  const row={run:'/data/RunA.mzML',runId:'7027848421607439534',featureId:'8815506927253494380',
    precursorId:'40740',peptide:'PEPT(UniMod:35)IDEK',charge:2,decoy:false,rank:1,
    score:2.4,qValue:0.02,rt:234.36,rtLeft:230.22,rtRight:240.148};
  const cells=scoredTraceCells(row);
  assert.equal(cells[1],'PEPT(UniMod:35)IDEK');
  assert.equal(cells[4],row.featureId);
  assert.equal(cells[0],row.run);
});

test('scored rows carry optional authoritative IM bounds through trace selection',()=>{
  const row={run:'run_5.mzML',runId:'5',featureId:'7326193046122187822',precursorId:'58110',peptide:'PMFIVNTNVPR',charge:2,
    decoy:false,rank:1,score:5,qValue:.001,rt:199.038,rtLeft:193.818,rtRight:214.876,
    imApex:1.021089072303252,imLeft:1.007575800000001,imRight:1.057468200000001};
  const cells=scoredTraceCells(row);
  assert.equal(traceRequest(SCORED_TRACE_COLUMNS,cells).request?.featureId,row.featureId);
  assert.deepEqual(selectedFeatureImPeak(SCORED_TRACE_COLUMNS,cells),{left:row.imLeft,right:row.imRight,apex:row.imApex});
  assert.equal(selectedFeatureImPeak(SCORED_TRACE_COLUMNS,scoredTraceCells({...row,imLeft:0,imRight:0})),null);
});

test('enlarged hover annotation remains inside chart area at plot edges',()=>{
  for(const [x,y] of [[55,20],[758,24],[400,160],[745,228]]){
    for(const [w,h] of [[254,64],[242,62]]){
      const p=tooltipAtPoint(x,y,w,h,55,760,20,234);
      assert.ok(p.x>=55&&p.x+w<=760);
      assert.ok(p.y>=20&&p.y+h<=234);
    }
  }
});

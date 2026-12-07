import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildArgs,migrateConfig,DEFAULT_CONFIG,validateAdvanced,splitArgs} from '../src/command.ts';
import {readResults} from '../src/results.ts';
import {traceRequest,selectedFeaturePeak,comparableXicRuns,traceFileForRun} from '../src/traceLink.ts';
import {xicFromPeakMap,ximFromPeakMap,spectrumFromPeakMap,rtImHeatmap,nearestScan} from '../src/peakMap.ts';

const base={...DEFAULT_CONFIG,executable:'/opt/OpenDIA',rawFiles:['/data/a.d'],outputDir:'/out'};

test('library references map to -lib and FASTA to -fasta with FASTA-only options',()=>{
  const lib=buildArgs({...base,reference:'/lib/hela.pqp',missedCleavages:2,reportQ:0.05});
  assert.deepEqual(lib.slice(0,6),['-in','/data/a.d','-lib','/lib/hela.pqp','-out_dir','/out']);
  assert.ok(lib.includes('-report:peakmaps_out'));
  assert.ok(!lib.some(a=>a.startsWith('-fasta_library:')),'FASTA options are not sent with -lib');
  assert.deepEqual(lib.slice(lib.indexOf('-report:q'),lib.indexOf('-report:q')+2),['-report:q','0.05']);
  const fasta=buildArgs({...base,reference:'/db/human.fasta',prefilterPairs:400000,fastaInstrument:'timsTOF',peakmapsOut:false,peakmapsQ:0.05});
  assert.equal(fasta[2],'-fasta');
  assert.ok(fasta.includes('-fasta_library:prefilter_pairs')&&fasta.includes('400000'));
  assert.ok(fasta.includes('timsTOF'));
  assert.ok(!fasta.includes('-report:peakmaps_out')&&!fasta.includes('-report:peakmaps_q'));
});

test('FASTA digestion and modifications: only changed values are sent, an empty list is allowed, bad names are refused',async()=>{
  const flags=args=>args.filter(a=>/enzyme|_mods/.test(a));
  assert.deepEqual(flags(buildArgs({...base,reference:'/db/h.fasta'})),[],'defaults send nothing');
  const args=buildArgs({...base,reference:'/db/h.fasta',enzyme:'Lys-C',maxVariableMods:2,fixedMods:[],variableMods:['Oxidation (M)','Phospho (S)','Ala->Arg (A)']});
  assert.deepEqual(args.slice(args.indexOf('-fasta_library:fixed_mods'),args.indexOf('-fasta_library:fixed_mods')+5),
    ['-fasta_library:fixed_mods','-fasta_library:variable_mods','Oxidation (M)','Phospho (S)','Ala->Arg (A)']);
  assert.ok(args.includes('Lys-C')&&args.includes('-fasta_library:max_variable_mods'));
  assert.deepEqual(flags(buildArgs({...base,reference:'/lib/a.pqp',enzyme:'Lys-C',variableMods:[]})),[],'not sent with -lib');
  assert.throws(()=>buildArgs({...base,reference:'/db/h.fasta',enzyme:'Bogus'}),/Unknown enzyme/);
  assert.throws(()=>buildArgs({...base,reference:'/db/h.fasta',variableMods:['Acetyl (Protein N-term)']}),/residue modification/);
  assert.throws(()=>buildArgs({...base,reference:'/db/h.fasta',variableMods:['-in (X)']}),/residue modification/);
  assert.throws(()=>buildArgs({...base,reference:'/db/h.fasta',variableMods:['Carbamidomethyl (C)']}),/both fixed and variable/);
  assert.throws(()=>validateAdvanced(splitArgs('-fasta_library:variable_mods x')),/managed/);
  assert.deepEqual(migrateConfig({fixedMods:null,variableMods:[1]}).variableMods,['Oxidation (M)']);
  const known=(await import('../resources/unimod-mods.json',{with:{type:'json'}})).default;
  for(const mod of ['Carbamidomethyl (C)','Oxidation (M)','Phospho (S)','Phospho (T)','Phospho (Y)','Deamidated (N)'])assert.ok(known.includes(mod),mod);
  assert.ok(known.every(mod=>buildArgs({...base,reference:'/db/h.fasta',variableMods:[mod],fixedMods:[]})),'every listed name passes the check');
});

test('invalid values and GUI-owned advanced flags are rejected',()=>{
  assert.throws(()=>buildArgs({...base,reference:'/lib/a.pqp',reportQ:2}),/between 0 and 1/);
  assert.throws(()=>buildArgs({...base,reference:'/db/a.fasta',minLength:20,maxLength:10}),/length/);
  assert.ok(!buildArgs({...base,reference:'/db/a.fasta',libraryDecoys:'predict'}).includes('-library:decoys'));
  assert.throws(()=>validateAdvanced(splitArgs('-lib other.pqp')),/managed/);
  assert.throws(()=>validateAdvanced(splitArgs('-report:q 0.1')),/managed/);
  assert.doesNotThrow(()=>validateAdvanced(splitArgs('-extraction:max_peaks 3 -scoring:seed -1')));
});

test('saved drafts of the former OpenSWATH-based CLI migrate to defaults',()=>{
  const old=migrateConfig({executable:'/x',rawFiles:['/r.mzML'],reference:'/l.pqp',libraryMode:'auto',writeChromatograms:true,threads:4,reportQ:'bad'});
  assert.equal(old.threads,4);
  assert.equal(old.reportQ,null);
  assert.equal(old.peakmapsOut,true);
  assert.ok(!('libraryMode' in old));
});

const PRECURSORS=['feature_id\trun\tprecursor_id\tsequence\tunmodified_sequence\tcharge\tproteins\tgenes\trt_apex\trt_start\trt_end\tarea\tquantity_type\tdiscriminant_score\trun_q_value\tglobal_q_value\tdecoy',
  '-5389630825375649985\trun1\t1375762\tHEEAPGHRPTTNPNASK\tHEEAPGHRPTTNPNASK\t4\tP1\tNA\t65.86\t64.9\t66.8\t1000\traw_ms2_area\t3.2\t0.001\t0.002\tfalse',
  '-2679355200859996441\trun1\t37\tAAEPDGPHK\tAAEPDGPHK\t2\tDECOY_Q96GC6\tNA\t83.8\t82.9\t86.7\t744\traw_ms2_area\t2.0\t0.7\t0.7\ttrue'].join('\n');

test('OpenDIA precursors.tsv links rows to signed feature IDs and peak boundaries',async()=>{
  const data=await readResults(new Blob([PRECURSORS]));
  const kinds=Object.fromEntries(data.columns.map(c=>[c.kind,c.label]));
  assert.equal(kinds.q,'run_q_value');
  assert.equal(kinds.peptide,'sequence');
  assert.equal(kinds.sequence,'unmodified_sequence');
  assert.equal(kinds.protein,'proteins');
  assert.equal(kinds.rtLeft,'rt_start');
  assert.equal(data.thresholdCounts.at1pct.rows,1,'decoys are excluded from identification counts');
  const {request}=traceRequest(data.columns,data.rows[0].cells);
  assert.deepEqual(request,{run:'run1',precursorId:'1375762',modifiedSequence:'HEEAPGHRPTTNPNASK',precursorCharge:4,featureId:'-5389630825375649985'});
  assert.deepEqual(selectedFeaturePeak(data.columns,data.rows[0].cells),{left:64.9,right:66.8,apex:65.86});
});

test('XIPM files are preferred for run lookup and multi-run comparison',()=>{
  const files=[{kind:'xipm',path:'/o/run1.xipm',name:'run1.xipm'},{kind:'xipm',path:'/o/run2.xipm',name:'run2.xipm'},{kind:'xic',path:'/o/run1.chrom.xic',name:'run1.chrom.xic'}];
  assert.equal(traceFileForRun(files,'/data/run1.d','xipm').file.path,'/o/run1.xipm');
  assert.deepEqual(comparableXicRuns(files,'run2').map(r=>[r.key,r.file?.path]),[['run2','/o/run2.xipm'],['run1','/o/run1.xipm']]);
});

const channel=(over)=>({label:'MS2 500.0000',msLevel:2,precursorId:'7',transitionId:'700',featureId:'-1',modifiedSequence:'PEPTIDEK',precursorCharge:2,decoy:false,
  targetMz:500,targetRt:11,targetIm:0.9,rtStart:9,rtEnd:13,mz:[],rt:[],im:[],intensity:[],...over});
const map={matchedRows:3,skippedRows:0,truncated:false,channels:[
  channel({label:'MS1 450.0000',msLevel:1,transitionId:null,targetMz:450,mz:[450,450.001],rt:[10.5,11.5],im:[0.9,0.91],intensity:[50,70]}),
  channel({mz:[500,500.001,500],rt:[10,10,12],im:[0.88,0.9,0.92],intensity:[1,2,4]}),
  channel({label:'MS2 600.0000',transitionId:'701',targetMz:600,mz:[600],rt:[11],im:[0.9],intensity:[8]}),
]};

test('XIC zero-fills scans of the same MS level and sums mobility points of one scan',()=>{
  const xic=xicFromPeakMap(map);
  assert.equal(xic.traces.length,3);
  assert.deepEqual(xic.traces[1].x,[10,11,12]);
  assert.deepEqual(xic.traces[1].y,[3,0,4]);
  assert.deepEqual(xic.traces[2].y,[0,8,0]);
  assert.deepEqual(xic.traces[0].x,[10.5,11.5],'MS1 keeps its own scans');
  assert.equal(xic.traces[1].label,'PEPTIDEK · MS2 500.0000');
});

test('XIM, spectrum and RT x 1/K0 map derive from the same points',()=>{
  const xim=ximFromPeakMap(map,{left:9.5,right:10.5},4);
  const ms2=xim.traces[1];
  assert.equal(ms2.y.reduce((a,b)=>a+b,0),3,'only points inside the peak');
  assert.equal(nearestScan(map,2,10.9),11);
  assert.deepEqual(spectrumFromPeakMap(map,2,10).map(s=>[s.mz,s.intensity]),[[500,1],[500.001,2]]);
  assert.deepEqual(spectrumFromPeakMap(map,2,{left:9,right:13}).map(s=>[s.mz,s.intensity]),[[500,5],[500.001,2],[600,8]]);
  const heat=rtImHeatmap(map,c=>c.msLevel===2,4);
  assert.deepEqual(heat.rt,[10,11,12]);
  assert.equal(heat.values.flat().reduce((a,b)=>a+b,0),15);
  assert.equal(ximFromPeakMap({...map,channels:map.channels.map(c=>({...c,im:[]}))},null),null);
});

test('fragment evidence: share, co-elution, mass error and ion mobility offset inside the peak',async()=>{
  const {fragmentEvidence}=await import('../src/peakMap.ts');
  const shape=[1,4,9,4,1];
  const rt=[10,11,12,13,14];
  const good=(label,mz,scale,ppm)=>channel({label,targetMz:mz,rt,mz:rt.map(()=>mz*(1+ppm/1e6)),im:rt.map(()=>0.91),intensity:shape.map(v=>v*scale)});
  const m={matchedRows:1,skippedRows:0,truncated:false,channels:[
    good('MS2 500.0000',500,2,5),good('MS2 600.0000',600,1,5),good('MS2 700.0000',700,1,5),
    channel({label:'MS2 800.0000',targetMz:800,rt,mz:rt.map(()=>800),im:rt.map(()=>0.95),intensity:[9,4,1,4,9]}),
  ]};
  const ev=fragmentEvidence(m,{left:10,right:14});
  const byLabel=Object.fromEntries(ev.map(e=>[e.label,e]));
  assert.ok(byLabel['MS2 500.0000'].coelution>0.95,'fragments with the same shape co-elute');
  assert.ok(byLabel['MS2 800.0000'].coelution<0,'an inverted (interfered) fragment does not');
  assert.ok(Math.abs(byLabel['MS2 600.0000'].ppm-5)<1e-6);
  assert.ok(Math.abs(byLabel['MS2 800.0000'].imOffset-0.05)<1e-9);
  assert.ok(Math.abs(ev.reduce((s,e)=>s+e.share,0)-1)<1e-9,'shares of MS2 signal sum to 1');
  const cropped=rtImHeatmap(m,c=>c.msLevel===2,4,{left:11,right:12});
  assert.deepEqual(cropped.rt,[11,12]);
});

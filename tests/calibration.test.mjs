import test from 'node:test';
import assert from 'node:assert/strict';
import {anchorRows, densities, distinctRunLabels, interpolate, mobilityPoints, ms2Model, niceTicks, parseCalibration, rtUnit, signed, thin} from '../src/calibration.ts';

// Shape of a real OpenDIA <run>.calibration.json (values shortened).
const report = {
  version:1,
  options:{search_ppm:15},
  stage1:{map_knots_library_rt:[4.17,8.07,90],map_knots_run_rt_s:[91.7,100.2,320]},
  rt:{knots_library_rt:[-2.7,40,78.6],knots_run_rt_s:[71.5,180,319.6],sigma_s:2.07,anchors_used:9548,
    abs_residual_p95_s:4.2,tolerance_half_width_s:9.06,run_span_s:337.25},
  ms2_mz:{offset_ppm:0.2177113298,sigma_ppm:7.875,tolerance_half_width_ppm:5.199161878,points:161071,
    signal_weights:[0.3048320728,0.1132830895],signal_sigmas_ppm:[4.916453995,4.916453995],background_share:0.5818848376},
  peak_boundary:{half_widths:1.14,peaks:9542,distance:[1,1.25,1.5],signal_share:[0.57,0.45,0.33]},
  im:{available:true,intercept_vssc:-0.0294,slope:1.0501,tolerance_half_width_vssc:0.0382,points:9553},
};

test('a full report parses into every model', ()=>{
  const run=parseCalibration({run:'A',file:'A.calibration.json',report,error:null});
  assert.equal(run.error,null);
  assert.equal(run.rt.anchors,9548);
  assert.deepEqual(run.rt.stage1.library,[4.17,8.07,90]);
  assert.equal(run.ms2.searchPpm,15);
  assert.equal(run.ms2.weights.length,2);
  assert.equal(run.imAvailable,true);
  assert.equal(run.im.slope,1.0501);
  assert.equal(run.boundary.cap,1.14);
  assert.equal(run.ms1,null,'reports without ms1_mz have no MS1 model');
});

test('the MS1 mass model is read like the fragment model, and skipped when MS1 was not calibrated', ()=>{
  // From a real OpenDIA 0.1.0-alpha.3 report (Exploris 480).
  const ms1_mz={available:true,offset_ppm:2.336244141,sigma_ppm:0.9040530436,tolerance_half_width_ppm:4.928012421,points:85832,
    window_limited:false,signal_weights:[0.6534713898,0.2970472187],signal_sigmas_ppm:[0.6727851358,1.817161788],background_share:0.04948139145};
  const {ms1}=parseCalibration({run:'A',file:'',report:{...report,ms1_mz},error:null});
  assert.equal(ms1.offsetPpm,2.336244141);
  assert.equal(ms1.searchPpm,15);
  assert.equal(ms1.points,85832);
  const inside=ms2Model(ms1,30001).filter(p=>p.signal>=p.background);
  assert.ok(Math.abs((inside.at(-1).x-inside[0].x)/2-ms1.tolerancePpm)<0.01);
  assert.equal(parseCalibration({run:'A',file:'',report:{...report,ms1_mz:{...ms1_mz,available:false}},error:null}).ms1,null);
});

test('the fragment mass model crosses background at the stored tolerance', ()=>{
  const {ms2}=parseCalibration({run:'A',file:'',report,error:null});
  const model=ms2Model(ms2,30001);
  const inside=model.filter(p=>p.signal>=p.background);
  const halfWidth=(inside.at(-1).x-inside[0].x)/2;
  assert.ok(Math.abs(halfWidth-ms2.tolerancePpm)<0.01,`half width ${halfWidth}`);
});

test('missing or broken parts do not break the run', ()=>{
  const partial=parseCalibration({run:'B',file:'',report:{rt:{knots_library_rt:[1],knots_run_rt_s:[2]},im:{available:false},ms2_mz:{offset_ppm:1,sigma_ppm:3,background_share:0.5}},error:null});
  assert.equal(partial.rt,null);
  assert.equal(partial.imAvailable,false);
  assert.equal(partial.im,null);
  assert.deepEqual(partial.ms2.weights,[0.5]);
  assert.equal(partial.boundary,null);
  const bad=parseCalibration({run:'C',file:'',report:null,error:'The report is not valid JSON'});
  assert.equal(bad.error,'The report is not valid JSON');
  assert.equal(bad.rt,null);
});

test('plot helpers', ()=>{
  assert.equal(interpolate([0,10],[0,100],5),50);
  assert.equal(interpolate([0,10],[0,100],-1),0);
  assert.equal(interpolate([0,10],[0,100],20),100);
  assert.deepEqual(niceTicks(0,100,5),[0,20,40,60,80,100]);
  assert.deepEqual(niceTicks(0.6,1.6,6),[0.6,0.8,1,1.2,1.4,1.6]);
  assert.deepEqual(niceTicks(-15,15,6),[-15,-10,-5,0,5,10,15]);
  assert.equal(rtUnit({runSpanS:337,run:[]}).label,'s');
  assert.equal(rtUnit({runSpanS:7200,run:[]}).label,'min');
  assert.equal(signed(0.22,2),'+0.22');
  assert.equal(signed(-0.03,2),'-0.03');
  assert.equal(signed(0.001,2),'0.00');
});

test('run labels keep only the parts that differ', ()=>{
  assert.deepEqual(distinctRunLabels(['2026_HeLa_A_rep_01','2026_HeLa_B_rep_02']),['A_01','B_02']);
  assert.deepEqual(distinctRunLabels(['20200505_Evosep_S3-A1_1_2737','20200505_Evosep_S3-A2_1_2738']),['A1_2737','A2_2738']);
  assert.deepEqual(distinctRunLabels(['exp_ctrl_1','exp_treated_long_1']),['ctrl','treated_long']);
  assert.deepEqual(distinctRunLabels(['only']),['only']);
  assert.deepEqual(distinctRunLabels(['a_b','a.b']),['a_b','a.b']);
});

test('Parquet evidence passes through, and its helpers order and scale it', ()=>{
  const evidence={panelTargets:4,panelDecoys:4,presentTargets:3,presentDecoys:2,anchors:3,anchorsUsed:2,libraryRtRange:[0,90],libraryImRange:null,
    anchor:{precursorId:['1','2','3'],sequence:['PEPTIDE',null,'AAA'],charge:[2,null,3],libraryRt:[10,20,30],runRt:[100,150,400],residual:[1,-3,90],q:[0.001,0.01,0.02],correlation:[0.9,0.8,0.7],used:[true,true,false]},
    rtResidual:{lower:-10,upper:10,target:[1,2],decoy:[0,1]},ms2Ppm:{lower:-15,upper:15,counts:[1,3,0],total:4}};
  const run=parseCalibration({run:'A',file:'A.calibration.parquet',report:{...report,version:2},error:null,evidence});
  assert.equal(run.version,2);
  assert.equal(run.evidence,evidence);
  assert.equal(parseCalibration({run:'B',file:'B.calibration.json',report,error:null}).evidence,null);
  assert.deepEqual(anchorRows(evidence).map(r=>[r.id,r.used]),[['3',false],['2',true],['1',true]]);
  const d=densities(evidence.ms2Ppm);
  assert.deepEqual(d.map(b=>[b.x0,b.x1]),[[-15,-5],[-5,5],[5,15]]);
  assert.ok(Math.abs(d.reduce((sum,b)=>sum+b.density*(b.x1-b.x0),0)-1)<1e-12,'densities integrate to 1');
  assert.deepEqual(thin(5,10),[0,1,2,3,4]);
  assert.deepEqual(thin(10,3),[0,4,8]);
});

test('mobility points pair library and measured 1/K0 and skip missing values', ()=>{
  const anchor={precursorId:['1','2','3'],sequence:[null,null,null],charge:[null,null,null],libraryRt:[1,2,3],runRt:[1,2,3],residual:[0,0,0],q:[0,0,0],correlation:[1,1,1],used:[true,false,true],
    libraryIm:[0.9,1.1,null],runIm:[0.95,1.0,1.2]};
  const points=mobilityPoints({anchor});
  assert.equal(points.length,2);
  assert.ok(Math.abs(points[0][1]-0.05)<1e-12 && points[0][2]===true);
  assert.ok(Math.abs(points[1][1]+0.1)<1e-12 && points[1][2]===false);
  assert.deepEqual(mobilityPoints({anchor:{...anchor,libraryIm:undefined}}),[]);
  assert.deepEqual(mobilityPoints(null),[]);
});

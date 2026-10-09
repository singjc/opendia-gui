import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inspectNearest,nearestScreenPoint,restrictView} from '../src/traceMath.ts';

test('hover uses actual sampled coordinates and intensities, not interpolated traces',()=>{
  const trace={x:[19,20,21,22],y:[1,8,3,2]};
  assert.deepEqual(inspectNearest(trace,20.2),{index:1,x:20,y:8});
  assert.deepEqual(inspectNearest(trace,21.8),{index:3,x:22,y:2});
  assert.deepEqual(inspectNearest(trace,-100),{index:0,x:19,y:1});
  assert.deepEqual(inspectNearest(trace,100),{index:3,x:22,y:2});
  assert.equal(inspectNearest({x:[],y:[]},100),null);
  assert.equal(inspectNearest({x:[1],y:[]},100),null);
});
test('zoom and pan cannot leave measured coordinate extent',()=>{
  const full={min:10,max:50};
  assert.deepEqual(restrictView({min:20,max:30},full),{min:20,max:30});
  assert.deepEqual(restrictView({min:5,max:15},full),{min:10,max:20});
  assert.deepEqual(restrictView({min:45,max:55},full),{min:40,max:50});
  assert.deepEqual(restrictView({min:-100,max:100},full),full);
  const small=restrictView({min:25,max:25},full);
  assert.equal(small.min,25);
  assert.ok(small.max>small.min);
});

test('2D cursor picks nearby measured point rather than highest same-x trace',()=>{
  const traces=[{x:[0,1,2],y:[12,12,12]},{x:[0,1,2],y:[2,2,2]}];
  const project=(x,y)=>[x*100,y*10];
  const nearLow=nearestScreenPoint(traces,1,101,21,project);
  assert.equal(nearLow?.traceIndex,1);
  assert.equal(nearLow?.x,1);
  assert.equal(nearLow?.y,2);
  assert.equal(nearestScreenPoint(traces,1,100,65,project),null);
});

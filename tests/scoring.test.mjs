import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreSeries} from '../src/scoring.ts';

test('rank-1 target/decoy histogram normalizes each population independently',()=>{
  const qc={source:'sample',targetCount:8,decoyCount:2,missingScore:0,missingPrecursor:0,lower:0,upper:2,bins:[{x:0.5,target:4,decoy:1},{x:1.5,target:4,decoy:1}]};
  assert.deepEqual(scoreSeries(qc,true).map(x=>[x.target,x.decoy]),[[50,50],[50,50]]);
  assert.deepEqual(scoreSeries(qc,false).map(x=>[x.target,x.decoy]),[[4,1],[4,1]]);
});

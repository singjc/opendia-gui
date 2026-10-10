import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreSeries,scoreCutoffFraction} from '../src/scoring.ts';

test('rank-1 target/decoy histogram normalizes each population independently',()=>{
  const qc={source:'sample',targetCount:8,decoyCount:2,missingScore:0,missingPrecursor:0,lower:0,upper:2,bins:[{x:0.5,target:4,decoy:1},{x:1.5,target:4,decoy:1}]};
  assert.deepEqual(scoreSeries(qc,true).map(x=>[x.target,x.decoy]),[[50,50],[50,50]]);
  assert.deepEqual(scoreSeries(qc,false).map(x=>[x.target,x.decoy]),[[4,1],[4,1]]);
});

import {scoredTraceCells,SCORED_TRACE_COLUMNS} from '../src/scoring.ts';
import {traceRequest,selectedFeaturePeak} from '../src/traceLink.ts';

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

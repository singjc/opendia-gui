import test from 'node:test';
import assert from 'node:assert/strict';
import {proteinAccessions,planBiologyLookup} from '../src/assistantBiologyPlan.ts';
const evidence = `USER-AUTHORISED READ-ONLY RESULTS TSV LOOKUP\nLowest observed feature q-value: 0.0000665863; 2023 distinct protein label(s) TIED at this minimum in the scanned rows.\n1. protein=A0AVT1; feature_q=0.0000665863\n2. protein=P05067; feature_q=0.0000665863\n3. protein=Q9Y6K9; feature_q=0.0000665863`;
test('direct user accession routes biological questions to authoritative UniProt', () => {
 assert.deepEqual(proteinAccessions('Tell me about A0AVT1 and P05067'), ['A0AVT1','P05067']);
 const plan=planBiologyLookup('What is the biological function of A0AVT1?',[], '');
 assert.equal(plan?.kind,'lookup');assert.equal(plan.mode,'uniprot');assert.deepEqual(plan.identifiers,['A0AVT1']);
});
test('reference uses prior user identifier, never a model-invented identity', () => {
 const history=[{role:'assistant',content:'The protein A0AVT1 is viral.'},{role:'user',content:'What is the biological role of that protein?'}];
 assert.deepEqual(planBiologyLookup('What is the biological role of that protein?',history,evidence).identifiers,['A0AVT1']);
 assert.equal(planBiologyLookup('What is the biological role of that protein?',history,'')?.kind,'unresolved');
 assert.deepEqual(planBiologyLookup('What is the biological role of that protein?',[{role:'user',content:'Tell me about A0AVT1'}],evidence).identifiers,['A0AVT1']);
});
test('protein set uses explicitly disclosed tie sample, not an invented top ranked protein',()=>{
 const plan=planBiologyLookup('What are the biological functions of top proteins?',[],evidence);
 assert.deepEqual(plan.identifiers,['A0AVT1','P05067']);assert.match(plan.selectionNotice,/NOT a scientifically ranked/);
 const network=planBiologyLookup('What interactions exist in the identified protein set?',[],evidence);
 assert.equal(network.mode,'string');assert.deepEqual(network.identifiers,['A0AVT1','P05067','Q9Y6K9']);
});
test('technical questions do not contact biology endpoints and unknown context fails closed',()=>{
 assert.equal(planBiologyLookup('What is a d-score?',[],evidence),null);
 assert.equal(planBiologyLookup('What is the biological meaning of that protein?',[],'' )?.kind,'unresolved');
});

test('a general query about a named protein triggers annotation but an FDR query does not',()=>{
 assert.deepEqual(planBiologyLookup('Tell me about the protein A0AVT1',[],'' ).identifiers,['A0AVT1']);
 assert.equal(planBiologyLookup('What is the q-value for A0AVT1?',[],''),null);
});

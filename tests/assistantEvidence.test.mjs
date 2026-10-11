import test from 'node:test';
import assert from 'node:assert/strict';
import {proteinFeatureEvidence,assistantRequestContext} from '../src/assistantEvidence.ts';
import {parseAssistantMarkdown} from '../src/assistantMarkdown.ts';

function results(){return {
 totalRows:4, columns:[{kind:'protein'},{kind:'featureId'},{kind:'decoy'},{kind:'peptide'}],
 rows:[
 {cells:['P2','9007199254740993','0','PEPTIDE'],q:0.005},
 {cells:['P1;P2','9007199254740995','target','MODPEPTIDE'],q:0.001},
 {cells:['P3','9007199254740997','1','DECOY'],q:0.000001},
 {cells:['P4','9007199254740999','0','TARGET'],q:null},
 ]
};}
test('bounded read-only feature evidence excludes decoys and missing q and preserves >2^53 IDs',()=>{
 const report=proteinFeatureEvidence(results());
 assert.match(report,/protein=P1; feature_q=0.001; feature_id=9007199254740995/);
 assert.match(report,/protein=P2; feature_q=0.001/);
 assert.doesNotMatch(report,/protein=P3|protein=P4/);
 assert.match(report,/NOT a protein-level FDR/);
 assert.doesNotMatch(report,/DECOY/);
});
test('partial retained rows are explicitly disclosed and absent target label is fail-closed',()=>{
 const partial=results();partial.totalRows=800000;
 assert.match(proteinFeatureEvidence(partial),/PARTIAL COVERAGE/);
 partial.columns=partial.columns.filter(c=>c.kind!=='decoy');
 assert.match(proteinFeatureEvidence(partial),/explicit target\/decoy/);
});
test('attached evidence is never silently truncated',()=>{
 const context=assistantRequestContext('x'.repeat(5900),'verified evidence');
 assert.ok(context.endsWith('verified evidence'));assert.ok(context.length<=6000);
});
test('Markdown parses headings, lists and fenced code but does not interpret HTML',()=>{
 const blocks=parseAssistantMarkdown('# Heading\n\n- **Bold**\n1. Second\n```sh\n<unsafe>\n```');
 assert.deepEqual(blocks.map(x=>x.type),['heading','bullet','number','code']);
 assert.equal(blocks[3].text,'<unsafe>');
});

test('equal minimum feature q-values produce an explicit protein tie, not a winner',()=>{
 const r=results();
 const evidence=proteinFeatureEvidence(r);
 assert.match(evidence,/2 distinct protein label\(s\) TIED/);
 assert.match(evidence,/No single most-significant protein/);
 assert.match(evidence,/alphabetically/i);
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {comparisonScoredPeak} from '../src/traceLink.ts';

const source=name=>readFileSync(join(process.cwd(),name),'utf8');
const mk=(run,featureId,left,right,rt)=>({
  run,runId:run,featureId,precursorId:'9007199254740997',rank:1,rtLeft:left,rtRight:right,rt,
});
const rows=[
  mk('/inputs/run1.raw','9007199254740101',10,20,15),
  mk('/inputs/run2.raw','9007199254740102',13,27,20),
  mk('/inputs/run3.raw','9007199254740103',null,28,19),
];
const page={total:rows.length,rows,offset:0,source:'stored rank-1 MS2'};

test('run-specific boundaries differ and preserve exact 64-bit feature identities',()=>{
  assert.deepEqual(comparisonScoredPeak(page,'run1'),{peak:{left:10,right:20,apex:15},featureId:'9007199254740101',reason:''});
  assert.deepEqual(comparisonScoredPeak(page,'run2.raw'),{peak:{left:13,right:27,apex:20},featureId:'9007199254740102',reason:''});
  assert.equal(comparisonScoredPeak(page,'run3').peak,null);
  assert.match(comparisonScoredPeak(page,'run4').reason,/No run-matched/);
});

test('incomplete scored page and ambiguous same-run features fail closed',()=>{
  assert.match(comparisonScoredPeak({...page,total:400},'run1').reason,/Too many/);
  assert.match(comparisonScoredPeak({...page,total:4,rows:[...rows,mk('run1.raw','52',18,22,20)]},'run1').reason,/Ambiguous/);
  assert.equal(comparisonScoredPeak({...page,total:1,rows:[mk('run1', '1',22,20,21)]},'run1').peak,null);
  assert.equal(comparisonScoredPeak({...page,total:1,rows:[mk('run1','1',1,2,9)]},'run1').peak,null);
  assert.deepEqual(comparisonScoredPeak({...page,total:1,rows:[mk('run1','1',1,2,null)]},'run1').peak,{left:1,right:2,apex:null});
});

test('comparison uses source-indexed exact precursor and preserves selected feature provenance',()=>{
  const dock=source('src/LinkedTraceDock.tsx');
  assert.match(dock,/query:\{path:scoringPath,precursorId:request\.precursorId,offset:0,limit:200/);
  assert.match(dock,/comparisonScoredPeak\(scoredPeaks\.page,entry\.run\)/);
  assert.match(dock,/sameSelectedFeature\?matchedPeak\?\.peak/);
  assert.match(dock,/featureId:null,limit:16/);
  assert.match(dock,/const scoredKey=JSON\.stringify\(\{root,scoringPath,precursorId:request\?\.precursorId\}\)/);
  assert.match(source('src/ScoredCandidateTable.tsx'),/scoringPath=\{path\}/);
  assert.match(source('src/ResultsExplorer.tsx'),/scoringPath=\{scorePath\}/);
});

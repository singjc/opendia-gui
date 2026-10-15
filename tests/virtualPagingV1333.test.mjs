import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pageNeedsRefresh,pageContainsViewport} from '../src/virtualPage.ts';

test('page stays visible during neighbour prefetch and refreshes before blank viewport',()=>{
  const page={offset:0,rows:Array.from({length:200},(_,i)=>i)};
  assert.equal(pageContainsViewport(page,148,20,100000),true);
  assert.equal(pageNeedsRefresh(page,148,20,40,100000),true);
  assert.equal(pageContainsViewport(page,185,20,100000),false);
  assert.equal(pageContainsViewport(page,15,20,100000),true);
  assert.equal(pageNeedsRefresh(page,15,20,40,100000),false);
});

test('first/last page and large scrollbar jumps use honest placeholders',()=>{
  const page={offset:980,rows:Array.from({length:20},(_,i)=>980+i)};
  assert.equal(pageContainsViewport(page,986,20,1000),true);
  assert.equal(pageNeedsRefresh(page,986,20,40,1000),true);
  assert.equal(pageContainsViewport(page,110,20,1000),false);
  assert.equal(pageNeedsRefresh(page,110,20,40,1000),true);
  assert.equal(pageContainsViewport(null,0,20,1000),false);
});

test('both native scored and worker TSV views retain pages by filter identity, not offset',()=>{
  const scored=readFileSync('src/ScoredCandidateTable.tsx','utf8');
  const exported=readFileSync('src/ResultsExplorer.tsx','utf8');
  assert.match(scored,/key:filterKey,page:result/);
  assert.match(scored,/pageContainsViewport\(cachedPage/);
  assert.match(scored,/results-window-placeholder/);
  assert.match(exported,/key:indexedKey,page/);
  assert.match(exported,/pageContainsViewport\(cachedPage/);
  assert.match(exported,/results-window-placeholder/);
  assert.match(exported,/limit:96/);
});

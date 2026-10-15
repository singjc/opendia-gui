import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {TOUR_ORDER,TOURS,tourFor,fullTour,tourPopupPosition} from '../src/guidedTour.ts';

test('all six existing workspaces have accurate, ordered tutorials',()=>{
  assert.deepEqual(TOUR_ORDER,['Analysis','Libraries','Results','Chromatograms','Assistant','History']);
  const all=fullTour();
  assert.equal(all.length,TOUR_ORDER.reduce((sum,tab)=>sum+TOURS[tab].length,0));
  for(const tab of TOUR_ORDER){
    assert.ok(tourFor(tab).length>=2,tab);
    for(const step of tourFor(tab)){
      assert.equal(step.tab,tab);
      assert.match(step.target,/^[a-zA-Z0-9-]+$/);
      assert.ok(step.title.length && step.description.length);
    }
  }
});

test('tour metadata does not claim Libraries is fully functional or FDR is protein-level',()=>{
  const library=TOURS.Libraries.map(s=>s.description).join(' ');
  assert.match(library,/planned/i);
  assert.match(TOURS.Results.map(s=>s.description+' '+(s.note??'')).join(' '),/not protein-level FDR/i);
});

test('popup stays inside the viewport near chart edges',()=>{
  for(const rect of [{left:5,right:45,top:8,bottom:48},{left:1150,right:1190,top:650,bottom:695},{left:300,right:900,top:300,bottom:500}]){
    const p=tourPopupPosition(rect,1200,720);
    assert.ok(p.left>=12 && p.left<=1200-340-12);
    assert.ok(p.top>=12 && p.top<=720-235-12);
  }
});


test('tour targets are anchored in existing UI or use explicitly conditional controls',()=>{
  const sources=['App.tsx','ResultsExplorer.tsx','ChromatogramViewer.tsx','RawDataExplorer.tsx','AssistantWorkspace.tsx','OllamaSetup.tsx','ScoredCandidateTable.tsx']
    .map(name=>readFileSync(join(process.cwd(),'src',name),'utf8')).join('\n');
  for(const step of fullTour()){
    assert.ok(sources.includes(`data-tour="${step.target}"`) || step.target.startsWith('nav-'),step.target);
  }
});


test('guided tour CSS preserves the existing application theme',()=>{
  // Tests run from temporary bundled JS; project files are rooted at cwd.
  const css=readFileSync(join(process.cwd(),'src','styles.css'),'utf8');
  for(const selector of [':root{','.shell{','.sidebar{','.topbar{','.work-card{','.tour-layer{','.tour-popup{']) {
    assert.ok(css.includes(selector),`Missing application or tutorial style: ${selector}`);
  }
  assert.ok(!css.includes('export default function GuidedTour'), 'TSX was accidentally written into the stylesheet');
  assert.ok(!css.includes("import {useEffect"), 'Stylesheet contains a TypeScript import');
});

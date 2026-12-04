import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildArgs,DEFAULT_CONFIG} from '../src/command.ts';
import {helpDefaultArgument} from '../src/help.ts';

const base={...DEFAULT_CONFIG,executable:'/bin/opendia',rawFiles:['/data/run.mzML'],reference:'/data/a.pqp',outputDir:'/jobs/run',threads:1};
test('reporting q-value cuts are passed to the native CLI argument path',()=>{
 const args=buildArgs({...base,reportQ:0.05,peptideQ:1,proteinQ:1});
 for(const [key,value] of [['-report:q','0.05'],['-report:peptide_q','1'],['-report:protein_q','1']])assert.equal(args[args.indexOf(key)+1],value);
 assert.throws(()=>buildArgs({...base,peptideQ:2}),/between 0 and 1/);
 assert.equal(args.filter(a=>a==='-out_dir').length,1);
});
test('help insertion requires live default rather than inventing values',()=>{
 assert.equal(helpDefaultArgument({flag:'-Future:setting',text:"Mode (default: 'auto')"}),'-Future:setting auto');
 assert.equal(helpDefaultArgument({flag:'-Future:setting',text:'No default disclosed'}),null);
 assert.equal(helpDefaultArgument({flag:'--x',text:'(default: "../../tmp dir")'}),null);
});
test('one React workflow supports browser drafts, no-copy path selection and real Results folders',()=>{
 const app=readFileSync('src/App.tsx','utf8'),results=readFileSync('src/ResultsExplorer.tsx','utf8');
 assert.match(app,/localStorage.setItem\(DRAFT_KEY/);
 assert.match(app,/WorkerPathPicker/);
 assert.match(app,/helpDefaultArgument\(o\)/);
 assert.match(results,/browserSelectResults\(path\)/);
 assert.doesNotMatch(results,/onClick=\{\(\)=>void loadExample\(\)\}/);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildArgs} from '../src/command.ts';
import {helpDefaultArgument} from '../src/help.ts';

const base={executable:'/bin/opendia',rawFiles:['/data/run.mzML'],reference:'/data/a.pqp',outputDir:'/jobs/run',libraryMode:'prepared_pqp',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:true,resultFormat:'tsv',predictionNce:null,instrumentIndex:null};
test('four opt-in common parameters are passed to the unchanged native CLI argument path',()=>{
 const args=buildArgs({...base,readOptions:'cacheWorkingInMemory',maxRsPeakgroupQvalue:1,maxGlobalPeptideQvalue:1,maxGlobalProteinQvalue:1});
 for(const [key,value] of [['-TargetedDataExtraction:readOptions','cacheWorkingInMemory'],['-Export:results:max_rs_peakgroup_qvalue','1'],['-Export:results:max_global_peptide_qvalue','1'],['-Export:results:max_global_protein_qvalue','1']])assert.equal(args[args.indexOf(key)+1],value);
 assert.throws(()=>buildArgs({...base,maxGlobalPeptideQvalue:2}),/between 0 and 1/);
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

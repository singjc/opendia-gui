/** Starts the loopback-only browser analysis companion. Requires Node 22 type stripping. */
import {createLocalWorker} from './web-analysis-server.mjs';
const options={};
const names={'--engine':'engine','--data-root':'dataRoot','--output-root':'outputRoot','--port':'port'};
let invalid=false;
for(let i=2;i<process.argv.length;i+=2){
  if(!names[process.argv[i]]||!process.argv[i+1]){invalid=true;break;}
  options[names[process.argv[i]]]=process.argv[i+1];
}
if(invalid){
  console.error('Usage: node --experimental-strip-types scripts/start-web-analysis.mjs [--engine /path/OpenDIA] [--data-root /start/folder] [--output-root /default/results] [--port 8765]');
  console.error('Without --engine the installed OpenDIA (on PATH) is used; if there is none, the app offers to install it.');
  console.error('Files can be picked from anywhere on this computer. --data-root only sets where the file browser opens (default: your home folder).');
  console.error('--output-root is the default results folder (default: ~/OpenDIA-results); each analysis can still save elsewhere.');
  process.exitCode=2;
}else{
  if(options.port!==undefined)options.port=Number(options.port);
  try{
    const worker=await createLocalWorker(options);
    const {url,appLink}=worker;
    console.log(`OpenDIA analysis and React GUI: ${url}`);
    console.log('Open this one URL. The browser authenticates automatically; no token to paste.');
    if(appLink)console.log(`Or use the web app, which then calls this worker: ${appLink}`);
    console.log('Local uploads are staged privately under the configured output root; do not expose this worker publicly.');
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{
      console.log('Stopping worker and removing session uploads...');
      void worker.close().catch(err=>console.error(`Worker shutdown failed: ${err.message}`));
    });
  }catch(error){console.error(`Worker could not start: ${error.message}`);process.exitCode=1;}
}

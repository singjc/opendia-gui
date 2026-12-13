/** Localhost-only OpenDIA browser companion. Not a remote/multi-user compute service. */
import {createServer} from 'node:http';
import {homedir, hostname, availableParallelism, cpus, totalmem, freemem} from 'node:os';
import {rm as removeDirectory} from 'node:fs/promises';
import {randomBytes, randomUUID, timingSafeEqual, createHash} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, readdirSync, statSync, lstatSync, createWriteStream, rmSync, writeFileSync, renameSync, openSync, readSync, closeSync} from 'node:fs';
import {resolve, relative, isAbsolute, extname, join, dirname, sep, basename} from 'node:path';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {buildArgs, splitArgs} from '../src/command.ts';
import {LOCAL_WORKER_PROTOCOL} from '../src/webAnalysis.ts';
import {pickNativePaths} from './native-file-dialog.mjs';
import {ensureResultsIndex,indexedResultsSummary,indexedResultsPage} from './worker-results-index.mjs';
import {prepareCompressedMzML} from './prepare-compressed-mzml.mjs';
import {findEngine, engineEnv, enginePlatform, latestEngine, installEngine, installedEngineVersion, hostedAppUrl, enginePredictionStore, partsFor, predictionStoreRoot, storeInstruments, storePartInstalled, STORE_INSTRUMENTS, storeOf} from './engine-install.mjs';

const sourceRoot=resolve(process.cwd()); // Run from the OpenDIA GUI repository root.
const execFileAsync=promisify(execFile);
const LIMIT=65536;
// Anonymous usage statistics (docs/TELEMETRY.md), stored by the Cloudflare Worker in telemetry/.
const TELEMETRY_URL='https://opendia-telemetry.opendia.workers.dev/';
// Update notices in the app (src/updates.ts): the version of a built opendia-worker (none from a source checkout),
// and OPENDIA_NO_UPDATE_CHECK=1 to turn the check off for this computer.
/* global __OPENDIA_VERSION__ */
const WORKER_VERSION=typeof __OPENDIA_VERSION__==='string'?__OPENDIA_VERSION__:null;
const updateCheckOff=()=>/^(1|true|yes)$/i.test((process.env.OPENDIA_NO_UPDATE_CHECK||'').trim());
const telemetryOff=()=>/^(1|true|yes)$/i.test((process.env.DO_NOT_TRACK||'').trim())||/^(0|false|off|no)$/i.test((process.env.OPENDIA_TELEMETRY||'').trim());
// Matrix TSV imports still use browser summary readers; Results TSVs are indexed from a stream on the worker.
const MAX_MATRIX=1024*1024*1024;
const MAX_SCIENCE_JSON=16*1024*1024;
const SCIENCE_COMMANDS=new Set([
  'discover_scoring_workflows','read_workflow_scores','read_scored_fdr','discover_calibration',
  'query_scored_features','discover_saved_traces','read_saved_traces','read_linked_traces','read_peak_map',
]);
const LIGHT_SCIENCE=new Set(['read_linked_traces','read_peak_map','discover_calibration']);

// ponytail: local-only streaming uploads; a quota is not a multi-user storage manager.
const MAX_UPLOAD_FILE=32*1024**3, MAX_UPLOAD_SESSION=96*1024**3, MAX_DIRECTORY_FILES=10000;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'};
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
const inside=(root,p)=>{const rel=relative(root,p);return rel!=='' && rel!=='..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);};
const wrong=(message,status=400)=>Object.assign(new Error(message),{status});

function typedFields(raw){
  if(!raw || typeof raw!=='object'||Array.isArray(raw))throw wrong('Expected analysis configuration object.');
  if(!Array.isArray(raw.rawFiles)||raw.rawFiles.length<1||raw.rawFiles.length>64||raw.rawFiles.some(p=>typeof p!=='string'||p.length>2048)) throw wrong('Supply 1–64 worker-readable raw input paths.');
  if(typeof raw.reference!=='string'||raw.reference.length>2048)throw wrong('A worker-readable FASTA or library is required.');
  // ponytail: this worker is localhost-only; bound free-form flags and reuse
  // buildArgs' GUI-managed-option checks. Native OpenDIA still owns flag semantics.
  if(typeof raw.extraArgs!=='string'||raw.extraArgs.length>4096||raw.extraArgs.includes('\0'))
    throw wrong('Advanced CLI arguments must be text of at most 4096 characters without NUL bytes.');
  const maxThreads=Math.max(32,availableParallelism());
  if(raw.threads!==null && raw.threads!==undefined && (!Number.isInteger(raw.threads)||raw.threads<0||raw.threads>maxThreads))throw wrong(`CPU cores must be between 0 and ${maxThreads}, or blank.`);
  return raw;
}

// resourceRoot holds dist/, resources/formats.json and scripts/stage-bruker-zip.py: the repository, or the folder that the
// opendia-worker binary unpacks.
export async function createLocalWorker({appUrl=hostedAppUrl(),engine,dataRoot=homedir(),outputRoot=join(homedir(),'OpenDIA-results'),resourceRoot=sourceRoot,distRoot=join(resourceRoot,'dist'),port=8765,scienceExecutable,ollamaPort=11434,nativePicker=pickNativePaths,sessionToken=randomBytes(24).toString('hex'),findInstalledEngine=findEngine,releaseFetch=fetch,engineInstallRoot,requireKey=false,openLink=null,workerUpdater=null}={}){
  if(!Number.isInteger(port)||port<0||port>65535)throw wrong('Invalid port.');
  if(!Number.isInteger(ollamaPort)||ollamaPort<1||ollamaPort>65535)throw wrong('Invalid local Ollama port.');
  // dataRoot is only where the file browser opens; outputRoot is the default results
  // folder and holds worker bookkeeping (history, caches, staged uploads). Inputs and
  // results may live anywhere the user can read or write, like a desktop app.
  // Without --engine the worker uses an installed OpenDIA, or none until the user installs one.
  let exe=engine?realpathSync(resolve(engine)):findInstalledEngine();
  const data=realpathSync(resolve(dataRoot));
  if((exe&&!statSync(exe).isFile())||!statSync(data).isDirectory())throw wrong('Invalid engine or data directory.');
  mkdirSync(resolve(outputRoot),{recursive:true,mode:0o700});
  const outputs=realpathSync(resolve(outputRoot));
  const dist=realpathSync(resolve(distRoot));
  // Bundled read-only Rust functions; never accept the executable path from the browser.
  const scienceExe=resolve(scienceExecutable||join(resourceRoot,'src-tauri/target/release',process.platform==='win32'?'opendia-science.exe':'opendia-science'));
  const scienceAvailable=existsSync(scienceExe)&&statSync(scienceExe).isFile()&&!lstatSync(scienceExe).isSymbolicLink();
  // The Raw data tab reads files through the same helper.
  const rawAvailable=scienceAvailable;
  function useEngine(path){exe=path;}
  useEngine(exe);
  // OPENDIA_TELEMETRY_BY: the worker sends the usage record itself, so the engine launcher does not send one.
  const engineProcessEnv=()=>({...process.env,...engineEnv(exe),OPENDIA_TELEMETRY_BY:'app'});
  function requireEngine(){
    if(!exe)throw wrong('OpenDIA is not installed on this computer yet. Use "Install OpenDIA" first.',409);
    return exe;
  }
  /** The prefilled prediction store of the installed engine, per instrument: installed, and the bytes still to download. */
  function predictionStoreStatus(){
    const folder=exe&&installedEngineVersion(exe)?dirname(dirname(exe)):null;
    const store=folder?enginePredictionStore(folder):null;
    if(!store)return {available:false};
    const root=engineEnv(exe).OPENDIA_PREDICTION_STORE||predictionStoreRoot();
    const instruments=Object.entries(STORE_INSTRUMENTS).map(([id,label])=>{
      const missing=partsFor(store,[id]).filter(part=>!storePartInstalled(part,root));
      return {id,label,installed:!missing.length,size:missing.reduce((total,part)=>total+(part.size||0),0)};
    });
    return {available:true,installed:instruments.some(item=>item.installed),instruments,root};
  }
  // Adding prediction store parts to the installed engine's store (Scientific settings, FASTA input), followed
  // through /api/local/prediction-store. Independent of engine updates.
  let storeInstall={state:'idle'};
  function startStoreInstall(request={}){
    if(storeInstall.state==='working'||engineInstall.state==='working')throw wrong('The prediction store is already being installed.',409);
    if(['working','restarting'].includes(workerUpdate.state))throw wrong('Wait for the opendia-worker update to finish.',409);
    const folder=exe&&installedEngineVersion(exe)?dirname(dirname(exe)):null;
    if(!folder||!enginePredictionStore(folder))throw wrong('The installed OpenDIA has no prediction store to download. Update OpenDIA first.',409);
    let instruments;
    try{instruments=storeInstruments(Array.isArray(request.instruments)?request.instruments.join(','):'');}
    catch(error){throw wrong(error.message,400);}
    if(!instruments.length)throw wrong('Choose at least one instrument.',400);
    const root=engineEnv(exe).OPENDIA_PREDICTION_STORE||predictionStoreRoot();
    storeInstall={state:'working',phase:'checking',received:0,total:0};
    void storeOf(folder,{root,instruments,fetchImpl:releaseFetch,onProgress:p=>{storeInstall={...storeInstall,...p,state:'working'};}})
      .then(store=>{storeInstall=store.state==='failed'?{state:'failed',message:store.message,store}:{state:'done',store};});
    return {started:true};
  }
  // One engine download at a time; the browser follows it through /api/local/status.
  let engineInstall={state:'idle'};
  function startEngineInstall(request={}){
    if(engineInstall.state==='working')throw wrong('OpenDIA is already being installed.',409);
    if(['working','restarting'].includes(workerUpdate.state))throw wrong('Wait for the opendia-worker update to finish.',409);
    if(storeInstall.state==='working')throw wrong('Wait for the prediction store download to finish.',409);
    if(current&&['preparing','running'].includes(current.status))throw wrong('Wait for the running analysis to finish before installing OpenDIA.',409);
    let instruments;
    try{instruments=storeInstruments(Array.isArray(request.instruments)?request.instruments.join(','):'all');}
    catch(error){throw wrong(error.message,400);}
    engineInstall={state:'working',phase:'checking'};
    void (async()=>{
      try{
        const release=await latestEngine({fetchImpl:releaseFetch});
        const onProgress=p=>{engineInstall={...engineInstall,...p,state:'working'};};
        // The store of the engine OpenDIA runs with (prediction-store.path), else the default.
        const root=(exe&&engineEnv(exe).OPENDIA_PREDICTION_STORE)||predictionStoreRoot();
        if(exe&&installedEngineVersion(exe)===release.version){
          // The engine is current: add the prediction store parts of the chosen instruments.
          engineInstall={state:'working',phase:'store-downloading',version:release.version,received:0,total:0};
          const store=await storeOf(dirname(dirname(exe)),{root,instruments,fetchImpl:releaseFetch,onProgress});
          engineInstall={state:'done',version:release.version,folder:dirname(dirname(exe)),message:'',store};
          return;
        }
        engineInstall={state:'working',phase:'downloading',version:release.version,received:0,total:release.size||0};
        const result=await installEngine(release,{fetchImpl:releaseFetch,installRoot:engineInstallRoot,predictionStore:root,instruments,onProgress});
        useEngine(result.exe);
        engineInstall={state:'done',version:release.version,folder:result.folder,message:result.pathMessage,store:result.store};
      }catch(error){
        engineInstall={state:'failed',message:String(error?.message||error).slice(0,400)};
      }
    })();
    return {started:true};
  }
  // `opendia-worker update` from the app (workerUpdater, from opendia-worker-lib.mjs): download the newest worker in
  // place of this one, then restart with the same port and key. The browser follows it through /api/local/status.
  let workerUpdate={state:'idle'};
  const analysisRunning=()=>Boolean(current&&['preparing','running'].includes(current.status));
  function scheduleRestart(version){
    workerUpdate={state:'restarting',version};
    // Give the browser a moment to see the state, then restart (the reply of this request is already sent).
    setTimeout(()=>{void Promise.resolve().then(()=>workerUpdater.restart()).catch(error=>{workerUpdate={state:'failed',message:`OpenDIA could not restart: ${String(error?.message||error).slice(0,300)}`};});},1500);
  }
  function checkWorkerUpdate(){
    if(!workerUpdater)throw wrong('This opendia-worker cannot update itself. Download the new version from the releases page.',409);
    if(['working','restarting'].includes(workerUpdate.state))throw wrong('opendia-worker is already being updated.',409);
    if(engineInstall.state==='working'||storeInstall.state==='working')throw wrong('Wait for the OpenDIA download to finish.',409);
    if(analysisRunning())throw wrong('Wait for the running analysis to finish before updating opendia-worker.',409);
  }
  function startWorkerUpdate(){
    checkWorkerUpdate();
    workerUpdate={state:'working',phase:'checking'};
    void (async()=>{
      try{
        const result=await workerUpdater.update({fetchImpl:releaseFetch,onProgress:p=>{workerUpdate={...workerUpdate,...p,state:'working'};}});
        if(!result.updated)workerUpdate={state:'done',version:result.version,message:`opendia-worker ${result.version} is the newest version.`};
        else if(analysisRunning()||!workerUpdater.restart)workerUpdate={state:'done',version:result.version,
          message:`opendia-worker ${result.version} is installed. Restart OpenDIA to use it: opendia-worker stop, then opendia-worker start.`};
        else scheduleRestart(result.version);
      }catch(error){workerUpdate={state:'failed',message:String(error?.message||error).slice(0,500)};}
    })();
    return {started:true};
  }
  function startWorkerRestart(){
    checkWorkerUpdate();
    if(!workerUpdater.restart)throw wrong('This opendia-worker cannot restart itself. Use opendia-worker stop, then opendia-worker start.',409);
    scheduleRestart(null);
    return {started:true};
  }
  let launchPending=false;
  // UniProt FASTA downloads run in the Rust helper (`opendia-science --uniprot`), like the desktop app.
  const fastaFolder=join(homedir(),'OpenDIA-databases');
  let fastaDownload={state:'idle'},fastaChild=null;
  function requireUniprotHelper(){
    if(!scienceAvailable)throw wrong('Downloading from UniProt needs the OpenDIA helper program, which is missing from this installation.',503);
  }
  function uniprotCall(command,args){
    requireUniprotHelper();
    return new Promise((accept,reject)=>{
      const child=spawn(scienceExe,['--uniprot'],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
      let output='';
      const timer=setTimeout(()=>child.kill('SIGKILL'),60_000);
      child.stdout.on('data',chunk=>{if(output.length<4*1024*1024)output+=chunk;});
      child.stdin.on('error',()=>{});
      child.on('error',()=>{clearTimeout(timer);reject(wrong('Cannot start the UniProt helper.',502));});
      child.on('close',()=>{
        clearTimeout(timer);
        let reply;
        try{reply=JSON.parse(output.trim().split('\n').at(-1));}catch{return reject(wrong('UniProt did not answer in time. Try again.',504));}
        if(reply?.ok)accept(reply.result);else reject(wrong(String(reply?.error||'UniProt request failed.').slice(0,400),502));
      });
      child.stdin.end(JSON.stringify({command,args})+'\n');
    });
  }
  function checkedFastaOptions(options){
    const flags=['reviewedOnly','isoforms','contaminants','irt'];
    if(!options||typeof options!=='object'||!Array.isArray(options.organisms)||options.organisms.length<1||options.organisms.length>20||
       !options.organisms.every(o=>o&&Number.isInteger(o.taxonId)&&o.taxonId>0&&o.taxonId<2**32&&typeof o.name==='string'&&o.name.length<=200)||
       !flags.every(flag=>typeof options[flag]==='boolean'))throw wrong('Invalid FASTA download options.');
    return {organisms:options.organisms.map(({taxonId,name})=>({taxonId,name})),...Object.fromEntries(flags.map(flag=>[flag,options[flag]]))};
  }
  function startFastaDownload(body){
    requireUniprotHelper();
    if(fastaDownload.state==='working')throw wrong('A FASTA download is already running.',409);
    const options=checkedFastaOptions(body?.options);
    const folder=typeof body?.folder==='string'&&body.folder.trim()?body.folder.trim():fastaFolder;
    if(folder.length>2048||!isAbsolute(folder))throw wrong('Choose a folder to save the FASTA file in.');
    fastaDownload={state:'working'};
    const child=spawn(scienceExe,['--uniprot'],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
    fastaChild=child;
    let buffer='',final=null;
    child.stdout.on('data',chunk=>{
      buffer+=chunk;
      for(let end=buffer.indexOf('\n');end>=0;end=buffer.indexOf('\n')){
        const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
        try{const message=JSON.parse(line);if(message.progress)fastaDownload={...fastaDownload,progress:message.progress};else if('ok' in message)final=message;}catch{}
      }
      if(buffer.length>1024*1024)buffer='';
    });
    child.stdin.on('error',()=>{});
    child.on('error',()=>{fastaChild=null;fastaDownload={state:'failed',message:'Cannot start the UniProt helper.'};});
    child.on('close',()=>{
      fastaChild=null;
      if(fastaDownload.state!=='working')return;
      if(final?.ok)fastaDownload={state:'done',result:final.result,progress:fastaDownload.progress};
      else{
        const message=String(final?.error||'The download stopped unexpectedly.').slice(0,400);
        fastaDownload={state:message==='Download cancelled.'?'cancelled':'failed',message};
      }
    });
    // stdin stays open: `cancel` (or the worker exiting) stops the download.
    child.stdin.write(JSON.stringify({command:'fasta_download',args:{options,folder}})+'\n');
    return {started:true};
  }
  function cancelFastaDownload(){
    if(fastaChild)fastaChild.stdin.write('cancel\n');
    return {cancelRequested:Boolean(fastaChild)};
  }
  const mzMLCache=join(outputs,'.opendia-mzml-cache');
  const uploadRoot=join(outputs,'.browser-uploads',randomUUID());
  mkdirSync(uploadRoot,{recursive:true,mode:0o700});
  const uploadedFiles=new Set(),folders=new Map();
  // Only the explicitly configured output root owns history; no browser-specified path.
  const historyFile=join(outputs,'.opendia-job-history-v1.json');
  const resultsIndexRoot=join(outputs,'.opendia-results-index');
  const history=new Map();
  const forgotten=new Set();
  function safeHistoryOutput(candidate){
    if(typeof candidate!=='string'||!isAbsolute(candidate)||candidate===outputs||dirname(candidate)===candidate)return null;
    try {
      if(lstatSync(candidate).isSymbolicLink()||!statSync(candidate).isDirectory()||realpathSync(candidate)!==candidate)return null;
      return candidate;
    }catch{return null;}
  }
  if(existsSync(historyFile)&&!lstatSync(historyFile).isSymbolicLink()&&statSync(historyFile).size<=2_000_000){
    try {
      const persisted=JSON.parse(readFileSync(historyFile,'utf8'));
      if(Array.isArray(persisted?.forgotten))for(const id of persisted.forgotten.slice(0,10000)){
        if(typeof id==='string'&&/^[a-zA-Z0-9_-]{8,90}$/.test(id))forgotten.add(id);
      }
      const records=Array.isArray(persisted)?persisted:persisted?.records;
      if(Array.isArray(records))for(const record of records.slice(0,2000)){
        if(!record||typeof record.id!=='string'||!/^[a-zA-Z0-9_-]{8,90}$/.test(record.id)||!safeHistoryOutput(record.outputDir))continue;
        history.set(record.id,{id:record.id,outputDir:record.outputDir,
          createdAt:typeof record.createdAt==='string'?record.createdAt:'',
          status:['completed','failed','cancelled'].includes(record.status)?record.status:'unverified',
          exitCode:Number.isInteger(record.exitCode)?record.exitCode:null});
      }
    }catch{/* Corrupt history must never prevent opening or analysing local data. */}
  }
  function storeHistory(){
    const tmp=join(outputs,`.opendia-history-${randomUUID()}.tmp`);
    try {
      const records=[...history.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,1000);
      writeFileSync(tmp,JSON.stringify({records,forgotten:[...forgotten].slice(-10000)}),{mode:0o600,flag:'wx'});
      renameSync(tmp,historyFile);
    }finally{if(existsSync(tmp))rmSync(tmp,{force:true});}
  }
  function recordJob(job){
    if(!safeHistoryOutput(job.outputDir))return;
    const previous=history.get(job.id);
    history.set(job.id,{id:job.id,outputDir:job.outputDir,createdAt:previous?.createdAt||new Date().toISOString(),status:job.status,exitCode:job.exitCode??null});
    storeHistory();
  }
  // Discover pre-registry results created in older worker versions, at bounded depth.
  // Only actual output directories with a job log or results are listed.
  function importOldRuns(){
    const known=new Set([...history.values()].map(item=>item.outputDir));
    const queue=[{dir:outputs,depth:0}];let visited=0,added=0;
    while(queue.length&&visited<2500&&added<500){
      const {dir,depth}=queue.shift();
      let items;try{items=readdirSync(dir,{withFileTypes:true});}catch{continue;}
      for(const item of items){
        if(++visited>2500)break;
        if(!item.isDirectory()||item.isSymbolicLink()||item.name.startsWith('.'))continue;
        const candidate=join(dir,item.name);
        if(!safeHistoryOutput(candidate))continue;
        if(!known.has(candidate)&&!forgotten.has(item.name)&&(/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(item.name))){
          // Legacy generated UUID job folders only, do not index arbitrary folders.
          let entries=[];try{entries=readdirSync(candidate);}catch{}
          if(entries.includes('opendia.log')||entries.some(name=>/\.results\.tsv$|\.oswpq$|\.osw$/i.test(name))){
            const id=item.name;
            const createdAt=statSync(candidate).birthtime.toISOString();
            history.set(id,{id,outputDir:candidate,createdAt,status:'unverified',exitCode:null});
            known.add(candidate);added++;
          }
        }
        if(depth<3)queue.push({dir:candidate,depth:depth+1});
      }
    }
    if(added)storeHistory();
  }
  importOldRuns();
  function historyList(){
    if(current && ['running','preparing'].includes(current.status)){
      // In-memory worker state is authoritative for a job still active after browser restart.
      const previous=history.get(current.id);
      if(previous)history.set(current.id,{...previous,status:current.status});
    }
    return [...history.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,500)
      .filter(item=>safeHistoryOutput(item.outputDir))
      .map(item=>({...item,resultAvailable:readdirSync(item.outputDir).some(name=>/\.results\.tsv$|\.oswpq$|\.osw$/i.test(name))}));
  }
  function forgetHistory(id){
    if(typeof id!=='string'||!history.has(id))throw wrong('History entry not found.',404);
    if(current?.id===id&&['running','preparing'].includes(current.status))throw wrong('Cannot forget an active analysis.',409);
    history.delete(id);forgotten.add(id);storeHistory();
    // Deliberately DO NOT delete the output directory, its logs, or any scientific results.
    return {removed:true,filesPreserved:true};
  }
  const deletingRuns=new Set();
  async function deleteHistoryFiles(id,confirmation){
    // This is intentionally a separate destructive operation from forgetHistory.
    if(typeof id!=='string'||!history.has(id))throw wrong('History entry not found.',404);
    if(confirmation!=='DELETE')throw wrong('Type DELETE to confirm permanent deletion.',400);
    if(deletingRuns.has(id))throw wrong('This run is already being deleted.',409);
    const dir=safeHistoryOutput(history.get(id).outputDir);
    if(!dir)throw wrong('Run output folder is missing or unsafe; no files deleted.',409);
    // History data can be imported from legacy worker runs. Do not trust a stored path
    // on its own: require the *exact* UUID job directory, canonical root ancestry,
    // and exclude the output root / arbitrary folders even if listed in the registry.
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const runName=dir.split(sep).at(-1);
    if(!uuid.test(id)||runName!==id||
       realpathSync(dirname(dir))!==dirname(dir)||
       lstatSync(dir).isSymbolicLink())
      throw wrong('Permanent deletion is restricted to a canonical UUID-named OpenDIA run folder.',403);
    if(current?.outputDir===dir&&['running','preparing'].includes(current.status))
      throw wrong('Cannot delete an active analysis.',409);
    if(current?.outputDir===dir&&(activeScience>0||waitingScience.length>0))
      throw wrong('Cannot delete a run while a native science reader is using it.',409);
    deletingRuns.add(id);
    try{
      // Do not follow symlinks in the job tree; node:fs recursive rm unlinks them.
      // Never use shell deletion or accept a path supplied by the browser.
      await removeDirectory(dir,{recursive:true,force:false,maxRetries:0});
      history.delete(id);forgotten.add(id);
      if(current?.outputDir===dir)current=null;
      storeHistory();
      return {removed:true,filesDeleted:true};
    }finally{deletingRuns.delete(id);}
  }
  function historyLog(id){
    if(typeof id!=='string'||!history.has(id))throw wrong('History entry not found.',404);
    const dir=safeHistoryOutput(history.get(id).outputDir);
    if(!dir)throw wrong('History directory unavailable.',404);
    const file=join(dir,'opendia.log');
    if(!existsSync(file)||lstatSync(file).isSymbolicLink()||!statSync(file).isFile())return {text:'No worker log found.'};
    // Tail at most 64 KiB; never load huge scientific run logs into React.
    const bytes=statSync(file).size;
    const handle=openSync(file,'r');let text;
    try{const buf=Buffer.alloc(Math.min(bytes,65_536));const count=readSync(handle,buf,0,buf.length,Math.max(0,bytes-buf.length));text=buf.subarray(0,count).toString('utf8');}
    finally{closeSync(handle);}
    return {text:text.slice(-65_536)};
  }

  let totalUploadBytes=0;
  let activeScience=0, activeScoring=0;
  const waitingScience=[]; // FIFO: up to two XIC reads, expensive native scans exclusive.
  function canStartScience(command){
    return LIGHT_SCIENCE.has(command)
      ?activeScoring===0&&activeScience<2
      :activeScience===0;
  }
  function grantScience(command){
    activeScience++;
    if(!LIGHT_SCIENCE.has(command))activeScoring++;
  }
  function drainScience(){
    while(waitingScience.length&&canStartScience(waitingScience[0].command)){
      const next=waitingScience.shift();
      clearTimeout(next.timer);
      grantScience(next.command);
      next.resume();
    }
  }

  const registry=JSON.parse(readFileSync(join(resourceRoot,'resources/formats.json'),'utf8')).formats;
  // Fail early if a stale format registry was deployed with this worker.
  for(const [suffix,handling] of [['.d','direct'],['.d.zip','unzip_d']]){
    if(!registry.some(f=>f.kind==='raw' && f.suffix===suffix && f.handling===handling))
      throw wrong(`Worker format registry is missing Bruker ${suffix} (${handling}); check resources/formats.json in this checkout.`);
  }
  // CPU use is the busy share of all cores since the previous request (the first request: since the worker started).
  const cpuTimes=()=>cpus().reduce((sum,{times:t})=>({busy:sum.busy+t.user+t.nice+t.sys+t.irq,total:sum.total+t.user+t.nice+t.sys+t.irq+t.idle}),{busy:0,total:0});
  let cpuSample=cpuTimes();
  function systemUsage(){
    const now=cpuTimes(),busy=now.busy-cpuSample.busy,total=now.total-cpuSample.total;
    if(total>0)cpuSample=now;
    const memoryTotal=totalmem();
    return {cpuPercent:total>0?Math.min(100,Math.max(0,100*busy/total)):null,cpuCount:availableParallelism(),memoryTotal,memoryUsed:memoryTotal-freemem()};
  }
  let dialogActive=false;
  let current=null;
  let base='';
  const authBytes=Buffer.from(sessionToken);
  const hostedOrigin=appUrl?new URL(appUrl).origin:null;
  let lastPair=0;
  // A session cookie is issued only by the app's own loopback HTML response.
  // Preserve the explicit header for existing native clients and test tooling.
  // Cookies do not depend on the port: one cookie name per browser-visible port, so that two workers (or a local
  // worker and an SSH tunnel) on 127.0.0.1 do not replace each other's session. The Host header is checked first.
  const sessionCookie=req=>`opendia_session_${String(req.headers.host).split(':').at(-1)}`;
  function authorized(req,headerOnly=false){
    const header=req.headers['x-opendia-session'];
    const cookie=!headerOnly&&typeof req.headers.cookie==='string'
      ? req.headers.cookie.match(new RegExp(`(?:^|;\\s*)${sessionCookie(req)}=([a-f0-9]{48})(?:;|$)`))?.[1]
      : undefined;
    return [header,cookie].some(given=>{
      if(typeof given!=='string')return false;
      const buf=Buffer.from(given);
      return buf.length===authBytes.length && timingSafeEqual(buf,authBytes);
    });
  }
  const MAX_ENTRIES=5000;
  // Shortcuts in the file browser's side bar; the same folder appears once.
  function places(){
    const list=[['Home',homedir()],['Start folder',data],['Results folder',outputs],['Computer',resolve(sep)]];
    const seen=new Set();
    return list.flatMap(([label,path])=>{
      try{path=realpathSync(path);}catch{return [];}
      if(seen.has(path))return [];
      seen.add(path);return [{label,path}];
    });
  }
  function browseEntries(kind,requested,{hidden=false}={}){
    if(!['data','output'].includes(kind))throw wrong('Unsupported browse root.');
    // The start folder is a convenience; the user may browse the whole computer.
    const root=kind==='data'?data:outputs;
    if(requested&&(typeof requested!=='string'||!isAbsolute(requested)||requested.length>4096||requested.includes('\0')))throw wrong('Folder paths must be absolute.');
    let target=requested?resolve(requested):root;
    try{target=realpathSync(target);}catch{throw wrong(`Folder not found: ${target}`,404);}
    if(!statSync(target).isDirectory())throw wrong(`Not a folder: ${target}`,400);
    let names;
    try{names=readdirSync(target,{withFileTypes:true});}
    catch(e){throw wrong(`Cannot open ${target}: ${e.code==='EACCES'||e.code==='EPERM'?'permission denied':e.message}`,403);}
    names=names.filter(e=>hidden||!e.name.startsWith('.'));
    const truncated=names.length>MAX_ENTRIES;
    // Links are followed (cluster home folders often link to /project or /scratch); a link that
    // points nowhere is left out. Selected paths are made canonical again when a job starts.
    const entries=names.slice(0,MAX_ENTRIES).flatMap(e=>{
      const path=join(target,e.name);
      let info;
      try{info=statSync(path);}catch{return [];}
      const entryKind=info.isDirectory()?'directory':info.isFile()?'file':null;
      if(!entryKind)return [];
      return [{name:e.name,kind:entryKind,path,size:entryKind==='file'?info.size:null,modified:Math.round(info.mtimeMs),link:e.isSymbolicLink()}];
    });
    return {root,home:homedir(),path:target,parent:dirname(target)===target?null:dirname(target),entries,truncated,total:names.length,places:places(),separator:sep};
  }
  /** New folder in the file browser, for results. */
  function makeFolder(raw){
    const parent=typeof raw?.parent==='string'?raw.parent:'',name=typeof raw?.name==='string'?raw.name.trim():'';
    if(!isAbsolute(parent)||parent.includes('\0')||parent.length>4096)throw wrong('Folder paths must be absolute.');
    if(!name||name.length>255||name==='.'||name==='..'||/[\/\\\0]/.test(name))throw wrong('A folder name cannot be empty or contain / or \\.');
    let base;
    try{base=realpathSync(parent);}catch{throw wrong(`Folder not found: ${parent}`,404);}
    const target=join(base,name);
    if(existsSync(target))throw wrong(`${name} already exists.`,409);
    try{mkdirSync(target,{mode:0o755});}
    catch(e){throw wrong(`Cannot create ${target}: ${e.code==='EACCES'||e.code==='EPERM'?'permission denied':e.message}`,403);}
    return {path:target};
  }
  function outputParent(requested){
    if(requested==null||requested==='')return outputs;
    if(typeof requested!=='string'||requested.length>2048||requested.includes('\0'))throw wrong('Invalid output path.');
    const candidate=resolve(outputs,requested);
    // Results may go anywhere the user can write. Resolve the nearest existing folder so
    // a symlinked ancestor cannot silently redirect the run somewhere else.
    let parent=candidate;
    while(!existsSync(parent)){const next=resolve(parent,'..');if(parent===next)throw wrong('Invalid output directory.');parent=next;}
    if(!statSync(parent).isDirectory())throw wrong(`Cannot save results inside a file: ${parent}`,400);
    const target=join(realpathSync(parent),relative(parent,candidate));
    try{mkdirSync(target,{recursive:true,mode:0o700});}
    catch(e){throw wrong(`Cannot create the results folder ${target}: ${e.code==='EACCES'||e.code==='EPERM'?'permission denied':e.message}`,403);}
    return realpathSync(target);
  }
  function outputFolders(){
    return readdirSync(outputs,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.name.startsWith('.')&&!e.isSymbolicLink())
      .map(e=>e.name).filter(n=>/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(n)).slice(0,500);
  }
  function activateResultDirectory(path){
    if(current && ['running','preparing'].includes(current.status))throw wrong('Cannot change results during an active job.',409);
    const selected=browseEntries('output',path).path;
    if(selected===outputs)throw wrong('Select a completed analysis folder.',400);
    const hasResults=readdirSync(selected).some(name=>/\.(results\.tsv|osw|oswpq|xipm)$/i.test(name)||/\.(protein|peptide)\.matrix\.tsv$/i.test(name)||
      /^(precursors|precursor_matrix|peptide_matrix|protein_group_matrix)\.(tsv|parquet)$/i.test(name));
    if(!hasResults)throw wrong('Selected directory contains no recognised OpenDIA results.',400);
    current={id:`saved-${selected.split(sep).at(-1)}`,status:'completed',outputDir:selected,logs:[],logCount:0,exitCode:0,
      resultFile:findResult(selected),child:null,logStream:null,cancelled:false};
    return jobSnapshot();
  }
  function manifestFiles(name,content){
    if(typeof name!=='string'||!/\.(txt|tsv|json)$/i.test(name)||typeof content!=='string'||content.length>60_000)throw wrong('Choose a TXT, TSV or JSON manifest under 60 KB.');
    let entries;
    if(/\.json$/i.test(name)){
      let value;try{value=JSON.parse(content);}catch{throw wrong('Invalid JSON manifest.');}
      if(!Array.isArray(value) && value && typeof value==='object' && (value.libraryMode!==undefined || value.workingFormat!==undefined || value.outputFormat!==undefined || value.peakmapsOut!==undefined))
        throw wrong('This JSON is a saved OpenDIA analysis state, not a raw-file manifest. Use Load state at the top of Analysis.');
      entries=Array.isArray(value)?value:value?.rawFiles;
    }else{
      const lines=content.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'));
      const names=['path','file','filename','file_path','filepath','raw_path','raw_file','raw_file_path'];
      const header=lines[0]?.split('\t').map(s=>s.trim().replace(/^"|"$/g,'').toLowerCase());
      const col=header?.findIndex(s=>names.includes(s))??-1;
      if(/\.tsv$/i.test(name)&&col<0&&lines.some(l=>l.includes('\t')))throw wrong('TSV manifest requires a named path column.');
      entries=lines.slice(col<0?0:1).map(l=>(col<0?l:l.split('\t')[col])?.trim().replace(/^"|"$/g,''));
    }
    if(!Array.isArray(entries))throw wrong('Unsupported manifest structure: JSON requires an array or rawFiles string array; TXT/TSV requires path entries.');
    if(!entries.length)throw wrong('Manifest contains no raw paths; TXT needs one path per line, TSV a path/file_path/filename header, or JSON a rawFiles array.');
    if(entries.length>64)throw wrong(`Manifest contains ${entries.length} paths; the local worker permits 64 inputs per run.`);
    if(entries.some(x=>typeof x!=='string'||!x.trim()))throw wrong('Manifest contains an empty or non-string raw path.');
    return [...new Set(entries.map(entry=>checkPath(isAbsolute(entry)?entry:join(data,entry),'raw')))];
  }
  async function nativeDialog(kind){
    if(!['raw','rawFolder','reference','output'].includes(kind))throw wrong('Unsupported native dialog type.');
    if(dialogActive)throw wrong('A native file dialog is already open.',409);
    if(current && ['running','preparing'].includes(current.status))throw wrong('Do not change inputs while a run is active.',409);
    dialogActive=true;
    try{
      const paths=await nativePicker({kind,root:kind==='output'?outputs:data});
      if(!Array.isArray(paths)||paths.length>(kind==='raw'?64:1))throw wrong('Invalid native dialog result.');
      if(kind==='output'){
        // Reuse worker root/symlink checks; do not create new filesystem permissions.
        return {paths:paths.map(path=>browseEntries('output',path).path)};
      }
      if(kind==='rawFolder' && paths.some(path=>!path.toLowerCase().endsWith('.d')))throw wrong('Select a complete Bruker .d directory.');
      return {paths:paths.map(path=>checkPath(path,kind==='reference'?'reference':'raw'))};
    }finally{dialogActive=false;}
  }
  function validateSavedInputs(rawFiles,reference){
    if(!Array.isArray(rawFiles)||rawFiles.length>64||rawFiles.some(p=>typeof p!=='string'||p.length>2048)||
       typeof reference!=='string'||reference.length>2048)throw wrong('Invalid saved analysis input paths.');
    const validated=[],unavailable=[];
    for(const path of rawFiles){
      try{validated.push(checkPath(path,'raw'));}catch(e){unavailable.push({path,reason:e.message});}
    }
    let validReference='';
    if(reference){try{validReference=checkPath(reference,'reference');}catch(e){unavailable.push({path:reference,reason:e.message});}}
    return {rawFiles:[...new Set(validated)],reference:validReference,unavailable};
  }
  async function engineHelp(detailed){
    const engineExe=requireEngine();
    try{
      const {stdout,stderr}=await execFileAsync(engineExe,[detailed?'--helphelp':'--help'],{timeout:20_000,maxBuffer:8*1024*1024,env:engineProcessEnv()});
      return (stdout+stderr).slice(0,8*1024*1024);
    }catch(e){if(e.stdout||e.stderr)return String(e.stdout||'')+String(e.stderr||'');throw wrong('OpenDIA help could not be retrieved.',502);}
  }
  async function ollama(path,payload,timeout){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const reply=await fetch(`http://127.0.0.1:${ollamaPort}/api/${path}`,{
        method:payload?'POST':'GET',headers:payload?{'Content-Type':'application/json'}:{},
        body:payload?JSON.stringify(payload):undefined,signal:controller.signal,redirect:'error',
      });
      if(!reply.ok)throw wrong(`Local Ollama returned HTTP ${reply.status}.`,502);
      if(Number(reply.headers.get('content-length'))>512_000)throw wrong('Ollama response too large.',502);
      const result=await reply.text();
      if(result.length>512_000)throw wrong('Ollama response exceeds 512 KB.',502);
      try{return JSON.parse(result);}catch{throw wrong('Ollama returned invalid JSON.',502);}
    }catch(e){if(e.status)throw e;throw wrong('Local Ollama is unavailable or timed out. Start Ollama on this computer.',502);}
    finally{clearTimeout(timer);}
  }
  function checkedModel(input){
    if(typeof input!=='string'||! /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(input))throw wrong('Invalid Ollama model name.');
    return input;
  }
  // The assistant runs in the Rust helper (`opendia-science --assistant`), like the desktop app.
  function requireAssistantHelper(){
    if(!scienceAvailable)throw wrong('The assistant needs the OpenDIA helper program, which is missing from this installation.',503);
  }
  /** Only results folders this worker created or listed in History may be read. */
  function knownOutput(dir){
    if(typeof dir!=='string'||!dir)return null;
    if(current?.outputDir===dir)return dir;
    return [...history.values()].some(item=>item.outputDir===dir)&&safeHistoryOutput(dir)?dir:null;
  }
  function checkedAgentRequest(r){
    if(!r||typeof r!=='object'||!['ollama','openai','anthropic'].includes(r.provider)||typeof r.model!=='string'||
      !Array.isArray(r.messages)||r.messages.length<1||r.messages.length>40)throw wrong('Invalid assistant request.');
    // From the browser, cloud models are reached only at their official addresses (no custom endpoint).
    return {...r,endpoint:null,analysisDir:r.readAnalysis?knownOutput(r.analysisDir):null,
      sessionLog:Array.isArray(r.sessionLog)?r.sessionLog.slice(-2000).map(line=>String(line).slice(0,500)):[]};
  }
  function assistantCall(command,args){
    requireAssistantHelper();
    return new Promise((accept,reject)=>{
      const child=spawn(scienceExe,['--assistant'],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
      let output='';
      const timer=setTimeout(()=>child.kill('SIGKILL'),30_000);
      child.stdout.on('data',chunk=>{if(output.length<4*1024*1024)output+=chunk;});
      child.stdin.on('error',()=>{});
      child.on('error',()=>{clearTimeout(timer);reject(wrong('Cannot start the assistant helper.',502));});
      child.on('close',()=>{
        clearTimeout(timer);
        let reply;
        try{reply=JSON.parse(output.trim().split('\n').at(-1));}catch{return reject(wrong('The provider did not answer in time.',504));}
        if(reply?.ok)accept(reply.result);else reject(wrong(String(reply?.error||'The request failed.').slice(0,400),502));
      });
      child.stdin.end(JSON.stringify({command,args})+'\n');
    });
  }
  /** Streams the helper's `{event}` lines and its final `{ok,…}` line to the browser as NDJSON. */
  function streamAssistant(res,request){
    requireAssistantHelper();
    const child=spawn(scienceExe,['--assistant'],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    let buffer='',finished=false;
    child.stdout.on('data',chunk=>{
      buffer+=chunk;
      for(let end=buffer.indexOf('\n');end>=0;end=buffer.indexOf('\n')){
        const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
        let message;
        try{message=JSON.parse(line);}catch{continue;}
        if('ok' in message)finished=true;
        res.write(JSON.stringify(message)+'\n');
      }
      if(buffer.length>1024*1024)buffer='';
    });
    child.stdin.on('error',()=>{});
    child.on('error',()=>{if(!finished){finished=true;res.end(JSON.stringify({ok:false,error:'Cannot start the assistant helper.'})+'\n');}});
    child.on('close',()=>{
      if(!finished)res.write(JSON.stringify({ok:false,error:'The assistant stopped unexpectedly.'})+'\n');
      finished=true;res.end();
    });
    // The browser closed the request (Stop, or the page went away): stop the helper.
    res.on('close',()=>{
      if(child.exitCode!==null||child.signalCode)return;
      try{child.stdin.end('cancel\n');}catch{}
      setTimeout(()=>{if(child.exitCode===null)child.kill('SIGKILL');},3000).unref();
    });
    child.stdin.write(JSON.stringify({command:'chat',args:{request}})+'\n');
  }
  function safeName(name){
    if(typeof name!=='string'||name.length<1||name.length>200||name==='.'||name==='..'||/[\\/\0-\x1f]/.test(name))throw wrong('Invalid uploaded file or folder name.');
    return name;
  }
  function uploadFormat(name,kind){
    const f=registry.find(item=>item.kind===kind&&name.toLowerCase().endsWith(item.suffix)
      && (item.handling==='direct'||(kind==='raw'&&['unzip_d','gunzip'].includes(item.handling))));
    if(!f || (kind==='raw'&&f.suffix==='.d'))throw wrong('Upload a supported raw file, including .d.zip, or use Add .d folder for Bruker directories.');
    return f;
  }
  async function stageBrukerZip(archive,destination){
    // ponytail: Python stdlib zipfile supports ZIP64 safely without adding a JS ZIP stack.
    // This is a localhost worker: Python 3 is required only when uploading .d.zip files.
    const python=process.env.OPENDIA_PYTHON||(process.platform==='win32'?'py':'python3');
    const args=[...(process.platform==='win32'&&!process.env.OPENDIA_PYTHON?['-3']:[]),
      join(resourceRoot,'scripts/stage-bruker-zip.py'),archive,destination];
    try{await execFileAsync(python,args,{timeout:30*60*1000,maxBuffer:64*1024});}
    catch(error){
      const message=String(error.stderr||error.message||'ZIP extraction failed').trim().slice(0,300);
      throw wrong(`Could not prepare Bruker .d.zip: ${message}`);
    }
  }
  async function receiveFile(req,path,{allowEmpty=false}={}){
    const announced=Number(req.headers['content-length']);
    if(req.headers['content-length'] && (!Number.isSafeInteger(announced)||announced>MAX_UPLOAD_FILE||announced+totalUploadBytes>MAX_UPLOAD_SESSION))throw wrong('Upload exceeds the per-file (32 GiB) or session (96 GiB) limit.',413);
    let bytes=0;
    try{
      await pipeline(req,new Transform({transform(chunk,encoding,done){
        bytes+=chunk.length;
        totalUploadBytes+=chunk.length;
        if(bytes>MAX_UPLOAD_FILE||totalUploadBytes>MAX_UPLOAD_SESSION)done(wrong('Upload quota exceeded.',413));
        else done(null,chunk);
      }}),createWriteStream(path,{flags:'wx',mode:0o600}));
      // Bruker .d directories can contain genuine zero-byte marker/metadata files.
      // Standalone raw/reference/ZIP uploads must still contain data.
      if(!bytes && !allowEmpty)throw wrong('Empty upload is not accepted.');
      return bytes;
    }catch(error){totalUploadBytes-=bytes;rmSync(path,{force:true});throw error;}
  }
  async function receiveUpload(req,url){
    if(current && ['running','preparing'].includes(current.status))throw wrong('Finish the current analysis before uploading more inputs.',409);
    const kind=url.searchParams.get('kind'),name=safeName(url.searchParams.get('name'));
    if(kind!=='raw'&&kind!=='reference')throw wrong('Invalid upload kind.');
    const format=uploadFormat(name,kind);
    const folder=join(uploadRoot,randomUUID());
    mkdirSync(folder,{mode:0o700});
    const location=join(folder,name);
    let receivedBytes=0;
    try{
      receivedBytes=await receiveFile(req,location);
      const staged=format.handling==='unzip_d'?join(folder,'input.d'):location;
      if(format.handling==='unzip_d')await stageBrukerZip(location,staged);
      uploadedFiles.add(staged);
      return {path:staged,name};
    }catch(error){
      // A rejected/corrupt ZIP must not use up the session's upload allowance.
      totalUploadBytes-=receivedBytes;
      rmSync(folder,{recursive:true,force:true});throw error;
    }
  }
  function startFolder(name,expectedFiles){
    safeName(name);
    if(!name.toLowerCase().endsWith('.d'))throw wrong('Directory upload requires a Bruker .d folder.');
    if(!Number.isInteger(expectedFiles)||expectedFiles<1||expectedFiles>MAX_DIRECTORY_FILES)throw wrong('A bounded expected file count is required.');
    if(folders.size>=16)throw wrong('Too many uploaded directories in this session.',413);
    const id=randomUUID(),dir=join(uploadRoot,id,name);
    mkdirSync(dir,{recursive:true,mode:0o700});
    folders.set(id,{path:dir,name,files:0,bytes:0,expectedFiles,complete:false});
    return {id};
  }
  async function receiveFolderFile(req,url){
    const folder=folders.get(url.searchParams.get('id'));
    if(!folder||folder.complete)throw wrong('Unknown or completed directory upload.');
    if(folder.files>=folder.expectedFiles)throw wrong('Uploaded directory already has its expected file count.',413);
    const rel=url.searchParams.get('path');
    if(typeof rel!=='string'||rel.length>2048)throw wrong('Invalid directory relative path.');
    const segments=rel.split('/').map(safeName);
    const location=join(folder.path,...segments);
    if(!inside(folder.path,location))throw wrong('Directory traversal is not allowed.');
    if(existsSync(location))throw wrong('Duplicate file in uploaded directory.');
    mkdirSync(resolve(location,'..'),{recursive:true,mode:0o700});
    const bytes=await receiveFile(req,location,{allowEmpty:true});
    folder.files++;
    folder.bytes+=bytes;
    return {uploaded:true};
  }
  function finishFolder(id){
    const folder=folders.get(id);
    if(!folder||folder.complete||!folder.files||folder.files!==folder.expectedFiles)throw wrong('Directory upload is incomplete.');
    if(!folder.bytes)throw wrong('Bruker .d directory contains no non-empty data files.');
    folder.complete=true;
    return {path:folder.path,name:folder.name,files:folder.files};
  }
  function checkPath(file,kind){
    if(!isAbsolute(file))throw wrong(`${kind} must use an absolute worker-machine path.`);
    let canonical;
    try{canonical=realpathSync(file);}catch{throw wrong(`Cannot read ${kind} input on this worker: ${file}`);}
    const name=file.toLowerCase();
    const format=registry.find(f=>f.kind===kind && name.endsWith(f.suffix) &&
      (f.handling==='direct'||(kind==='raw'&&f.handling==='gunzip')));
    if(!format)throw wrong(`Unsupported or staging-required ${kind} format in local web mode: ${file}`);
    const info=statSync(canonical);
    if(format.suffix==='.d'?!info.isDirectory():!info.isFile())throw wrong(`Invalid ${kind} file/directory: ${file}`);
    return canonical;
  }
  // Raw data tab: read-only `opendia-science --raw` operations, independent of completed analysis jobs.
  // The browser names a run or library path; the worker checks it and never passes other input to the helper.
  // Closing the browser request (Cancel, new peptide) stops the helper.
  const RAW_COMMANDS=new Set(['runs','overview','spectrum','scheme','extract','scan_at','peptide','library_search','library_precursor']);
  let rawRunning=0;
  async function rawRequest(payload,res){
    if(!rawAvailable)throw wrong('Reading raw data needs the OpenDIA helper program (opendia-science), which is missing from this installation.',503);
    if(!payload||typeof payload!=='object'||Array.isArray(payload))throw wrong('Invalid raw-data request.');
    // Older clients send {path,operation,scanIndex,before,after}.
    const command=payload.command??payload.operation;
    const args=payload.args&&typeof payload.args==='object'&&!Array.isArray(payload.args)?{...payload.args}:{path:payload.path,scanIndex:payload.scanIndex,before:payload.before,after:payload.after};
    if(!RAW_COMMANDS.has(command))throw wrong('Unknown raw-data operation.');
    // Results name each run by its file stem, or by the unpacked-copy key for .mzML.gz inputs.
    if(command==='runs'){
      if(!Array.isArray(args.paths)||args.paths.length>64)throw wrong('Choose at most 64 runs.');
      return {runs:args.paths.map(path=>{
        if(typeof path!=='string')return null;
        if(/\.mzml\.gz$/i.test(path)){try{const real=realpathSync(path),st=statSync(real,{bigint:true});return createHash('sha256').update(`${real}\0${st.size}\0${st.mtimeNs}`).digest('hex');}catch{return null;}}
        return basename(path).replace(/\.(mzml|d|raw|wiff|mzxml|sqmass)$/i,'');
      })};
    }
    if((command==='spectrum'||command==='scheme')&&(!Number.isSafeInteger(args.scanIndex)||args.scanIndex<0))throw wrong('Scan index must be a nonnegative integer.');
    if(command==='scheme'&&![args.before,args.after].every(n=>Number.isInteger(n)&&n>=0&&n<=2))throw wrong('Choose at most two neighbouring groups each way.');
    if(command.startsWith('library_'))args.path=checkPath(String(args.path??''),'reference');
    else if(command!=='peptide'){
      if(typeof args.path!=='string'||args.path.length>2048)throw wrong('Choose a raw data file.');
      let link;try{link=lstatSync(resolve(args.path)).isSymbolicLink();}catch{throw wrong(`Cannot find this raw file: ${args.path}`,404);}
      if(link)throw wrong('Choose the raw file itself, not a link to it.',403);
      let path=checkPath(args.path,'raw');
      // Only the worker derives the unpacked copy; the browser may name the original input only.
      if(path.toLowerCase().endsWith('.mzml.gz'))path=await prepareCompressedMzML(path,mzMLCache);
      args.path=path;
    }
    const encoded=JSON.stringify({command,args});
    if(encoded.length>65536)throw wrong('Raw-data request too large.',413);
    if(rawRunning>=4)throw wrong('Four raw-data reads are already running. Retry when one finishes.',429);
    rawRunning++;
    try{
      const result=await new Promise((accept,reject)=>{
        const child=spawn(scienceExe,['--raw'],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
        const pieces=[];let size=0,overflow=false,timedOut=false;
        const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},15*60*1000);
        const stop=()=>{if(!res.writableEnded)child.kill('SIGKILL');};
        res.once('close',stop);
        child.stdout.on('data',chunk=>{size+=chunk.length;if(size>MAX_SCIENCE_JSON*2){overflow=true;child.kill('SIGKILL');}else pieces.push(chunk);});
        child.on('error',reject);
        child.on('close',code=>{clearTimeout(timer);res.off('close',stop);
          if(timedOut)return reject(wrong('Reading the raw data took longer than 15 minutes.',504));
          if(overflow)return reject(wrong('The raw-data answer is larger than 32 MB. Choose a smaller RT window.',413));
          try{accept(JSON.parse(Buffer.concat(pieces).toString('utf8')));}catch{reject(wrong(code===0?'Malformed raw-data answer.':'The raw-data reader stopped.',502));}
        });
        child.stdin.end(encoded);
      });
      if(!result||result.ok!==true)throw wrong(String(result?.error||'Reading the raw data failed.').slice(0,400),422);
      return result.result;
    }finally{rawRunning--;}
  }
  async function readJson(req,limit=LIMIT){
    if(!(req.headers['content-type']||'').startsWith('application/json'))throw wrong('Expected JSON.');
    let total=0;const pieces=[];
    for await(const chunk of req){total+=chunk.length;if(total>limit)throw wrong(`Request exceeds ${Math.round(limit/1024)} KiB.`,413);pieces.push(chunk);}
    try{return JSON.parse(Buffer.concat(pieces).toString('utf8'));}catch{throw wrong('Invalid JSON.');}
  }
  function jobSnapshot(){if(!current)return null;const {id,status,outputDir,logs,logCount,exitCode,resultFile,startedAt,finishedAt}=current;return {id,status,outputDir,logs:logs.slice(-800),logCount,exitCode,resultAvailable:!!resultFile,startedAt:startedAt??null,finishedAt:finishedAt??null};}
  function append(job,prefix,chunk){
    // ponytail: bounded in-memory log; full output remains at outputDir/opendia.log.
    const text=String(chunk).slice(0,32768);
    job.logStream.write(`[${prefix}] ${text}`);
    const lines=text.split(/\r?\n/);
    for(const line of lines){if(line){job.logs.push(`[${prefix}] ${line.slice(0,2000)}`);job.logCount++;}}
    if(job.logs.length>1200)job.logs.splice(0,job.logs.length-1000);
  }
  function artifactKind(name){
    const n=name.toLowerCase();
    if(!n.endsWith('.tsv'))return null;
    if(n.endsWith('.results.tsv')||n==='precursors.tsv')return 'results';
    if(n.includes('precursor') && n.includes('matrix'))return 'precursor';
    if(n.includes('protein') && (n.includes('matrix')||n.endsWith('.protein.tsv')))return 'protein';
    if(n.includes('peptide') && (n.includes('matrix')||n.endsWith('.peptide.tsv')))return 'peptide';
    return null;
  }
  function findResult(dir){
    const files=walkArtifacts(dir).filter(entry=>entry.kind==='results');
    return files.length===1?files[0].path:null; // no arbitrary choice among runs
  }
  function walkArtifacts(dir){
    const files=[],todo=[{directory:dir,depth:0}],maxEntries=2000;
    let visited=0;
    while(todo.length){
      const {directory,depth}=todo.shift();
      for(const name of readdirSync(directory)){
        if(++visited>maxEntries)throw wrong('Too many output entries to discover.',413);
        if(name.startsWith('.'))continue; // never traverse upload staging
        const path=join(directory,name),info=lstatSync(path);
        if(info.isSymbolicLink())continue;
        if(info.isDirectory()&&depth<3){todo.push({directory:path,depth:depth+1});continue;}
        const kind=artifactKind(name);
        if(!kind||!info.isFile()||(kind!=='results'&&info.size>MAX_MATRIX))continue;
        const relativeName=relative(dir,path).split(sep).join('/');
        files.push({name:relativeName,kind,path,bytes:info.size});
        if(files.length>1000)throw wrong('Too many result artifacts.',413);
      }
    }
    return files.sort((a,b)=>a.name.localeCompare(b.name));
  }
  function jobArtifacts(){
    if(!current||current.status!=='completed')throw wrong('No completed analysis outputs to inspect.',409);
    return walkArtifacts(current.outputDir);
  }
  // Only artifacts of the latest completed job are readable. In particular,
  // never forward caller-chosen absolute paths to the privileged Rust binary.
  function checkedScienceFile(candidate,extensions){
    if(!current||current.status!=='completed')throw wrong('No completed analysis to inspect.',409);
    if(typeof candidate!=='string'||candidate.length>4096)throw wrong('Invalid science artifact path.');
    let canonical;
    try{canonical=realpathSync(resolve(candidate));}catch{throw wrong('Science artifact is missing.',404);}
    if(!inside(current.outputDir,canonical)||!extensions.some(ext=>canonical.toLowerCase().endsWith(ext))||
       !statSync(canonical).isFile()||lstatSync(candidate).isSymbolicLink())
      throw wrong('Science artifact is outside the completed analysis or has an invalid type.',403);
    return canonical;
  }
  async function scienceRequest(payload){
    if(!scienceAvailable)throw wrong('Native Rust science bridge is not installed; build opendia-science first.',503);
    if(!current||current.status!=='completed')throw wrong('Complete an analysis before viewing native science artifacts.',409);
    if(!payload||typeof payload!=='object'||Array.isArray(payload)||!SCIENCE_COMMANDS.has(payload.command)||
       !payload.args||typeof payload.args!=='object'||Array.isArray(payload.args))throw wrong('Unknown or invalid science request.');
    const {command}=payload, args={...payload.args};
    if(command.startsWith('discover_'))args.outputDir=current.outputDir;
    else if(command==='query_scored_features'){
      if(!args.query||typeof args.query!=='object'||Array.isArray(args.query)||
         !Number.isInteger(args.query.limit)||args.query.limit<1||args.query.limit>200||
         !Number.isInteger(args.query.offset)||args.query.offset<0||args.query.offset>30_000_000)
        throw wrong('Invalid scored window.');
      args.query={...args.query,path:checkedScienceFile(args.query.path,['.osw','.oswpq','opendia.feature.parquet'])};
    }else {
      const extensions=command.includes('traces')?['.xic','.xim','.xipm']:command==='read_peak_map'?['.xipm']:['.osw','.oswpq','opendia.feature.parquet'];
      args.path=checkedScienceFile(args.path,extensions);
      if(command==='read_saved_traces'){
        if(typeof args.query!=='string'||args.query.length>256||!Number.isInteger(args.limit)||args.limit<1||args.limit>40)
          throw wrong('Invalid saved-trace request.');
      }
      if(command==='read_linked_traces'||command==='read_peak_map'){
        if(typeof args.run!=='string'||args.run.length>512||!Number.isInteger(args.limit)||args.limit<1||args.limit>(command==='read_peak_map'?120:40)||
          (args.featureId!==null&&args.featureId!==undefined&&!/^-?\d{1,19}$/.test(args.featureId))||
          (args.precursorIdText!==null&&args.precursorIdText!==undefined&&
            (typeof args.precursorIdText!=='string'||!/^-?(0|[1-9]\d{0,18})$/.test(args.precursorIdText))))
          throw wrong('Invalid linked-trace request.');
      }
    }
    // The binary inherits no browser path or shell input. Time and output are bounded.
    const encoded=JSON.stringify({command,args});
    if(encoded.length>65536)throw wrong('Science request too large.',413);
    if(waitingScience.length===0&&canStartScience(command))grantScience(command);
    else {
      if(waitingScience.length>=24)throw wrong('Native science queue is full. Retry after outstanding reads finish.',429);
      await new Promise((resolveWait,rejectWait)=>{
        const waiter={command,resume:resolveWait};
        waitingScience.push(waiter);
        waiter.timer=setTimeout(()=>{
          const idx=waitingScience.indexOf(waiter);
          if(idx>=0){waitingScience.splice(idx,1);drainScience();rejectWait(wrong('Native science reader queue timed out.',503));}
        },10*60*1000);
        drainScience();
      });
    }
    try {
      const result=await new Promise((accept,reject)=>{
        const child=spawn(scienceExe,[],{cwd:current.outputDir,shell:false,stdio:['pipe','pipe','pipe']});
        let output='',finished=false,overflow=false;
        const budgetMs=['read_workflow_scores','read_scored_fdr','query_scored_features'].includes(command)?10*60*1000:120000;
        let timedOut=false;
        const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},budgetMs);
        child.stdout.on('data',chunk=>{
          if(overflow)return;
          if(output.length+chunk.length>MAX_SCIENCE_JSON){overflow=true;child.kill('SIGKILL');return;}
          output+=chunk.toString();
        });
        // Do not accumulate native stderr; return a bounded generic error instead.
        child.stderr.resume();
        child.on('error',reject);
        child.on('close',code=>{clearTimeout(timer);if(finished)return;finished=true;
          if(timedOut)return reject(wrong(`Native ${command} exceeded ${Math.round(budgetMs/60000)} minutes. The source may be too large for the current reader; verify disk/RAM and share the worker log.`,504));
          if(overflow)return reject(wrong('Native science response exceeds its 16 MiB safety limit.',413));
          if(code!==0)return reject(wrong(`Native ${command} exited unsuccessfully (code ${code}); check scoring archive integrity and available disk/RAM.`,502));
          try{accept(JSON.parse(output));}catch{reject(wrong('Malformed native science response.',502));}
        });
        child.stdin.end(encoded);
      });
      if(!result||result.ok!==true)throw wrong(String(result?.error||'Native science query failed.').slice(0,400),422);
      return result.result;
    }finally{
      activeScience--;
      if(!LIGHT_SCIENCE.has(command))activeScoring--;
      drainScience();
    }
  }
  async function launch(config){
    if(launchPending||(current && ['preparing','running'].includes(current.status)))throw wrong('Another OpenDIA job is already running.',409);
    launchPending=true;
    try{
    requireEngine();
    const raw=typedFields(config);
    const paths=[];
    for(const file of raw.rawFiles){
      const canonical=checkPath(file,'raw');
      paths.push(canonical.toLowerCase().endsWith('.mzml.gz')
        ? await prepareCompressedMzML(canonical,mzMLCache):canonical);
    }
    const reference=checkPath(raw.reference,'reference');
    const id=randomUUID(),outputDir=join(outputParent(raw.outputDir),id);
    // Frontend and server share buildArgs; only server chooses executable/output.
    const checked={...raw,executable:exe,rawFiles:paths,reference,outputDir};
    let args;
    try {
      if(splitArgs(raw.extraArgs).length>128)throw new Error('Advanced arguments exceed 128 tokens.');
      args=buildArgs(checked); // Reject managed flags and invalid option syntax as user input.
    }
    catch(error) { throw wrong(error instanceof Error ? error.message : 'Invalid analysis arguments.'); }
    if(args.length>192)throw wrong('Too many command arguments for the local worker.');
    mkdirSync(outputDir,{mode:0o700});
    const job={id,status:'preparing',startedAt:Date.now(),finishedAt:null,outputDir,logs:[],logCount:0,exitCode:null,resultFile:null,child:null,logStream:createWriteStream(join(outputDir,'opendia.log'),{flags:'a',mode:0o600}),cancelled:false};
    current=job;recordJob(job);
    const child=spawn(exe,args,{shell:false,cwd:outputDir,stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32',env:engineProcessEnv()});
    job.child=child;job.status='running';recordJob(job);
    child.stdout.on('data',chunk=>append(job,'stdout',chunk));
    child.stderr.on('data',chunk=>append(job,'stderr',chunk));
    child.on('error',err=>{job.status='failed';append(job,'worker',err.message);});
    child.on('close',(code,signal)=>{
      job.exitCode=code;job.finishedAt=Date.now();
      job.status=job.cancelled?'cancelled':code===0?'completed':'failed';
      append(job,'worker',`Process exited with code ${code}, signal ${signal??'none'}`);
      if(job.status==='completed'){
        try{job.resultFile=findResult(outputDir);}
        catch(error){append(job,'worker',`Results discovery skipped: ${String(error.message||error).slice(0,180)}`);}
      }
      job.logStream.end();recordJob(job);
    });
    return {id};
    }finally{launchPending=false;}
  }
  function cancel(){
    if(!current||!['preparing','running'].includes(current.status)||!current.child?.pid)throw wrong('No active job.',409);
    current.cancelled=true;
    // On POSIX cancel the process group, including spawned child processes.
    if(process.platform==='win32') current.child.kill('SIGTERM');
    else process.kill(-current.child.pid,'SIGTERM');
    return {cancelRequested:true};
  }
  const server=createServer(async(req,res)=>{
    try{
      // Any port of 127.0.0.1: an SSH tunnel (ssh -L 9000:127.0.0.1:8765) can use another local port. Other host
      // names stay rejected (DNS rebinding), and same-origin checks use the origin that the browser sees.
      const host=req.headers.host;
      if(typeof host!=='string'||!/^127\.0\.0\.1:\d{1,5}$/.test(host))throw wrong('Unexpected Host header.',403);
      const origin=`http://${host}`;
      const url=new URL(req.url||'/',base), pathname=url.pathname;
      // The hosted web app (GitHub Pages) may call the API with CORS. It has no cookie: it sends the key in a header.
      const hosted=pathname.startsWith('/api/local/')&&req.headers.origin===hostedOrigin;
      const appOrigin=given=>given===origin||(hosted&&given===hostedOrigin);
      if(hosted){res.setHeader('Access-Control-Allow-Origin',hostedOrigin);res.setHeader('Vary','Origin');}
      if(hosted&&req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST','Access-Control-Allow-Headers':'Content-Type, X-OpenDIA-Session','Access-Control-Max-Age':'600',
          ...(req.headers['access-control-request-private-network']==='true'?{'Access-Control-Allow-Private-Network':'true'}:{})});
        return res.end();
      }
      if(req.method!=='GET'&&req.method!=='HEAD'&&req.method!=='POST')throw wrong('Method not allowed.',405);
      // Keep localhost browser authority local, including when invoked by another site.
      if(req.headers['sec-fetch-site']==='cross-site'&&!hosted)throw wrong('Cross-site requests are not permitted.',403);
      if(pathname.startsWith('/api/local/')){
        if(req.headers.origin && !appOrigin(req.headers.origin))throw wrong('Unexpected Origin header.',403);
        if(pathname==='/api/local/health'&&req.method==='GET')return json(res,200,{service:'OpenDIA localhost worker',connected:false,...(openLink&&hostedOrigin?{pair:true}:{})});
        // "Connect this page" in the hosted web app: OpenDIA opens the web app link with its key in the browser of
        // this computer (openLink). The key itself never goes into the reply, so another user of this computer gains
        // nothing from the call. At most one browser tab every 5 s.
        if(pathname==='/api/local/pair'&&req.method==='POST'){
          if(!openLink||!hosted)throw wrong('Connect with the link that opendia-worker shows.',404);
          if(Date.now()-lastPair<5000)throw wrong('A browser tab was opened a moment ago.',429);
          lastPair=Date.now();
          return json(res,202,{opened:Boolean(await openLink(`${appUrl}#worker=${host.split(':')[1]}&key=${sessionToken}`))});
        }
        if(!authorized(req,hosted))throw wrong('Worker session token is missing or incorrect.',401);
        if(req.method==='GET'&&pathname==='/api/local/status')return json(res,200,{connected:true,mode:'localhost-only',engine:exe,engineInstalled:Boolean(exe),engineVersion:installedEngineVersion(exe),enginePlatform:enginePlatform(),engineInstall,predictionStore:predictionStoreStatus(),dataRoot:data,outputRoot:outputs,cpuCount:availableParallelism(),hostname:hostname(),scienceAvailable,rawAvailable,crossRunIpfSettings:true,protocolVersion:LOCAL_WORKER_PROTOCOL,workerVersion:WORKER_VERSION,updateCheck:!updateCheckOff(),workerSelfUpdate:Boolean(workerUpdater),workerUpdate});
        if(req.method==='GET'&&pathname==='/api/local/system')return json(res,200,systemUsage());
        if(req.method==='GET'&&pathname==='/api/local/telemetry')
          return json(res,200,{os:{darwin:'macos',win32:'windows'}[process.platform]??process.platform,arch:process.arch,disabled:telemetryOff()});
        if(req.method==='POST'&&pathname==='/api/local/telemetry'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const record=await readJson(req,4096),url=process.env.OPENDIA_TELEMETRY_URL??TELEMETRY_URL;
          if(telemetryOff()||!url||!record||typeof record!=='object'||Array.isArray(record))return json(res,200,{sent:false});
          const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(record),signal:AbortSignal.timeout(10_000)}).catch(()=>null);
          return json(res,200,{sent:!!response?.ok});
        }
        if(req.method==='GET'&&pathname==='/api/local/engine/latest'){
          try{const {version,release,name,size,platform}=await latestEngine({fetchImpl:releaseFetch});return json(res,200,{version,release,name,size,platform});}
          catch(error){throw wrong(String(error?.message||error).slice(0,400),502);}
        }
        if(req.method==='GET'&&pathname==='/api/local/prediction-store')return json(res,200,{...predictionStoreStatus(),install:storeInstall});
        if(req.method==='POST'&&pathname==='/api/local/prediction-store/install'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,202,startStoreInstall(await readJson(req,4096)));
        }
        if(req.method==='POST'&&(pathname==='/api/local/worker/update'||pathname==='/api/local/worker/restart')){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,202,pathname.endsWith('/update')?startWorkerUpdate():startWorkerRestart());
        }
        if(req.method==='POST'&&pathname==='/api/local/engine/install'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,202,startEngineInstall(await readJson(req,4096).catch(()=>({}))));
        }
        if(req.method==='GET'&&pathname==='/api/local/help')return json(res,200,{text:await engineHelp(url.searchParams.get('detailed')==='1')});
        if(req.method==='GET'&&pathname==='/api/local/fasta/taxonomy')
          return json(res,200,{taxa:await uniprotCall('taxonomy_search',{query:String(url.searchParams.get('q')||'').slice(0,80)})});
        if(req.method==='GET'&&pathname==='/api/local/fasta/download')return json(res,200,{download:fastaDownload,defaultFolder:fastaFolder});
        if(req.method==='POST'&&pathname.startsWith('/api/local/fasta/')){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          if(pathname==='/api/local/fasta/counts')return json(res,200,await uniprotCall('fasta_counts',{options:checkedFastaOptions((await readJson(req)).options)}));
          if(pathname==='/api/local/fasta/download')return json(res,202,startFastaDownload(await readJson(req)));
          if(pathname==='/api/local/fasta/cancel')return json(res,200,cancelFastaDownload());
        }
        if(req.method==='GET'&&pathname==='/api/local/fs/entries')return json(res,200,browseEntries(url.searchParams.get('kind'),url.searchParams.get('path'),{hidden:url.searchParams.get('hidden')==='1'}));
        if(req.method==='POST'&&pathname==='/api/local/fs/mkdir'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,200,makeFolder(await readJson(req)));
        }
        if(req.method==='GET'&&pathname==='/api/local/output/dirs')return json(res,200,{directories:outputFolders()});
        if(req.method==='POST'&&(pathname==='/api/local/raw/preview'||pathname==='/api/local/raw')){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,200,{ok:true,result:await rawRequest(await readJson(req),res)});
        }
        if(req.method==='POST'&&pathname==='/api/local/dialog'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {kind}=await readJson(req);return json(res,200,await nativeDialog(kind));
        }
        if(req.method==='POST'&&pathname==='/api/local/inputs/validate'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {rawFiles,reference}=await readJson(req);
          return json(res,200,validateSavedInputs(rawFiles,reference));
        }
        if(req.method==='POST'&&pathname==='/api/local/manifest'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {name,content}=await readJson(req);return json(res,200,{files:manifestFiles(name,content)});
        }
        if(req.method==='GET'&&pathname==='/api/local/assistant/models'){
          const reply=await ollama('tags',null,8000);
          return json(res,200,{models:(reply.models||[]).map(m=>m.name).filter(n=>typeof n==='string').slice(0,100)});
        }
        if(req.method==='POST'&&pathname==='/api/local/assistant/pull'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {model}=await readJson(req);await ollama('pull',{model:checkedModel(model),stream:false},60*60*1000);
          return json(res,200,{ok:true});
        }
        if(req.method==='POST'&&pathname==='/api/local/assistant/chat'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return streamAssistant(res,checkedAgentRequest((await readJson(req,1024*1024)).request));
        }
        if(req.method==='POST'&&pathname==='/api/local/assistant/cloud-models'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {provider,apiKey}=await readJson(req);
          if(!['openai','anthropic'].includes(provider)||typeof apiKey!=='string'||apiKey.length>512)throw wrong('Invalid model list request.');
          return json(res,200,{models:await assistantCall('cloud_models',{provider,apiKey})});
        }
        if(req.method==='GET'&&pathname==='/api/local/assistant/mcp')
          return json(res,200,{command:scienceAvailable?scienceExe:'',folder:outputs});
        if(req.method==='GET'&&pathname==='/api/local/job')return json(res,200,{job:jobSnapshot()});
        if(req.method==='GET'&&pathname==='/api/local/history')return json(res,200,{jobs:historyList()});
        if(req.method==='GET'&&pathname==='/api/local/history/log')return json(res,200,historyLog(url.searchParams.get('id')));
        if(req.method==='POST'&&pathname==='/api/local/history/forget'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,200,forgetHistory((await readJson(req)).id));
        }
        if(req.method==='POST'&&pathname==='/api/local/history/delete-files'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {id,confirmation}=await readJson(req);
          return json(res,200,await deleteHistoryFiles(id,confirmation));
        }
        if(req.method==='POST'&&pathname==='/api/local/upload'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          if(req.headers['content-type']!=='application/octet-stream')throw wrong('Expected streamed binary upload.');
          return json(res,201,await receiveUpload(req,url));
        }
        if(req.method==='POST'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          if(pathname==='/api/local/directory/start')return json(res,201,startFolder(...((data)=>[data.name,data.expectedFiles])(await readJson(req))));
          if(pathname==='/api/local/directory/finish')return json(res,201,finishFolder((await readJson(req)).id));
          if(pathname==='/api/local/directory/file'){
            if(req.headers['content-type']!=='application/octet-stream')throw wrong('Expected streamed binary upload.');
            return json(res,201,await receiveFolderFile(req,url));
          }
          if(pathname==='/api/local/results/select')return json(res,200,{job:activateResultDirectory((await readJson(req)).path)});
          if(pathname==='/api/local/job')return json(res,202,await launch((await readJson(req)).config));
          if(pathname==='/api/local/job/cancel')return json(res,200,cancel());
        }
        if(req.method==='POST'&&pathname==='/api/local/science'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          return json(res,200,{ok:true,result:await scienceRequest(await readJson(req))});
        }
        if(req.method==='GET'&&pathname==='/api/local/results/index'){
          const name=url.searchParams.get('name');
          const artifact=jobArtifacts().find(item=>item.kind==='results'&&item.name===name);
          if(!artifact)throw wrong('Unknown or unsafe Results TSV artifact.',404);
          const index=await ensureResultsIndex(artifact.path,resultsIndexRoot);
          return json(res,200,{summary:indexedResultsSummary(index)});
        }
        if(req.method==='POST'&&pathname==='/api/local/results/page'){
          if(!appOrigin(req.headers.origin))throw wrong('Expected a request from the OpenDIA app.',403);
          const {name,...query}=await readJson(req);
          if(!Number.isSafeInteger(query.offset)||query.offset<0||!Number.isInteger(query.limit)||query.limit<1||query.limit>200)throw wrong('Invalid Results page bounds.',400);
          const artifact=jobArtifacts().find(item=>item.kind==='results'&&item.name===name);
          if(!artifact)throw wrong('Unknown or unsafe Results TSV artifact.',404);
          const index=await ensureResultsIndex(artifact.path,resultsIndexRoot);
          return json(res,200,indexedResultsPage(index,query));
        }
        if(req.method==='GET'&&pathname==='/api/local/job/artifacts')
          return json(res,200,{artifacts:jobArtifacts()});
        if(req.method==='GET'&&pathname==='/api/local/job/artifact'){
          const name=url.searchParams.get('name');
          // Exactly one basename in the latest completed output directory; no caller-supplied paths.
          const artifact=jobArtifacts().find(item=>item.name===name);
          if(!artifact)throw wrong('Unknown or unsafe TSV artifact.',404);
          res.writeHead(200,{'Content-Type':'text/tab-separated-values; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
          return createReadStream(artifact.path).pipe(res);
        }
        if(req.method==='GET'&&pathname==='/api/local/job/results'){
          if(!current||!current.resultFile)throw wrong('No single results TSV available for the completed job.',404);
          const file=current.resultFile;
          if(!file.startsWith(`${current.outputDir}${sep}`)||lstatSync(file).isSymbolicLink())throw wrong('Unsafe result artifact.',403);
          res.writeHead(200,{'Content-Type':'text/tab-separated-values; charset=utf-8','Content-Disposition':`attachment; filename="${file.split(sep).at(-1)}"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
          return createReadStream(file).pipe(res);
        }
        throw wrong('Unknown worker API.',404);
      }
      if(req.method!=='GET'&&req.method!=='HEAD')throw wrong('Method not allowed.',405);
      // Never expose filesystem outside the built static distribution.
      // With requireKey (a shared computer such as a cluster node), other users can reach 127.0.0.1 too. The first
      // page load must carry the key that `opendia-worker` printed; it becomes the cookie and leaves the address bar.
      if(requireKey&&pathname==='/'&&req.method==='GET'&&(url.searchParams.has('key')||!authorized(req))){
        const given=Buffer.from(String(url.searchParams.get('key')||''));
        const keyed=given.length===authBytes.length&&timingSafeEqual(given,authBytes);
        if(keyed||authorized(req)){
          res.writeHead(303,{'Location':'/','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
            ...(keyed?{'Set-Cookie':`${sessionCookie(req)}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict`}:{})});
          return res.end();
        }
        res.writeHead(401,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
          'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"});
        return res.end('<!doctype html><meta charset="utf-8"><title>OpenDIA</title><body style="font:16px system-ui;max-width:40em;margin:4em auto;line-height:1.5"><h1>Open the full link</h1><p>This OpenDIA needs its key. Open the link that <code>opendia-worker</code> printed when it started (it ends with <code>?key=…</code>).</p><p>To see the link again, run <code>opendia-worker status</code> on the computer that runs OpenDIA.</p></body>');
      }
      const relativeUrl=pathname==='/'?'index.html':decodeURIComponent(pathname).replace(/^\/+/, '');
      const file=resolve(dist,relativeUrl);
      if(!inside(dist,file) || !existsSync(file)||!statSync(file).isFile()||lstatSync(file).isSymbolicLink()||!inside(dist,realpathSync(file)))throw wrong('Not found.',404);
      res.writeHead(200,{
        'Content-Type':mime[extname(file)]||'application/octet-stream',
        'X-Content-Type-Options':'nosniff','Cache-Control':'no-store',
        'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
        'Cross-Origin-Resource-Policy':'same-origin',
        // Browser automatically sends this private session cookie on same-origin API requests.
        // Do not remove auth/Origin/Host validation when removing the visible token field.
        ...(pathname==='/' && req.method==='GET' && !requireKey ? {'Set-Cookie':`${sessionCookie(req)}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict`} : {}),
        'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'"
      });
      if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res);
    }catch(err){json(res,err.status||500,{error:err.status?err.message:'Internal worker error.'});}
  });
  await new Promise((resolveStart,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolveStart);});
  base=`http://127.0.0.1:${server.address().port}`;
  return {server,url:base,token:sessionToken,appLink:appUrl?`${appUrl}#worker=${server.address().port}&key=${sessionToken}`:null,close:()=>new Promise(resolveClose=>{
    if(current&&current.status==='running'){try{cancel();}catch{}}
    server.close(()=>{rmSync(uploadRoot,{recursive:true,force:true});resolveClose();});
  })};
}

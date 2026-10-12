/** Localhost-only OpenDIA browser companion. Not a remote/multi-user compute service. */
import {createServer} from 'node:http';
import {randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, readdirSync, statSync, lstatSync, createWriteStream, rmSync} from 'node:fs';
import {resolve, relative, isAbsolute, extname, join, sep} from 'node:path';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {buildArgs, splitArgs} from '../src/command.ts';

const sourceRoot=resolve(process.cwd()); // Run from the OpenDIA GUI repository root.
const execFileAsync=promisify(execFile);
const LIMIT=65536;
const MAX_RESULT=128*1024*1024;
// ponytail: local-only streaming uploads; a quota is not a multi-user storage manager.
const MAX_UPLOAD_FILE=32*1024**3, MAX_UPLOAD_SESSION=96*1024**3, MAX_DIRECTORY_FILES=10000;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'};
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
const inside=(root,p)=>{const rel=relative(root,p);return rel!=='' && rel!=='..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);};
const wrong=(message,status=400)=>Object.assign(new Error(message),{status});

function typedFields(raw){
  if(!raw || typeof raw!=='object'||Array.isArray(raw))throw wrong('Expected analysis configuration object.');
  if(!Array.isArray(raw.rawFiles)||raw.rawFiles.length<1||raw.rawFiles.length>16||raw.rawFiles.some(p=>typeof p!=='string'||p.length>2048)) throw wrong('Supply 1–16 worker-readable raw input paths.');
  if(typeof raw.reference!=='string'||raw.reference.length>2048)throw wrong('A worker-readable FASTA or library is required.');
  // ponytail: this worker is localhost-only; bound free-form flags and reuse
  // buildArgs' GUI-managed-option checks. Native OpenDIA still owns flag semantics.
  if(typeof raw.extraArgs!=='string'||raw.extraArgs.length>4096||raw.extraArgs.includes('\0'))
    throw wrong('Advanced CLI arguments must be text of at most 4096 characters without NUL bytes.');
  if(raw.threads!==null && raw.threads!==undefined && (!Number.isInteger(raw.threads)||raw.threads<0||raw.threads>32))throw wrong('Worker threads must be between 0 and 32 or blank.');
  return raw;
}

export async function createLocalWorker({engine,dataRoot,outputRoot,distRoot=join(sourceRoot,'dist'),port=8765,sessionToken=randomBytes(24).toString('hex')}={}){
  if(!Number.isInteger(port)||port<0||port>65535)throw wrong('Invalid port.');
  if(!engine||!dataRoot||!outputRoot)throw wrong('Required: --engine, --data-root and --output-root.');
  const exe=realpathSync(resolve(engine)), data=realpathSync(resolve(dataRoot));
  if(!statSync(exe).isFile()||!statSync(data).isDirectory())throw wrong('Invalid engine or data directory.');
  mkdirSync(resolve(outputRoot),{recursive:true,mode:0o700});
  const outputs=realpathSync(resolve(outputRoot));
  if(data===outputs || inside(data,outputs) || inside(outputs,data))throw wrong('Output directory must be separate from the input data directory.');
  const dist=realpathSync(resolve(distRoot));
  const uploadRoot=join(outputs,'.browser-uploads',randomUUID());
  mkdirSync(uploadRoot,{recursive:true,mode:0o700});
  const uploadedFiles=new Set(),folders=new Map();
  let totalUploadBytes=0;
  const registry=JSON.parse(readFileSync(join(sourceRoot,'resources/formats.json'),'utf8')).formats;
  let current=null;
  let base='';
  const authBytes=Buffer.from(sessionToken);
  function authorized(req){
    const given=req.headers['x-opendia-session'];
    if(typeof given!=='string')return false;
    const buf=Buffer.from(given);
    return buf.length===authBytes.length && timingSafeEqual(buf,authBytes);
  }
  function safeName(name){
    if(typeof name!=='string'||name.length<1||name.length>200||name==='.'||name==='..'||/[\\/\0-\x1f]/.test(name))throw wrong('Invalid uploaded file or folder name.');
    return name;
  }
  function uploadFormat(name,kind){
    const f=registry.find(item=>item.kind===kind&&name.toLowerCase().endsWith(item.suffix)
      && (item.handling==='direct'||(kind==='raw'&&item.handling==='unzip_d')));
    if(!f || (kind==='raw'&&f.suffix==='.d'))throw wrong('Upload a supported raw file, including .d.zip, or use Add .d folder for Bruker directories.');
    return f;
  }
  async function stageBrukerZip(archive,destination){
    // ponytail: Python stdlib zipfile supports ZIP64 safely without adding a JS ZIP stack.
    // This is a localhost worker: Python 3 is required only when uploading .d.zip files.
    const python=process.env.OPENDIA_PYTHON||(process.platform==='win32'?'py':'python3');
    const args=[...(process.platform==='win32'&&!process.env.OPENDIA_PYTHON?['-3']:[]),
      join(sourceRoot,'scripts/stage-bruker-zip.py'),archive,destination];
    try{await execFileAsync(python,args,{timeout:30*60*1000,maxBuffer:64*1024});}
    catch(error){
      const message=String(error.stderr||error.message||'ZIP extraction failed').trim().slice(0,300);
      throw wrong(`Could not prepare Bruker .d.zip: ${message}`);
    }
  }
  async function receiveFile(req,path){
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
      if(!bytes)throw wrong('Empty upload is not accepted.');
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
    folders.set(id,{path:dir,name,files:0,expectedFiles,complete:false});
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
    await receiveFile(req,location);
    folder.files++;
    return {uploaded:true};
  }
  function finishFolder(id){
    const folder=folders.get(id);
    if(!folder||folder.complete||!folder.files||folder.files!==folder.expectedFiles)throw wrong('Directory upload is incomplete.');
    folder.complete=true;
    return {path:folder.path,name:folder.name,files:folder.files};
  }
  function checkPath(file,kind){
    if(!isAbsolute(file))throw wrong(`${kind} must use an absolute worker-machine path.`);
    let canonical;
    try{canonical=realpathSync(file);}catch{throw wrong(`Cannot read ${kind} input on this worker: ${file}`);}
    const staged=uploadedFiles.has(canonical) || [...folders.values()].some(folder=>folder.complete && canonical===folder.path);
    if(!inside(data,canonical) && !staged)throw wrong(`${kind} must be inside configured data root or a completed browser upload.`);
    const name=file.toLowerCase();
    const format=registry.find(f=>f.kind===kind && name.endsWith(f.suffix) && f.handling==='direct');
    if(!format)throw wrong(`Unsupported or staging-required ${kind} format in local web mode: ${file}`);
    const info=statSync(canonical);
    if(format.suffix==='.d'?!info.isDirectory():!info.isFile())throw wrong(`Invalid ${kind} file/directory: ${file}`);
    return canonical;
  }
  async function readJson(req){
    if(!(req.headers['content-type']||'').startsWith('application/json'))throw wrong('Expected JSON.');
    let total=0;const pieces=[];
    for await(const chunk of req){total+=chunk.length;if(total>LIMIT)throw wrong('Request exceeds 64 KiB.',413);pieces.push(chunk);}
    try{return JSON.parse(Buffer.concat(pieces).toString('utf8'));}catch{throw wrong('Invalid JSON.');}
  }
  function jobSnapshot(){if(!current)return null;const {id,status,outputDir,logs,exitCode,resultFile}=current;return {id,status,outputDir,logs:logs.slice(-800),exitCode,resultAvailable:!!resultFile};}
  function append(job,prefix,chunk){
    // ponytail: bounded in-memory log; full output remains at outputDir/opendia.log.
    const text=String(chunk).slice(0,32768);
    job.logStream.write(`[${prefix}] ${text}`);
    const lines=text.split(/\r?\n/);
    for(const line of lines){if(line)job.logs.push(`[${prefix}] ${line.slice(0,2000)}`);}
    if(job.logs.length>1200)job.logs.splice(0,job.logs.length-1000);
  }
  function findResult(dir){
    const matches=readdirSync(dir).filter(name=>name.toLowerCase().endsWith('.results.tsv'));
    if(matches.length!==1)return null; // never select an arbitrary result file
    const file=join(dir,matches[0]);
    const info=lstatSync(file);
    return info.isFile()&&!info.isSymbolicLink()&&info.size<=MAX_RESULT?file:null;
  }
  async function launch(config){
    if(current && ['preparing','running'].includes(current.status))throw wrong('Another OpenDIA job is already running.',409);
    const raw=typedFields(config);
    const paths=raw.rawFiles.map(file=>checkPath(file,'raw'));
    const reference=checkPath(raw.reference,'reference');
    const id=randomUUID(),outputDir=join(outputs,id);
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
    const job={id,status:'preparing',outputDir,logs:[],exitCode:null,resultFile:null,child:null,logStream:createWriteStream(join(outputDir,'opendia.log'),{flags:'a',mode:0o600}),cancelled:false};
    current=job;
    const child=spawn(exe,args,{shell:false,cwd:outputDir,stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32',env:process.env});
    job.child=child;job.status='running';
    child.stdout.on('data',chunk=>append(job,'stdout',chunk));
    child.stderr.on('data',chunk=>append(job,'stderr',chunk));
    child.on('error',err=>{job.status='failed';append(job,'worker',err.message);});
    child.on('close',(code,signal)=>{
      job.exitCode=code;
      job.status=job.cancelled?'cancelled':code===0?'completed':'failed';
      append(job,'worker',`Process exited with code ${code}, signal ${signal??'none'}`);
      if(job.status==='completed')job.resultFile=findResult(outputDir);
      job.logStream.end();
    });
    return {id};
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
      if(req.headers.host!==`127.0.0.1:${base.split(':').at(-1)}`)throw wrong('Unexpected Host header.',403);
      const url=new URL(req.url||'/',base), pathname=url.pathname;
      if(req.method!=='GET'&&req.method!=='HEAD'&&req.method!=='POST')throw wrong('Method not allowed.',405);
      if(pathname.startsWith('/api/local/')){
        if(req.headers.origin && req.headers.origin!==base)throw wrong('Unexpected Origin header.',403);
        if(pathname==='/api/local/health'&&req.method==='GET')return json(res,200,{service:'OpenDIA localhost worker',connected:false});
        if(!authorized(req))throw wrong('Worker session token is missing or incorrect.',401);
        if(req.method==='GET'&&pathname==='/api/local/status')return json(res,200,{connected:true,mode:'localhost-only',engine:exe,dataRoot:data,outputRoot:outputs});
        if(req.method==='GET'&&pathname==='/api/local/job')return json(res,200,{job:jobSnapshot()});
        if(req.method==='POST'&&pathname==='/api/local/upload'){
          if(req.headers.origin!==base)throw wrong('Expected same-origin browser request.',403);
          if(req.headers['content-type']!=='application/octet-stream')throw wrong('Expected streamed binary upload.');
          return json(res,201,await receiveUpload(req,url));
        }
        if(req.method==='POST'){
          if(req.headers.origin!==base)throw wrong('Expected same-origin browser request.',403);
          if(pathname==='/api/local/directory/start')return json(res,201,startFolder(...((data)=>[data.name,data.expectedFiles])(await readJson(req))));
          if(pathname==='/api/local/directory/finish')return json(res,201,finishFolder((await readJson(req)).id));
          if(pathname==='/api/local/directory/file'){
            if(req.headers['content-type']!=='application/octet-stream')throw wrong('Expected streamed binary upload.');
            return json(res,201,await receiveFolderFile(req,url));
          }
          if(pathname==='/api/local/job')return json(res,202,await launch((await readJson(req)).config));
          if(pathname==='/api/local/job/cancel')return json(res,200,cancel());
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
      const relativeUrl=pathname==='/'?'index.html':decodeURIComponent(pathname).replace(/^\/+/, '');
      const file=resolve(dist,relativeUrl);
      if(!inside(dist,file) || !existsSync(file)||!statSync(file).isFile()||lstatSync(file).isSymbolicLink()||!inside(dist,realpathSync(file)))throw wrong('Not found.',404);
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"});
      if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res);
    }catch(err){json(res,err.status||500,{error:err.status?err.message:'Internal worker error.'});}
  });
  await new Promise((resolveStart,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolveStart);});
  base=`http://127.0.0.1:${server.address().port}`;
  return {server,url:base,token:sessionToken,close:()=>new Promise(resolveClose=>{
    if(current&&current.status==='running'){try{cancel();}catch{}}
    server.close(()=>{rmSync(uploadRoot,{recursive:true,force:true});resolveClose();});
  })};
}


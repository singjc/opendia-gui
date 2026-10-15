/** Stream gzip mzML into a private worker-owned on-disk cache, never into JS memory.
 * Callers MUST authorize/canonicalize the original input before invoking this helper.
 * Cached output is immutable per source path, size and nanosecond mtime.
 */
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, statSync} from 'node:fs';
import {rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createGunzip} from 'node:zlib';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const pending=new Map();
// Security safeguard against decompression bombs; not a limit on scientific scan counts.
const MAX_EXPANDED_BYTES=96*1024**3;
export async function prepareCompressedMzML(input,cacheDirectory){
  if(typeof input!=='string'||!input.toLowerCase().endsWith('.mzml.gz'))throw new Error('Expected an authorised .mzML.gz path.');
  const st=statSync(input,{bigint:true});
  if(!st.isFile())throw new Error('Compressed mzML input is not a regular file.');
  mkdirSync(cacheDirectory,{recursive:true,mode:0o700});
  if(lstatSync(cacheDirectory).isSymbolicLink())throw new Error('Unsafe compressed-mzML cache directory.');
  const key=createHash('sha256').update(`${input}\0${st.size}\0${st.mtimeNs}`).digest('hex');
  const target=join(cacheDirectory,`${key}.mzML`);
  if(existsSync(target)){
    const state=lstatSync(target);
    if(!state.isSymbolicLink()&&state.isFile()&&state.size>0)return target;
    throw new Error('Unsafe or empty cached mzML file.');
  }
  if(pending.has(key))return pending.get(key);
  const task=(async()=>{
    const tmp=join(cacheDirectory,`.${key}.${randomUUID()}.part`);
    let bytes=0;
    try{
      await pipeline(createReadStream(input),createGunzip(),new Transform({transform(chunk,encoding,done){
        bytes+=chunk.length;
        done(bytes>MAX_EXPANDED_BYTES?new Error('Expanded mzML exceeds the 96 GiB local staging safety allowance.'):null,chunk);
      }}),createWriteStream(tmp,{flags:'wx',mode:0o600}));
      if(!bytes)throw new Error('Compressed mzML is empty.');
      const after=statSync(input,{bigint:true});
      if(after.size!==st.size||after.mtimeNs!==st.mtimeNs)throw new Error('Compressed mzML changed while being staged; retry selection.');
      await rename(tmp,target);
      return target;
    }catch(error){await rm(tmp,{force:true});throw error;}
  })();
  pending.set(key,task);
  try{return await task;}finally{pending.delete(key);}
}

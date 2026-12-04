import {useEffect,useState} from 'react';
import {browserEntries,type WorkerListing} from './webControl.ts';

type Mode='raw'|'reference'|'output'|'results';
export default function WorkerPathPicker({mode,onSelect,onClose}:{mode:Mode;onSelect:(path:string)=>void|Promise<void>;onClose:()=>void}){
  const [listing,setListing]=useState<WorkerListing|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [typed,setTyped]=useState('');
  const kind=mode==='raw'||mode==='reference'?'data':'output';
  const lastKey=`opendia.picker.${kind}`;
  async function open(path=''){
    setBusy(true);setError('');
    try{const next=await browserEntries(kind,path);setListing(next);setTyped(next.path);try{localStorage.setItem(lastKey,next.path);}catch{/* private mode */}}
    catch(e){setError(String(e).replace(/^Error:\s*/,''));if(!listing&&path)void open();}
    finally{setBusy(false);}
  }
  useEffect(()=>{let last='';try{last=localStorage.getItem(lastKey)??'';}catch{/* private mode */}void open(last);},[kind]);
  const accept=(name:string,isDirectory:boolean)=>{
    if(mode==='output'||mode==='results')return isDirectory;
    if(mode==='raw')return isDirectory?name.toLowerCase().endsWith('.d'):/\.(?:mzml(?:\.gz)?|mzxml|sqmass|raw|wiff|d\.zip)$/i.test(name);
    return !isDirectory&&/\.(fasta|fas|fa|pqp|parquet)$/i.test(name);
  };
  return <div className="help-backdrop" role="presentation" onClick={onClose}>
    <section className="help-dialog" role="dialog" aria-modal="true" aria-label="Browse local worker files" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')onClose();}}>
      <div className="help-header"><div><h2>{mode==='output'?'Choose a results folder':mode==='results'?'Open a results folder':mode==='raw'?'Add DIA runs':'Choose a protein database or library'}</h2>
      <p>Pick from anywhere on this computer. Files are used where they are; nothing is copied.</p></div>
      <button type="button" className="button secondary" onClick={onClose}>Close</button></div>
      <form className="inline-actions" onSubmit={e=>{e.preventDefault();if(typed.trim())void open(typed.trim());}}>
        <input aria-label="Folder path" style={{flex:1,minWidth:0}} value={typed} placeholder="Type or paste a folder path" onChange={e=>setTyped(e.target.value)}/>
        <button className="button secondary" type="submit" disabled={busy||!typed.trim()}>Go</button>
      </form>
      <div className="inline-actions"><button className="button secondary" type="button" disabled={!listing?.parent||busy} onClick={()=>{if(listing?.parent)void open(listing.parent);}}>Up one folder</button>
        <button className="button secondary" type="button" disabled={!listing||listing.path===listing.root||busy} onClick={()=>void open(listing?.root??'')}>Start folder</button>
        {(mode==='output'||mode==='results')&&<button className="button primary" type="button" disabled={!listing||busy} onClick={()=>{if(listing)void Promise.resolve(onSelect(listing.path)).then(onClose).catch(e=>setError(String(e)));}}>Use this folder</button>}</div>
      {error&&<p className="inline-error" role="alert">{error}</p>}
      <div className="help-results" style={{maxHeight:'45vh',overflowY:'auto'}}>
      {listing?.entries.map(entry=><div className="help-option" key={entry.path} style={{display:'flex',gap:8,alignItems:'center',marginBottom:8}}>
        <button className="button secondary" type="button" disabled={busy} onClick={()=>entry.kind==='directory'?void open(entry.path):void Promise.resolve(onSelect(entry.path)).then(onClose).catch(e=>setError(String(e)))}>{entry.kind==='directory'?'Open':'File'} · {entry.name}</button>
        {accept(entry.name,entry.kind==='directory')&&<button className="button primary" type="button" onClick={()=>void Promise.resolve(onSelect(entry.path)).then(onClose).catch(e=>setError(String(e)))}>Select</button>}
      </div>)}
      </div>
    </section>
  </div>;
}

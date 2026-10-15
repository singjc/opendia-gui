import {useEffect,useState} from 'react';
import {browserEntries,type WorkerListing} from './webControl.ts';

type Mode='raw'|'reference'|'output'|'results';
export default function WorkerPathPicker({mode,onSelect,onClose}:{mode:Mode;onSelect:(path:string)=>void|Promise<void>;onClose:()=>void}){
  const [listing,setListing]=useState<WorkerListing|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const kind=mode==='raw'||mode==='reference'?'data':'output';
  async function open(path=''){
    setBusy(true);setError('');
    try{setListing(await browserEntries(kind,path));}catch(e){setError(String(e));}
    finally{setBusy(false);}
  }
  useEffect(()=>{void open();},[kind]);
  const accept=(name:string,isDirectory:boolean)=>{
    if(mode==='output'||mode==='results')return isDirectory;
    if(mode==='raw')return isDirectory?name.toLowerCase().endsWith('.d'):/\.(?:mzml(?:\.gz)?|mzxml|sqmass|raw)$/i.test(name);
    return !isDirectory&&/\.(fasta|fa|pqp|oswpq|tsv|traml)$/i.test(name);
  };
  return <div className="help-backdrop" role="presentation" onClick={onClose}>
    <section className="help-dialog" role="dialog" aria-modal="true" aria-label="Browse local worker files" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')onClose();}}>
      <div className="help-header"><div><h2>{mode==='output'?'Choose output directory':mode==='results'?'Open existing results folder':'Choose existing local data (no copy)'}</h2>
      <p>Browse folders available to the local engine. Files are used in place; nothing is uploaded.</p></div>
      <button type="button" className="button secondary" onClick={onClose}>Close</button></div>
      <p className="muted small">{listing?.path??'Loading…'}</p>
      <div className="inline-actions"><button className="button secondary" type="button" disabled={!listing||listing.path===listing.root||busy} onClick={()=>{if(listing?.parent)void open(listing.parent);}}>Parent folder</button>
        {mode==='output'&&<button className="button primary" type="button" disabled={!listing||busy} onClick={()=>{if(listing)void Promise.resolve(onSelect(listing.path)).then(onClose).catch(e=>setError(String(e)));}}>Use this directory</button>}</div>
      {error&&<p className="inline-error" role="alert">{error}</p>}
      <div className="help-results" style={{maxHeight:'45vh',overflowY:'auto'}}>
      {listing?.entries.map(entry=><div className="help-option" key={entry.path} style={{display:'flex',gap:8,alignItems:'center',marginBottom:8}}>
        <button className="button secondary" type="button" disabled={busy} onClick={()=>entry.kind==='directory'?void open(entry.path):void Promise.resolve(onSelect(entry.path)).then(onClose).catch(e=>setError(String(e)))}>{entry.kind==='directory'?'Open folder':'File'} · {entry.name}</button>
        {accept(entry.name,entry.kind==='directory')&&<button className="button primary" type="button" onClick={()=>void Promise.resolve(onSelect(entry.path)).then(onClose).catch(e=>setError(String(e)))}>Select</button>}
      </div>)}
      </div>
    </section>
  </div>;
}

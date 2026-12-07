/** Download a protein database (FASTA) from UniProt. The Rust backend does the work: Tauri
 * commands on the desktop, the localhost worker's Rust helper in the web version. */
import {invoke, isTauri} from '@tauri-apps/api/core';
import {workerFetch} from './workerLink.ts';
import {listen} from '@tauri-apps/api/event';

export type Organism = {taxonId:number; name:string; scientific?:string; reviewed?:number; rank?:string};
export type FastaOptions = {organisms:{taxonId:number; name:string}[]; reviewedOnly:boolean; isoforms:boolean; contaminants:boolean; irt:boolean};
export type Taxon = {taxonId:number; scientificName:string; commonName:string|null; rank:string; reviewed:number; unreviewed:number};
export type FastaCounts = {organisms:{taxonId:number; proteins:number}[]; contaminants:number; release:string};
export type FastaProgress = {phase:string; label:string; done:number; total:number};
export type FastaResult = {path:string; proteins:number; contaminants:number; contaminantsSkipped:number; irt:boolean; release:string; bytes:number};
export type WorkerFastaDownload = {state:'idle'|'working'|'done'|'failed'|'cancelled'; progress?:FastaProgress; result?:FastaResult; message?:string};

/** Organisms people analyse most, with the UniProt taxon of their reference strain. */
export const COMMON_ORGANISMS: Organism[] = [
  {taxonId:9606, name:'Human', scientific:'Homo sapiens'},
  {taxonId:10090, name:'Mouse', scientific:'Mus musculus'},
  {taxonId:10116, name:'Rat', scientific:'Rattus norvegicus'},
  {taxonId:559292, name:'Yeast', scientific:'Saccharomyces cerevisiae (strain S288c)'},
  {taxonId:83333, name:'E. coli K-12', scientific:'Escherichia coli (strain K12)'},
  {taxonId:7227, name:'Fruit fly', scientific:'Drosophila melanogaster'},
  {taxonId:6239, name:'C. elegans', scientific:'Caenorhabditis elegans'},
  {taxonId:7955, name:'Zebrafish', scientific:'Danio rerio'},
  {taxonId:3702, name:'Arabidopsis', scientific:'Arabidopsis thaliana'},
  {taxonId:284812, name:'Fission yeast', scientific:'Schizosaccharomyces pombe (strain 972)'},
  {taxonId:9913, name:'Cow', scientific:'Bos taurus'},
  {taxonId:9823, name:'Pig', scientific:'Sus scrofa'},
  {taxonId:9031, name:'Chicken', scientific:'Gallus gallus'},
  {taxonId:9544, name:'Rhesus macaque', scientific:'Macaca mulatta'},
  {taxonId:39947, name:'Rice', scientific:'Oryza sativa subsp. japonica'},
  {taxonId:224308, name:'B. subtilis 168', scientific:'Bacillus subtilis (strain 168)'},
  {taxonId:83332, name:'M. tuberculosis H37Rv', scientific:'Mycobacterium tuberculosis (strain H37Rv)'},
  {taxonId:2697049, name:'SARS-CoV-2', scientific:'Severe acute respiratory syndrome coronavirus 2'},
];

export const DEFAULT_FASTA_OPTIONS = {reviewedOnly:true, isoforms:false, contaminants:true, irt:true};
export const CONTAMINANT_COUNT = 379;
const MAX_ORGANISMS = 20;

/** Common organisms matching what the user typed (name, scientific name or taxonomy ID). */
export function matchCommon(query:string, list:Organism[] = COMMON_ORGANISMS):Organism[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter(o => o.name.toLowerCase().includes(q) || (o.scientific ?? '').toLowerCase().includes(q) || String(o.taxonId) === q);
}

/** A typed taxonomy ID, or null. */
export function typedTaxonId(query:string):number|null {
  const q = query.trim();
  if (!/^\d{1,9}$/.test(q)) return null;
  const id = Number(q);
  return id > 0 ? id : null;
}

/** A UniProt search result as a choice. Scientific names: common names are often ambiguous. */
export function organismFromTaxon(taxon:Taxon):Organism {
  const known = COMMON_ORGANISMS.find(o => o.taxonId === taxon.taxonId);
  return {taxonId:taxon.taxonId, name:known?.name ?? taxon.scientificName,
    scientific:known?.scientific ?? (taxon.commonName ? `${taxon.commonName}` : undefined), reviewed:taxon.reviewed, rank:taxon.rank};
}

const SPECIES_RANKS = new Set(['species', 'subspecies', 'strain', 'varietas', 'isolate', 'serotype', 'forma', 'no rank', '']);

/** Second line of a UniProt search result, e.g. "Baker's yeast · ID 4932 · 7,919 reviewed". */
export function taxonDetail(organism:Organism):string {
  const group = organism.rank && !SPECIES_RANKS.has(organism.rank.toLowerCase()) ? `whole ${organism.rank.toLowerCase()}` : '';
  const reviewed = organism.reviewed ? `${formatCount(organism.reviewed)} reviewed` : 'no reviewed proteins';
  return [group, organism.scientific, `ID ${organism.taxonId}`, reviewed].filter(Boolean).join(' · ');
}

export function toggleOrganism(selected:Organism[], organism:Organism):Organism[] {
  if (selected.some(o => o.taxonId === organism.taxonId)) return selected.filter(o => o.taxonId !== organism.taxonId);
  if (selected.length >= MAX_ORGANISMS) return selected;
  return [...selected, organism];
}

export function fastaRequest(selected:Organism[], options:typeof DEFAULT_FASTA_OPTIONS):FastaOptions {
  return {organisms:selected.map(o => ({taxonId:o.taxonId, name:o.name})), ...options};
}

export const formatCount = (n:number) => n.toLocaleString('en-US');

/** "About 20,810 proteins, 14 MB" for the selected organisms and options. */
export function fastaEstimate(counts:FastaCounts|null, options:{contaminants:boolean; irt:boolean}):string {
  if (!counts) return '';
  const proteins = counts.organisms.reduce((sum, o) => sum + o.proteins, 0);
  const total = proteins + (options.contaminants ? counts.contaminants : 0) + (options.irt ? 1 : 0);
  // UniProt FASTA averages roughly 650 bytes per protein entry.
  const megabytes = Math.max(1, Math.round(total * 650 / 1e6));
  return `About ${formatCount(total)} proteins, ${megabytes} MB`;
}

export function progressPercent(progress:FastaProgress|undefined|null):number|null {
  if (!progress || !progress.total) return null;
  return Math.min(100, Math.round(progress.done / progress.total * 100));
}

export function progressText(progress:FastaProgress|undefined|null):string {
  if (!progress) return 'Starting…';
  if (!progress.total) return `${progress.label}…`;
  return `${progress.label}: ${formatCount(Math.min(progress.done, progress.total))} of ${formatCount(progress.total)} proteins`;
}

export function resultText(result:FastaResult):string {
  const parts = [`${formatCount(result.proteins)} proteins`];
  if (result.contaminants) parts.push(`${formatCount(result.contaminants)} contaminants`);
  if (result.irt) parts.push('the iRT peptides');
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  const release = result.release ? ` release ${result.release}` : '';
  return `Downloaded from UniProt${release}: ${list}.`;
}

export function fileName(path:string):string {
  return path.split(/[\\/]/).pop() || path;
}

// Backend calls. Desktop: Tauri commands. Web: the localhost worker.
async function worker<T>(path:string, body?:object):Promise<T> {
  const response = await workerFetch(path, {method:body ? 'POST' : 'GET',
    headers:body ? {'Content-Type':'application/json'} : {}, body:body ? JSON.stringify(body) : undefined});
  const value = await response.json() as T & {error?:string};
  if (!response.ok) throw new Error(value.error || `Worker HTTP ${response.status}`);
  return value;
}

export async function searchTaxonomy(query:string):Promise<Taxon[]> {
  if (isTauri()) return invoke<Taxon[]>('uniprot_taxonomy_search', {query});
  return (await worker<{taxa:Taxon[]}>(`/api/local/fasta/taxonomy?q=${encodeURIComponent(query)}`)).taxa;
}

export async function countProteins(options:FastaOptions):Promise<FastaCounts> {
  if (isTauri()) return invoke<FastaCounts>('uniprot_fasta_counts', {options});
  return worker<FastaCounts>('/api/local/fasta/counts', {options});
}

export async function defaultFolder():Promise<string> {
  if (isTauri()) return invoke<string>('uniprot_default_folder');
  return (await worker<{defaultFolder:string}>('/api/local/fasta/download')).defaultFolder;
}

export async function cancelDownload():Promise<void> {
  if (isTauri()) return invoke('uniprot_fasta_cancel');
  await worker('/api/local/fasta/cancel', {});
}

/** Runs the download and reports progress until it finishes. */
export async function downloadFasta(options:FastaOptions, folder:string, onProgress:(p:FastaProgress)=>void):Promise<FastaResult> {
  if (isTauri()) {
    const unlisten = await listen<FastaProgress>('fasta-download-progress', event => onProgress(event.payload));
    try { return await invoke<FastaResult>('uniprot_fasta_download', {options, folder}); }
    finally { unlisten(); }
  }
  await worker('/api/local/fasta/download', {options, folder});
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, 400));
    const {download} = await worker<{download:WorkerFastaDownload}>('/api/local/fasta/download');
    if (download.progress) onProgress(download.progress);
    if (download.state === 'done' && download.result) return download.result;
    if (download.state === 'failed' || download.state === 'cancelled') throw new Error(download.message || 'Download cancelled.');
  }
}

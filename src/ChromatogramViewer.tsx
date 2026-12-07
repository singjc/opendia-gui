import {isTauri} from '@tauri-apps/api/core';
import RawPeptideView from './RawPeptideView';
import type {RawInspectionRequest} from './RawDataExplorer.tsx';
import type {ResultData} from './results';

/** Raw data tab: run overview and peptide signal, read from the raw files. */
export default function ChromatogramViewer({workerConnected=false,rawFiles=[],reference='',resultsReady=false,results=null,inspectionRequest=null,onConfigureInputs}:{workerConnected?:boolean;rawFiles?:string[];reference?:string;resultsReady?:boolean;results?:ResultData|null;inspectionRequest?:RawInspectionRequest|null;onConfigureInputs?:()=>void}){
 return <main className="content results-content"><div className="page-head"><div><p className="eyebrow">RAW DATA WORKSPACE</p><h1>Raw Data Explorer</h1><p>Look at the measured spectra and signal of your runs, before or after an analysis.</p></div></div>
 {isTauri()||workerConnected
   ?<RawPeptideView rawFiles={rawFiles} reference={reference} resultsReady={isTauri()?!!results:resultsReady} results={isTauri()?results:null} inspectionRequest={inspectionRequest} onConfigureInputs={onConfigureInputs}/>
   :<p className="web-preview-banner" role="status">Reading raw data needs OpenDIA running on this computer.</p>}
 </main>;
}

import {useId, useMemo, useState} from 'react';
import type {ReactNode} from 'react';
import {ChevronLeft, ChevronRight, Gauge, Search, TriangleAlert} from 'lucide-react';
import {anchorRows, densities, distinctRunLabels, IM_RANGE, interpolate, mobilityPoints, ms2Model, niceTicks, rtUnit, signed, thin, type PairHistogram, type RunCalibration} from './calibration.ts';
import {tooltipAtPoint} from './scoring.ts';

type Pt = [number, number];
type Series =
  | {kind:'line'; points:Pt[]; color:string; dash?:string; width?:number}
  | {kind:'band'; lower:Pt[]; upper:Pt[]; color:string; opacity?:number}
  | {kind:'dots'; points:Pt[]; color:string; size?:number; opacity?:number}
  | {kind:'bars'; bars:{x0:number; x1:number; y:number}[]; color:string; opacity?:number};
type Marker = {axis:'x'|'y'; value:number; color:string; dash?:string; width?:number};
type LegendItem = {label:string; color:string; dash?:boolean; band?:boolean; dot?:boolean};

const fmt = (n:number) => n.toLocaleString();
const W=520, H=254, LEFT=56, RIGHT=508, TOP=12, BOTTOM=216;

function shortRun(run:string, max=34) {
  return run.length>max?`${run.slice(0,Math.ceil(max/2)-1)}…${run.slice(-Math.floor(max/2))}`:run;
}

/** Small SVG plot for model curves with a hover read-out. */
function ModelPlot({label,xDomain,yDomain,xLabel,yLabel,series,markers=[],readout,xDigits=0,yDigits=0,showYTicks=true}:{
  label:string; xDomain:Pt; yDomain:Pt; xLabel:string; yLabel:string; series:Series[]; markers?:Marker[];
  readout:(x:number)=>{y:number; lines:string[]}; xDigits?:number; yDigits?:number; showYTicks?:boolean;
}) {
  const [hoverX,setHoverX] = useState<number|null>(null);
  const clip=`cal-clip-${useId().replace(/\W/g,'')}`;
  const [x0,x1]=xDomain,[y0,y1]=yDomain;
  const sx=(x:number)=>LEFT+(RIGHT-LEFT)*(x-x0)/((x1-x0)||1);
  const sy=(y:number)=>BOTTOM-(BOTTOM-TOP)*(y-y0)/((y1-y0)||1);
  const path=(pts:Pt[])=>pts.map((p,i)=>`${i?'L':'M'}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join('');
  const hover=hoverX===null?null:readout(hoverX);
  const tipH=16+18*(hover?.lines.length??0);
  const tip=hover&&hoverX!==null?tooltipAtPoint(sx(hoverX),sy(hover.y),214,tipH,LEFT,RIGHT,TOP,BOTTOM):null;
  return <svg viewBox={`0 0 ${W} ${H}`} className="cal-svg" role="img" aria-label={label}>
    {niceTicks(y0,y1,5).map(t=><g key={`y${t}`}><line x1={LEFT} x2={RIGHT} y1={sy(t)} y2={sy(t)} className="score-grid"/>{showYTicks&&<text className="score-axis" x={LEFT-8} y={sy(t)+3.5} textAnchor="end">{t.toFixed(yDigits)}</text>}</g>)}
    {niceTicks(x0,x1,6).map(t=><text key={`x${t}`} className="score-axis" x={sx(t)} y={BOTTOM+17} textAnchor="middle">{t.toFixed(xDigits)}</text>)}
    <line x1={LEFT} x2={RIGHT} y1={BOTTOM} y2={BOTTOM} stroke="#c7d3df"/>
    <clipPath id={clip}><rect x={LEFT} y={TOP} width={RIGHT-LEFT} height={BOTTOM-TOP}/></clipPath>
    <g clipPath={`url(#${clip})`}>
      {series.map((s,i)=>s.kind==='band'
        ?<path key={i} d={`${path(s.lower)}${s.upper.slice().reverse().map(p=>`L${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join('')}Z`} fill={s.color} opacity={s.opacity??0.25}/>
        :s.kind==='dots'
        // One path of zero-length round-capped segments: thousands of dots, one DOM node.
        ?<path key={i} d={s.points.map(p=>`M${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}h0`).join('')} stroke={s.color} strokeWidth={s.size??3} strokeLinecap="round" opacity={s.opacity??0.5} fill="none"/>
        :s.kind==='bars'
        ?<path key={i} d={s.bars.filter(b=>b.y>0).map(b=>`M${sx(b.x0).toFixed(1)} ${sy(0).toFixed(1)}H${(sx(b.x1)-0.6).toFixed(1)}V${sy(b.y).toFixed(1)}H${sx(b.x0).toFixed(1)}Z`).join('')} fill={s.color} opacity={s.opacity??0.55}/>
        :<path key={i} d={path(s.points)} fill="none" stroke={s.color} strokeWidth={s.width??2.2} strokeDasharray={s.dash} strokeLinejoin="round"/>)}
      {markers.map((m,i)=>m.axis==='x'
        ?<line key={i} x1={sx(m.value)} x2={sx(m.value)} y1={TOP} y2={BOTTOM} stroke={m.color} strokeDasharray={m.dash} strokeWidth={m.width??1.8}/>
        :<line key={i} x1={LEFT} x2={RIGHT} y1={sy(m.value)} y2={sy(m.value)} stroke={m.color} strokeDasharray={m.dash} strokeWidth={m.width??1.5}/>)}
    </g>
    <text className="score-axis" x={(LEFT+RIGHT)/2} y={H-6} textAnchor="middle">{xLabel}</text>
    <text className="score-axis" transform={`translate(13 ${(TOP+BOTTOM)/2}) rotate(-90)`} textAnchor="middle">{yLabel}</text>
    <rect x={LEFT} y={TOP} width={RIGHT-LEFT} height={BOTTOM-TOP} fill="transparent" onMouseLeave={()=>setHoverX(null)} onMouseMove={e=>{
      const box=e.currentTarget.getBoundingClientRect();
      setHoverX(x0+(x1-x0)*Math.max(0,Math.min(1,(e.clientX-box.left)/box.width)));
    }}/>
    {hover&&tip&&hoverX!==null&&<g pointerEvents="none">
      <line x1={sx(hoverX)} x2={sx(hoverX)} y1={TOP} y2={BOTTOM} stroke="#2a4665" strokeDasharray="4 4"/>
      <circle cx={sx(hoverX)} cy={Math.max(TOP,Math.min(BOTTOM,sy(hover.y)))} r="4.5" fill="#277fb7" stroke="white" strokeWidth="2"/>
      <rect x={tip.x} y={tip.y} width="214" height={tipH} rx="6" fill="#13263d"/>
      {hover.lines.map((line,i)=><text key={i} x={tip.x+11} y={tip.y+22+18*i} fill="white" fontSize="12.5">{line}</text>)}
    </g>}
  </svg>;
}

function Legend({items}:{items:LegendItem[]}) {
  return <div className="cal-legend">{items.map(item=><span key={item.label}>
    <i className={item.band?'band':item.dot?'dot':item.dash?'dash':'line'} style={item.band||item.dot?{background:item.color}:{borderColor:item.color}}/>{item.label}
  </span>)}</div>;
}

function PlotCard({title,subtitle,legend,foot,children}:{title:string; subtitle:string; legend?:LegendItem[]; foot?:string; children:ReactNode}) {
  return <section className="work-card results-plot cal-card">
    <div className="cal-card-head"><h3>{title}</h3><p>{subtitle}</p></div>
    {legend&&<Legend items={legend}/>}
    {children}
    {foot&&<p className="cal-foot">{foot}</p>}
  </section>;
}

function RtPlot({run}:{run:RunCalibration}) {
  const rt=run.rt;
  if(!rt)return <PlotCard title="Retention time" subtitle="No retention time model in this report."><p className="cal-missing">Not available</p></PlotCard>;
  const {divisor,label}=rtUnit(rt);
  const tol=rt.toleranceS??0;
  const a=run.evidence?.anchor;
  const final:Pt[]=rt.library.map((x,i)=>[x,rt.run[i]/divisor]);
  const series:Series[]=[];
  if(tol)series.push({kind:'band',lower:rt.library.map((x,i)=>[x,(rt.run[i]-tol)/divisor]),upper:rt.library.map((x,i)=>[x,(rt.run[i]+tol)/divisor]),color:'#277fb7',opacity:0.14});
  const legend:LegendItem[]=[];
  let rejectedDots:Series|null=null;
  if(a&&a.libraryRt.length){
    const pick=thin(a.libraryRt.length,6000);
    const used=pick.filter(i=>a.used[i]),rejected=pick.filter(i=>!a.used[i]);
    series.push({kind:'dots',points:used.map(i=>[a.libraryRt[i],a.runRt[i]/divisor]),color:'#5b8fc0',size:2.6,opacity:0.45});
    // Rejected anchors go on top of the map line (below), so they stay visible.
    if(rejected.length)rejectedDots={kind:'dots',points:rejected.map(i=>[a.libraryRt[i],a.runRt[i]/divisor]),color:'#e07b24',size:4,opacity:0.9};
    legend.push({label:'Anchor peptides',color:'#5b8fc0',dot:true});
    if(rejected.length)legend.push({label:'Rejected as outliers',color:'#e07b24',dot:true});
  }
  if(rt.stage1)series.push({kind:'line',points:rt.stage1.library.map((x,i)=>[x,rt.stage1!.run[i]/divisor]),color:'#475569',dash:'5 4',width:1.6});
  series.push({kind:'line',points:final,color:'#1d4f80',width:2.4});
  if(rejectedDots)series.push(rejectedDots);
  legend.unshift({label:'Final map',color:'#1d4f80'});
  if(rt.stage1)legend.push({label:'First estimate',color:'#475569',dash:true});
  if(tol)legend.push({label:`Search window ±${tol.toFixed(1)} s`,color:'#277fb733',band:true});
  const xs=rt.library.concat(rt.stage1?.library??[],a?.libraryRt??[]);
  const ys=rt.run.concat(rt.stage1?.run??[],a?.runRt??[]);
  const foot=[rt.anchors!==null?`${fmt(rt.anchors)} anchor peptides`:'',rt.sigmaS!==null?`typical error ${rt.sigmaS.toFixed(1)} s`:'',rt.p95S!==null?`95% within ${rt.p95S.toFixed(1)} s`:''].filter(Boolean).join(' · ');
  return <PlotCard title="Retention time" subtitle={a?'The anchor peptides OpenDIA found in this run, and the map it fitted through them.':'Where each peptide is expected to elute in this run, based on its library retention time.'} legend={legend} foot={foot}>
    <ModelPlot label={`Retention time calibration for ${run.run}`} xDomain={[Math.min(...xs),Math.max(...xs)]} yDomain={[(Math.min(...ys)-tol)/divisor,(Math.max(...ys)+tol)/divisor]}
      xLabel="Library retention time" yLabel={`Run retention time (${label})`} yDigits={divisor===1?0:1} series={series}
      readout={x=>{const y=interpolate(rt.library,rt.run,x);return {y:y/divisor,lines:[`Library RT ${x.toFixed(1)}`,`Expected at ${(y/divisor).toFixed(divisor===1?1:2)} ${label}`,...(tol?[`Window ${((y-tol)/divisor).toFixed(divisor===1?0:1)} to ${((y+tol)/divisor).toFixed(divisor===1?0:1)} ${label}`]:[])]};}}/>
  </PlotCard>;
}

/** Candidate peaks of all calibration peptides against a fitted model: targets pile up at 0, decoys show chance. */
function ErrorHistogram({run,title,subtitle,h,tol,unit,digits,xLabel,label,windowName}:{
  run:RunCalibration; title:string; subtitle:string; h:PairHistogram; tol:number|null; unit:string; digits:number; xLabel:string; label:string; windowName:string;
}) {
  const width=(h.upper-h.lower)/h.target.length;
  const bars=(counts:number[])=>counts.map((y,i)=>({x0:h.lower+i*width,x1:h.lower+(i+1)*width,y}));
  const top=Math.max(1,...h.target,...h.decoy)*1.1;
  const inside=(counts:number[])=>tol===null?0:counts.reduce((sum,c,i)=>{const mid=h.lower+(i+0.5)*width;return sum+(Math.abs(mid)<=tol?c:0);},0);
  const targets=h.target.reduce((x,y)=>x+y,0), decoys=h.decoy.reduce((x,y)=>x+y,0);
  const foot=[`${fmt(targets)} target and ${fmt(decoys)} decoy peaks`,tol!==null?`${fmt(inside(h.target))} targets and ${fmt(inside(h.decoy))} decoys inside the window`:''].filter(Boolean).join(' · ');
  const window=tol===null?'':`±${tol.toFixed(digits)}${unit?` ${unit}`:''}`;
  return <PlotCard title={title} subtitle={subtitle} foot={foot}
    legend={[{label:'Targets',color:'#277fb7',band:true},{label:'Decoys',color:'#e29a38',band:true},...(tol!==null?[{label:`${windowName} ${window}`,color:'#b42318',dash:true}]:[])]}>
    <ModelPlot label={`${label} for ${run.run}`} xDomain={[h.lower,h.upper]} yDomain={[0,top]} xDigits={digits>1?2:0}
      xLabel={xLabel} yLabel="Peptides"
      series={[{kind:'bars',bars:bars(h.target),color:'#277fb7',opacity:0.7},{kind:'bars',bars:bars(h.decoy),color:'#e29a38',opacity:0.65}]}
      markers={tol!==null?[{axis:'x',value:-tol,color:'#b42318',dash:'6 4'},{axis:'x',value:tol,color:'#b42318',dash:'6 4'}]:[]}
      readout={x=>{const i=Math.min(h.target.length-1,Math.max(0,Math.floor((x-h.lower)/width)));
        return {y:Math.max(h.target[i],h.decoy[i]),lines:[`${signed(h.lower+i*width,digits)} to ${signed(h.lower+(i+1)*width,digits)}${unit?` ${unit}`:''}`,`Targets ${fmt(h.target[i])} · decoys ${fmt(h.decoy[i])}`]};}}/>
  </PlotCard>;
}

function RtErrorPlot({run}:{run:RunCalibration}) {
  const h=run.evidence?.rtResidual;
  if(!h)return null;
  return <ErrorHistogram run={run} h={h} tol={run.rt?.toleranceS??null} unit="s" digits={1} title="Retention time error"
    subtitle="How far the best peak of each calibration peptide is from the map. Real peptides (targets) gather at 0; decoys show what chance looks like."
    xLabel="Distance from the map (s)" label="Retention time error of calibration peptides" windowName="Search window"/>;
}

function MobilityErrorPlot({run}:{run:RunCalibration}) {
  const h=run.evidence?.imResidual;
  if(!h)return null;
  return <ErrorHistogram run={run} h={h} tol={run.im?.tolerance??null} unit="" digits={3} title="Ion mobility error"
    subtitle="How far the measured 1/K0 of each calibration peptide's best peak is from the fitted shift. Targets gather at 0; decoys show chance."
    xLabel="Distance from the fitted 1/K0 (Vs/cm²)" label="Ion mobility error of calibration peptides" windowName="Accepted window"/>;
}

const MASS={
  ms2:{title:'Fragment mass accuracy',what:'fragment',peaks:'fragment peaks',measuredNote:'Mass errors of the anchor fragments, with the model fitted to them. Only peaks inside the red lines are used.',
    modelNote:'How far measured fragment masses fall from their expected mass. Only peaks inside the red lines are used.'},
  ms1:{title:'Precursor mass accuracy (MS1)',what:'precursor',peaks:'precursor isotope peaks',measuredNote:'MS1 mass errors of the anchor precursors, with the model fitted to them. Only MS1 peaks inside the red lines count as precursor evidence.',
    modelNote:'How far measured precursor masses in MS1 fall from their expected mass. Only MS1 peaks inside the red lines count as precursor evidence.'},
};

function MassPlot({run,level='ms2'}:{run:RunCalibration; level?:'ms1'|'ms2'}) {
  const m=level==='ms1'?run.ms1:run.ms2;
  const text=MASS[level];
  const hist=level==='ms1'?run.evidence?.ms1Ppm:run.evidence?.ms2Ppm;
  if(!m||!m.weights.length)return <PlotCard title={text.title} subtitle={`No ${text.what} mass model in this report.`}><p className="cal-missing">Not available</p></PlotCard>;
  const model=ms2Model(m);
  const measured=hist?densities(hist):null;
  const top=Math.max(...model.map(p=>p.signal+p.background),...(measured??[]).map(b=>b.density))*1.08;
  const tol=m.tolerancePpm;
  const markers:Marker[]=[{axis:'x',value:m.offsetPpm,color:'#13263d',width:1.6}];
  if(tol!==null)markers.push({axis:'x',value:m.offsetPpm-tol,color:'#b42318',dash:'6 4'},{axis:'x',value:m.offsetPpm+tol,color:'#b42318',dash:'6 4'});
  const foot=[`Offset ${signed(m.offsetPpm,2)} ppm`,tol!==null?`window ±${tol.toFixed(2)} ppm`:'',m.points!==null?`from ${fmt(m.points)} ${text.peaks}`:''].filter(Boolean).join(' · ');
  const series:Series[]=measured
    ?[{kind:'bars',bars:measured.map(b=>({x0:b.x0,x1:b.x1,y:b.density})),color:'#9db8d2',opacity:0.75},
      {kind:'line',points:model.map(p=>[p.x,p.background]),color:'#64748b',dash:'4 3',width:1.5},
      {kind:'line',points:model.map(p=>[p.x,p.background+p.signal]),color:'#1d4f80',width:2.2}]
    :[{kind:'band',lower:model.map(p=>[p.x,0]),upper:model.map(p=>[p.x,p.background]),color:'#94a3b8',opacity:0.4},
      {kind:'band',lower:model.map(p=>[p.x,p.background]),upper:model.map(p=>[p.x,p.background+p.signal]),color:'#277fb7',opacity:0.45},
      {kind:'line',points:model.map(p=>[p.x,p.background+p.signal]),color:'#1d6fa5',width:1.8}];
  const legend:LegendItem[]=measured
    ?[{label:'Measured',color:'#9db8d2',band:true},{label:'Fitted model',color:'#1d4f80'},{label:'Background part',color:'#64748b',dash:true},{label:'Accepted window',color:'#b42318',dash:true}]
    :[{label:'Real signal',color:'#277fb7aa',band:true},{label:'Background',color:'#94a3b866',band:true},{label:'Accepted window',color:'#b42318',dash:true}];
  return <PlotCard title={text.title} subtitle={measured?text.measuredNote:text.modelNote} foot={foot} legend={legend}>
    <ModelPlot label={`${text.title} model for ${run.run}`} xDomain={[-m.searchPpm,m.searchPpm]} yDomain={[0,top]} showYTicks={false}
      xLabel="Mass error (ppm)" yLabel={`Share of ${text.peaks}`} markers={markers} series={series}
      readout={x=>{const p=model.reduce((best,q)=>Math.abs(q.x-x)<Math.abs(best.x-x)?q:best,model[0]);const total=p.signal+p.background;
        const bin=measured?.find(b=>x>=b.x0&&x<b.x1);
        const count=bin&&hist?Math.round(bin.density*(bin.x1-bin.x0)*hist.total):null;
        return {y:total,lines:[`Error ${signed(p.x,1)} ppm`,`${total?Math.round(100*p.signal/total):0}% real signal (model)`,...(count!==null?[`${fmt(count)} ${text.peaks} measured`]:[]),tol!==null&&Math.abs(p.x-m.offsetPpm)<=tol?'Inside the window':'Outside the window']};}}/>
  </PlotCard>;
}

function MobilityPlot({run}:{run:RunCalibration}) {
  const im=run.im;
  if(!im)return <PlotCard title="Ion mobility" subtitle={run.imAvailable?'No ion mobility model in this report.':'This run has no ion mobility. Only timsTOF data (.d folders) measures it.'}><p className="cal-missing">Not measured</p></PlotCard>;
  const tol=im.tolerance??0;
  const points=mobilityPoints(run.evidence);
  const range:[number,number]=points.length?[Math.min(...points.map(p=>p[0])),Math.max(...points.map(p=>p[0]))]:run.evidence?.libraryImRange??IM_RANGE;
  const xs=Array.from({length:41},(_,i)=>range[0]+(range[1]-range[0])*i/40);
  const shift=(x:number)=>im.intercept+(im.slope-1)*x;
  const series:Series[]=[];
  if(tol)series.push({kind:'band',lower:xs.map(x=>[x,shift(x)-tol]),upper:xs.map(x=>[x,shift(x)+tol]),color:'#2f9e6b',opacity:0.16});
  let reach=Math.max(...xs.map(x=>Math.abs(shift(x))+tol))*1.2||0.05;
  const legend:LegendItem[]=[{label:'Fitted shift',color:'#1f6f4a'}];
  let rejected:Series|null=null;
  if(points.length){
    const pick=thin(points.length,6000).map(i=>points[i]);
    const kept=pick.filter(p=>p[2]),dropped=pick.filter(p=>!p[2]);
    series.push({kind:'dots',points:kept.map(p=>[p[0],p[1]]),color:'#4fa882',size:2.6,opacity:0.4});
    if(dropped.length)rejected={kind:'dots',points:dropped.map(p=>[p[0],p[1]]),color:'#e07b24',size:4,opacity:0.9};
    legend.push({label:'Anchor peptides',color:'#4fa882',dot:true});
    if(dropped.length)legend.push({label:'Rejected by retention time',color:'#e07b24',dot:true});
    // Keep the bulk in view; a few far points should not squash the window.
    const far=pick.map(p=>Math.abs(p[1])).sort((a,b)=>a-b);
    reach=Math.max(reach,(far[Math.floor(far.length*0.99)]??0)*1.15);
  }
  series.push({kind:'line',points:xs.map(x=>[x,shift(x)]),color:'#1f6f4a',width:2.4});
  if(rejected)series.push(rejected);
  if(tol)legend.push({label:`Accepted window ±${tol.toFixed(3)}`,color:'#2f9e6b40',band:true});
  legend.push({label:'No shift',color:'#94a3b8',dash:true});
  const foot=[`Measured = ${im.intercept.toFixed(3)} + ${im.slope.toFixed(3)} × library`,im.points!==null?`${fmt(im.points)} anchor peptides`:'',
    points.length?'':run.evidence?.libraryImRange?'drawn over the library range of the calibration peptides':`drawn over the usual range ${IM_RANGE[0]} to ${IM_RANGE[1]}`].filter(Boolean).join(' · ');
  return <PlotCard title="Ion mobility" subtitle={points.length?'Measured minus library ion mobility (1/K0) of each anchor peptide, and the shift fitted through them.':'How much measured ion mobility (1/K0) differs from the library value.'} foot={foot} legend={legend}>
    <ModelPlot label={`Ion mobility calibration for ${run.run}`} xDomain={range} yDomain={[-reach,reach]} xDigits={2} yDigits={reach<0.1?3:2}
      xLabel="Library 1/K0 (Vs/cm²)" yLabel="Measured − library" series={series} markers={[{axis:'y',value:0,color:'#94a3b8',dash:'4 4',width:1.2}]}
      readout={x=>({y:shift(x),lines:[`Library 1/K0 ${x.toFixed(2)}`,`Expected ${(im.intercept+im.slope*x).toFixed(3)}`,`Shift ${signed(shift(x),3)}`]})}/>
  </PlotCard>;
}

/** Where the calibration peptides went: in the panel, with a peak, accepted as anchors, kept for the map. */
function PanelCard({run}:{run:RunCalibration}) {
  const e=run.evidence;
  if(!e)return null;
  const steps:[string,number,number|null,string][]= [
    ['In the calibration panel',e.panelTargets,e.panelDecoys,'Library peptides OpenDIA calibrates on'],
    ['With a peak near the map',e.presentTargets,e.presentDecoys,'A candidate peak was found'],
    ['Accepted as anchors',e.anchors,null,'Target peaks it trusts'],
    ['Used for the final map',e.anchorsUsed,null,e.anchors>e.anchorsUsed?`${fmt(e.anchors-e.anchorsUsed)} rejected as outliers (orange)`:'No outliers rejected'],
  ];
  const max=Math.max(1,e.panelTargets);
  return <section className="work-card results-plot cal-card">
    <div className="cal-card-head"><h3>Calibration peptides</h3><p>OpenDIA calibrates on a panel of library peptides and their decoys. Anchors are the target peaks it trusts; a few are dropped as outliers before the final map.</p></div>
    <div className="cal-steps">{steps.map(([name,t,d,note])=><div key={name}>
      <span>{name}</span>
      <strong>{fmt(t)}{d!==null&&<em>{fmt(d)} decoys</em>}</strong>
      <div className="cal-funnel-bar"><i style={{width:`${100*t/max}%`}}/></div>
      <small>{note}</small>
    </div>)}</div>
  </section>;
}

function AnchorTable({run}:{run:RunCalibration}) {
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(50);
  const rows=useMemo(()=>run.evidence?anchorRows(run.evidence):[],[run.evidence]);
  if(!run.evidence||!rows.length)return null;
  const q=query.trim().toLowerCase();
  const shown=q?rows.filter(r=>(r.sequence??'').toLowerCase().includes(q)||r.id.toLowerCase().includes(q)):rows;
  const named=rows.filter(r=>r.sequence).length;
  return <section className="work-card cal-anchor-card">
    <div className="cal-anchor-head"><div><h3>Anchor peptides</h3><p>{rows.length<run.evidence.anchors?`${fmt(rows.length)} of ${fmt(run.evidence.anchors)} anchors (an even sample across the run)`:`${fmt(rows.length)} anchors`}, furthest from the map first. {named<rows.length?`${fmt(rows.length-named)} were not reported as identifications, so only their ID is shown.`:''}</p></div>
      <label className="results-search"><Search size={15}/><input type="search" value={query} onChange={e=>{setQuery(e.target.value);setLimit(50);}} placeholder="Find a peptide…" aria-label="Find an anchor peptide"/></label></div>
    <div className="cal-table-wrap"><table className="results-table cal-table">
      <thead><tr><th>Peptide</th><th>Charge</th><th>Library RT</th><th>Run RT (s)</th><th>Distance from map (s)</th><th>q-value</th><th>Kept</th></tr></thead>
      <tbody>{shown.slice(0,limit).map(r=><tr key={r.id} className={r.used?'':'cal-rejected'}>
        <td title={`Precursor ${r.id}`}>{r.sequence??<span className="muted">ID {r.id}</span>}</td>
        <td>{r.charge??'—'}</td><td>{r.libraryRt.toFixed(1)}</td><td>{r.runRt.toFixed(1)}</td><td>{signed(r.residual,1)}</td>
        <td>{r.q===null?'—':r.q<0.001?r.q.toExponential(1):r.q.toFixed(3)}</td><td>{r.used?'Yes':'Outlier'}</td>
      </tr>)}</tbody>
    </table></div>
    {shown.length>limit&&<button type="button" className="text-button" onClick={()=>setLimit(l=>l+200)}>Show more ({fmt(shown.length-limit)} left)</button>}
    {!shown.length&&<p className="muted small">No anchor matches “{query}”.</p>}
  </section>;
}

function BoundaryPlot({run}:{run:RunCalibration}) {
  const b=run.boundary;
  if(!b)return <PlotCard title="Peak width" subtitle="No peak boundary model in this report."><p className="cal-missing">Not available</p></PlotCard>;
  const pts:Pt[]=b.distance.map((d,i)=>[d,100*b.share[i]]);
  const foot=[b.cap!==null?`Peaks end at ${b.cap.toFixed(2)} half widths`:'',b.peaks!==null?`from ${fmt(b.peaks)} peaks`:''].filter(Boolean).join(' · ');
  return <PlotCard title="Peak width" subtitle="Share of scans that still look like the peak, by distance from its top. OpenDIA ends a peak at the red line." foot={foot}
    legend={[{label:'Scans that match the peak',color:'#7c5cc4'},...(b.cap!==null?[{label:'Peak end',color:'#b42318',dash:true}]:[])]}>
    <ModelPlot label={`Peak boundary calibration for ${run.run}`} xDomain={[Math.min(0,b.distance[0]),b.distance[b.distance.length-1]]} yDomain={[0,Math.max(...pts.map(p=>p[1]))*1.12]}
      xLabel="Distance from the peak top (half widths)" yLabel="Matching scans (%)"
      series={[{kind:'line',points:pts,color:'#7c5cc4',width:2.4}]}
      markers={b.cap!==null?[{axis:'x',value:b.cap,color:'#b42318',dash:'6 4'}]:[]}
      readout={x=>{const y=interpolate(b.distance,pts.map(p=>p[1]),x);return {y,lines:[`${x.toFixed(2)} half widths out`,`${y.toFixed(0)}% of scans match`]};}}/>
  </PlotCard>;
}

function RunPicker({runs,labels,index,onChange}:{runs:RunCalibration[]; labels:string[]; index:number; onChange:(i:number)=>void}) {
  if(runs.length<2)return null;
  if(runs.length<=6)return <div className="cal-tabs" role="tablist" aria-label="Run">{runs.map((r,i)=>
    <button key={r.run} type="button" role="tab" aria-selected={i===index} className={i===index?'active':''} title={r.run} onClick={()=>onChange(i)}>{shortRun(labels[i],28)}</button>)}</div>;
  return <div className="cal-run-select">
    <button type="button" className="button secondary small-btn" aria-label="Previous run" disabled={index===0} onClick={()=>onChange(index-1)}><ChevronLeft size={14}/></button>
    <select aria-label="Run" value={index} onChange={e=>onChange(Number(e.target.value))}>{runs.map((r,i)=><option key={r.run} value={i}>{shortRun(labels[i],60)}</option>)}</select>
    <button type="button" className="button secondary small-btn" aria-label="Next run" disabled={index===runs.length-1} onClick={()=>onChange(index+1)}><ChevronRight size={14}/></button>
    <span className="muted small">Run {index+1} of {runs.length}</span>
  </div>;
}

function RunTable({runs,labels,index,onChange}:{runs:RunCalibration[]; labels:string[]; index:number; onChange:(i:number)=>void}) {
  const cell=(v:number|null|undefined,f:(n:number)=>string)=>v===null||v===undefined?'—':f(v);
  // Without any ion mobility data the 1/K0 column would only say "Not measured".
  const anyIm=runs.some(r=>r.imAvailable);
  const anyMs1=runs.some(r=>r.ms1);
  return <div className="cal-table-wrap"><table className="results-table cal-table">
    <thead><tr><th>Run</th><th>Anchors</th><th>RT window</th><th>Typical RT error</th>
      {anyMs1?<><th>Fragment mass offset</th><th>Fragment mass window</th><th>MS1 mass offset</th><th>MS1 mass window</th></>:<><th>Mass offset</th><th>Mass window</th></>}
      {anyIm&&<th>1/K0 window</th>}<th>Peak end</th></tr></thead>
    <tbody>{runs.map((r,i)=><tr key={r.run} tabIndex={0} className={i===index?'selected':''} aria-selected={i===index} onClick={()=>onChange(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onChange(i);}}}>
      <td title={r.run}>{shortRun(labels[i],44)}{r.error&&<TriangleAlert size={13} className="cal-row-warn" aria-label="Report could not be read fully"/>}</td>
      <td>{cell(r.rt?.anchors,fmt)}</td>
      <td>{cell(r.rt?.toleranceS,v=>`±${v.toFixed(1)} s`)}</td>
      <td>{cell(r.rt?.sigmaS,v=>`${v.toFixed(1)} s`)}</td>
      <td>{cell(r.ms2?.offsetPpm,v=>`${signed(v,2)} ppm`)}</td>
      <td>{cell(r.ms2?.tolerancePpm,v=>`±${v.toFixed(2)} ppm`)}</td>
      {anyMs1&&<><td>{cell(r.ms1?.offsetPpm,v=>`${signed(v,2)} ppm`)}</td><td>{cell(r.ms1?.tolerancePpm,v=>`±${v.toFixed(2)} ppm`)}</td></>}
      {anyIm&&<td>{r.imAvailable?cell(r.im?.tolerance,v=>`±${v.toFixed(3)}`):r.rt||r.ms2||r.boundary?'Not measured':'—'}</td>}
      <td>{cell(r.boundary?.cap,v=>`${v.toFixed(2)} half widths`)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export default function CalibrationSection({runs,busy,error}:{runs:RunCalibration[]; busy:boolean; error:string}) {
  const [index,setIndex] = useState(0);
  const labels=useMemo(()=>distinctRunLabels(runs.map(r=>r.run)),[runs]);
  const current=runs[Math.min(index,runs.length-1)];
  return <div className="cal-section" data-tour="results-calibration">
    <div className="score-section-controls"><div><h2>Calibration</h2><p>Before searching, OpenDIA learns from each run where peptides elute and how accurate its masses are. These windows decide where it looks.</p></div>
      {current&&<RunPicker runs={runs} labels={labels} index={Math.min(index,runs.length-1)} onChange={setIndex}/>}</div>
    {busy&&<div className="alert info" role="status">Loading calibration…</div>}
    {error&&<div className="alert amber" role="alert"><TriangleAlert size={16}/><span>Could not read the calibration reports: {error}</span></div>}
    {!busy&&!error&&!runs.length&&<p className="results-scoring-note">No calibration reports in this folder. OpenDIA saves one per run as &lt;run&gt;.calibration.parquet.</p>}
    {current&&<>
      {runs.length>1&&<p className="cal-current"><Gauge size={15}/><strong title={current.run}>{current.run}</strong></p>}
      {current.error&&!current.rt&&!current.ms2&&!current.boundary
        ?<div className="alert amber" role="alert" title={current.error}><TriangleAlert size={16}/><span>The calibration report for this run could not be read. The file may be incomplete or damaged; run the analysis again to recreate it.</span></div>
        :current.evidence
        // One row per topic: each model next to the errors it was fitted to.
        ?<div className="cal-rows">
          <div className="cal-grid"><RtPlot run={current}/><RtErrorPlot run={current}/></div>
          {current.ms1
            ?<><div className="cal-grid"><MassPlot run={current}/><MassPlot run={current} level="ms1"/></div><div className="cal-grid"><BoundaryPlot run={current}/></div></>
            :<div className="cal-grid"><MassPlot run={current}/><BoundaryPlot run={current}/></div>}
          {current.im&&<div className="cal-grid"><MobilityPlot run={current}/><MobilityErrorPlot run={current}/></div>}
          <PanelCard run={current}/>
          {!current.error&&<AnchorTable key={current.run} run={current}/>}
        </div>
        :<div className="cal-grid">
          <RtPlot run={current}/><MassPlot run={current}/>{current.ms1&&<MassPlot run={current} level="ms1"/>}{current.im&&<MobilityPlot run={current}/>}<BoundaryPlot run={current}/>
        </div>}
      {runs.length>1&&<><h3 className="cal-table-title">All runs <span>Click a run to show its plots</span></h3><RunTable runs={runs} labels={labels} index={Math.min(index,runs.length-1)} onChange={setIndex}/></>}
      <p className="muted small">{current.evidence
        ?'From each run’s calibration report (<run>.calibration.parquet): the fitted models and the peptides they were fitted to. Hover a plot to read values.'
        :'From each run’s calibration report (<run>.calibration.json). This older report stores only the fitted models; analyses from newer OpenDIA versions also show the peptides behind them. Hover a plot to read values.'}</p>
    </>}
  </div>;
}

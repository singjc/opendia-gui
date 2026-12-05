import {useId, useMemo, useState} from 'react';
import type {ReactNode} from 'react';
import {ChevronLeft, ChevronRight, Gauge, TriangleAlert} from 'lucide-react';
import {distinctRunLabels, IM_RANGE, interpolate, ms2Model, niceTicks, rtUnit, signed, type RunCalibration} from './calibration.ts';
import {tooltipAtPoint} from './scoring.ts';

type Pt = [number, number];
type Series =
  | {kind:'line'; points:Pt[]; color:string; dash?:string; width?:number}
  | {kind:'band'; lower:Pt[]; upper:Pt[]; color:string; opacity?:number};
type Marker = {axis:'x'|'y'; value:number; color:string; dash?:string; width?:number};
type LegendItem = {label:string; color:string; dash?:boolean; band?:boolean};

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
    <i className={item.band?'band':item.dash?'dash':'line'} style={item.band?{background:item.color}:{borderColor:item.color}}/>{item.label}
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
  const final:Pt[]=rt.library.map((x,i)=>[x,rt.run[i]/divisor]);
  const all=rt.run.concat(rt.stage1?.run??[]);
  const series:Series[]=[];
  if(tol)series.push({kind:'band',lower:rt.library.map((x,i)=>[x,(rt.run[i]-tol)/divisor]),upper:rt.library.map((x,i)=>[x,(rt.run[i]+tol)/divisor]),color:'#277fb7',opacity:0.16});
  if(rt.stage1)series.push({kind:'line',points:rt.stage1.library.map((x,i)=>[x,rt.stage1!.run[i]/divisor]),color:'#475569',dash:'5 4',width:1.6});
  series.push({kind:'line',points:final,color:'#1d6fa5',width:2.4});
  const xs=rt.library.concat(rt.stage1?.library??[]);
  const legend:LegendItem[]=[{label:'Final map',color:'#1d6fa5'}];
  if(rt.stage1)legend.push({label:'First estimate',color:'#475569',dash:true});
  if(tol)legend.push({label:`Search window ±${tol.toFixed(1)} s`,color:'#277fb733',band:true});
  const foot=[rt.anchors!==null?`${fmt(rt.anchors)} anchor peptides`:'',rt.sigmaS!==null?`typical error ${rt.sigmaS.toFixed(1)} s`:'',rt.p95S!==null?`95% within ${rt.p95S.toFixed(1)} s`:''].filter(Boolean).join(' · ');
  return <PlotCard title="Retention time" subtitle="Where each peptide is expected to elute in this run, based on its library retention time." legend={legend} foot={foot}>
    <ModelPlot label={`Retention time calibration for ${run.run}`} xDomain={[Math.min(...xs),Math.max(...xs)]} yDomain={[(Math.min(...all)-tol)/divisor,(Math.max(...all)+tol)/divisor]}
      xLabel="Library retention time" yLabel={`Run retention time (${label})`} yDigits={divisor===1?0:1} series={series}
      readout={x=>{const y=interpolate(rt.library,rt.run,x);return {y:y/divisor,lines:[`Library RT ${x.toFixed(1)}`,`Expected at ${(y/divisor).toFixed(divisor===1?1:2)} ${label}`,...(tol?[`Window ${((y-tol)/divisor).toFixed(divisor===1?0:1)} to ${((y+tol)/divisor).toFixed(divisor===1?0:1)} ${label}`]:[])]};}}/>
  </PlotCard>;
}

function MassPlot({run}:{run:RunCalibration}) {
  const m=run.ms2;
  if(!m||!m.weights.length)return <PlotCard title="Fragment mass accuracy" subtitle="No fragment mass model in this report."><p className="cal-missing">Not available</p></PlotCard>;
  const model=ms2Model(m);
  const top=Math.max(...model.map(p=>p.signal+p.background))*1.08;
  const tol=m.tolerancePpm;
  const markers:Marker[]=[{axis:'x',value:m.offsetPpm,color:'#13263d',width:1.6}];
  if(tol!==null)markers.push({axis:'x',value:m.offsetPpm-tol,color:'#b42318',dash:'6 4'},{axis:'x',value:m.offsetPpm+tol,color:'#b42318',dash:'6 4'});
  const foot=[`Offset ${signed(m.offsetPpm,2)} ppm`,tol!==null?`window ±${tol.toFixed(2)} ppm`:'',m.points!==null?`from ${fmt(m.points)} fragment peaks`:''].filter(Boolean).join(' · ');
  return <PlotCard title="Fragment mass accuracy" subtitle="How far measured fragment masses fall from their expected mass. Only peaks inside the red lines are used." foot={foot}
    legend={[{label:'Real signal',color:'#277fb7aa',band:true},{label:'Background',color:'#94a3b866',band:true},{label:'Accepted window',color:'#b42318',dash:true}]}>
    <ModelPlot label={`Fragment mass error model for ${run.run}`} xDomain={[-m.searchPpm,m.searchPpm]} yDomain={[0,top]} showYTicks={false}
      xLabel="Mass error (ppm)" yLabel="Share of fragment peaks" markers={markers}
      series={[
        {kind:'band',lower:model.map(p=>[p.x,0]),upper:model.map(p=>[p.x,p.background]),color:'#94a3b8',opacity:0.4},
        {kind:'band',lower:model.map(p=>[p.x,p.background]),upper:model.map(p=>[p.x,p.background+p.signal]),color:'#277fb7',opacity:0.45},
        {kind:'line',points:model.map(p=>[p.x,p.background+p.signal]),color:'#1d6fa5',width:1.8},
      ]}
      readout={x=>{const p=model.reduce((best,q)=>Math.abs(q.x-x)<Math.abs(best.x-x)?q:best,model[0]);const total=p.signal+p.background;
        return {y:total,lines:[`Error ${signed(p.x,1)} ppm`,`${total?Math.round(100*p.signal/total):0}% real signal`,tol!==null&&Math.abs(p.x-m.offsetPpm)<=tol?'Inside the window':'Outside the window']};}}/>
  </PlotCard>;
}

function MobilityPlot({run}:{run:RunCalibration}) {
  const im=run.im;
  if(!im)return <PlotCard title="Ion mobility" subtitle={run.imAvailable?'No ion mobility model in this report.':'This run has no ion mobility. Only timsTOF data (.d folders) measures it.'}><p className="cal-missing">Not measured</p></PlotCard>;
  const tol=im.tolerance??0;
  const xs=Array.from({length:41},(_,i)=>IM_RANGE[0]+(IM_RANGE[1]-IM_RANGE[0])*i/40);
  const shift=(x:number)=>im.intercept+(im.slope-1)*x;
  const reach=Math.max(...xs.map(x=>Math.abs(shift(x))+tol))*1.2||0.05;
  const series:Series[]=[];
  if(tol)series.push({kind:'band',lower:xs.map(x=>[x,shift(x)-tol]),upper:xs.map(x=>[x,shift(x)+tol]),color:'#2f9e6b',opacity:0.18});
  series.push({kind:'line',points:xs.map(x=>[x,shift(x)]),color:'#22875a',width:2.4});
  const foot=[`Measured = ${im.intercept.toFixed(3)} + ${im.slope.toFixed(3)} × library`,im.points!==null?`${fmt(im.points)} anchor peptides`:'',`drawn over the usual range ${IM_RANGE[0]} to ${IM_RANGE[1]}`].filter(Boolean).join(' · ');
  return <PlotCard title="Ion mobility" subtitle="How much measured ion mobility (1/K0) differs from the library value." foot={foot}
    legend={[{label:'Fitted shift',color:'#22875a'},...(tol?[{label:`Accepted window ±${tol.toFixed(3)}`,color:'#2f9e6b40',band:true}]:[]),{label:'No shift',color:'#94a3b8',dash:true}]}>
    <ModelPlot label={`Ion mobility calibration for ${run.run}`} xDomain={IM_RANGE} yDomain={[-reach,reach]} xDigits={1} yDigits={reach<0.1?3:2}
      xLabel="Library 1/K0 (Vs/cm²)" yLabel="Measured − library" series={series} markers={[{axis:'y',value:0,color:'#94a3b8',dash:'4 4',width:1.2}]}
      readout={x=>({y:shift(x),lines:[`Library 1/K0 ${x.toFixed(2)}`,`Measured ${(im.intercept+im.slope*x).toFixed(3)}`,`Shift ${signed(shift(x),3)}`]})}/>
  </PlotCard>;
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
  return <div className="cal-table-wrap"><table className="results-table cal-table">
    <thead><tr><th>Run</th><th>Anchors</th><th>RT window</th><th>Typical RT error</th><th>Mass offset</th><th>Mass window</th><th>1/K0 window</th><th>Peak end</th></tr></thead>
    <tbody>{runs.map((r,i)=><tr key={r.run} tabIndex={0} className={i===index?'selected':''} aria-selected={i===index} onClick={()=>onChange(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onChange(i);}}}>
      <td title={r.run}>{shortRun(labels[i],44)}{r.error&&<TriangleAlert size={13} className="cal-row-warn" aria-label="Report could not be read fully"/>}</td>
      <td>{cell(r.rt?.anchors,fmt)}</td>
      <td>{cell(r.rt?.toleranceS,v=>`±${v.toFixed(1)} s`)}</td>
      <td>{cell(r.rt?.sigmaS,v=>`${v.toFixed(1)} s`)}</td>
      <td>{cell(r.ms2?.offsetPpm,v=>`${signed(v,2)} ppm`)}</td>
      <td>{cell(r.ms2?.tolerancePpm,v=>`±${v.toFixed(2)} ppm`)}</td>
      <td>{r.imAvailable?cell(r.im?.tolerance,v=>`±${v.toFixed(3)}`):r.rt||r.ms2||r.boundary?'Not measured':'—'}</td>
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
    {!busy&&!error&&!runs.length&&<p className="results-scoring-note">No calibration reports in this folder. OpenDIA saves one per run as &lt;run&gt;.calibration.json.</p>}
    {current&&<>
      {runs.length>1&&<p className="cal-current"><Gauge size={15}/><strong title={current.run}>{current.run}</strong></p>}
      {current.error&&!current.rt&&!current.ms2&&!current.boundary
        ?<div className="alert amber" role="alert" title={current.error}><TriangleAlert size={16}/><span>The calibration report for this run could not be read. The file may be incomplete or damaged; run the analysis again to recreate it.</span></div>
        :<div className="cal-grid">
          <RtPlot run={current}/><MassPlot run={current}/><MobilityPlot run={current}/><BoundaryPlot run={current}/>
        </div>}
      {runs.length>1&&<><h3 className="cal-table-title">All runs <span>Click a run to show its plots</span></h3><RunTable runs={runs} labels={labels} index={Math.min(index,runs.length-1)} onChange={setIndex}/></>}
      <p className="muted small">The plots draw the fitted models saved in each run's calibration report (one file per run, &lt;run&gt;.calibration.json). Hover a plot to read values.</p>
    </>}
  </div>;
}

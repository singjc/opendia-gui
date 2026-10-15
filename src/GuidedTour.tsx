import {useEffect, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, X} from 'lucide-react';
import {tourPopupPosition, type TourStep, type TourTab} from './guidedTour.ts';

type Rect = {left:number;top:number;right:number;bottom:number};
type Props = {steps:TourStep[]; tab:TourTab; onTabChange:(tab:TourTab)=>void; onClose:()=>void;};

export default function GuidedTour({steps,tab,onTabChange,onClose}:Props) {
  const [index,setIndex] = useState(0);
  const [rect,setRect] = useState<Rect|null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<HTMLElement|null>(null);
  const step = steps[index];
  const finish = index === steps.length-1;

  useEffect(()=>{
    lastFocus.current = document.activeElement as HTMLElement|null;
    return ()=>lastFocus.current?.focus();
  },[]);
  useEffect(()=>{nextRef.current?.focus();},[index]);
  useEffect(()=>{
    if (tab !== step.tab) {onTabChange(step.tab);return;}
    // A data-dependent control may not exist yet: focus the tab itself rather than a hidden element.
    const element = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    const fallback = document.querySelector<HTMLElement>(`[data-tour="${step.tab==='Results'?'results-content':step.tab==='Chromatograms'?'raw-explorer':'nav-'+step.tab}"]`);
    const focus = element && element.getClientRects().length ? element : fallback;
    if (!focus) {setRect(null);return;}
    focus.scrollIntoView({behavior:'auto',block:'center',inline:'nearest'});
    const update = () => {
      const b=focus.getBoundingClientRect();
      setRect({left:Math.max(8,b.left-6),right:Math.min(window.innerWidth-8,b.right+6),top:Math.max(8,b.top-6),bottom:Math.min(window.innerHeight-8,b.bottom+6)});
    };
    const frame=requestAnimationFrame(update);
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(update);
    observer?.observe(focus);
    window.addEventListener('resize',update);
    window.addEventListener('scroll',update,true);
    return ()=>{cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener('resize',update);window.removeEventListener('scroll',update,true);};
  },[index,step,tab,onTabChange]);
  useEffect(()=>{
    const keys=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();onClose();}
      if(event.key==='ArrowRight'){event.preventDefault();if(finish)onClose();else setIndex(i=>i+1);}
      if(event.key==='ArrowLeft'){event.preventDefault();setIndex(i=>Math.max(0,i-1));}
      if(event.key==='Tab'){
        const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('.tour-popup button:not(:disabled)'));
        if(!buttons.length)return;
        const first=buttons[0],last=buttons[buttons.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      }
    };
    window.addEventListener('keydown',keys);
    return ()=>window.removeEventListener('keydown',keys);
  },[finish,onClose]);
  const p=rect&&tourPopupPosition(rect,window.innerWidth,window.innerHeight);
  const popupStyle = p ? {left:p.left,top:p.top}: {left:Math.max(12,(window.innerWidth-340)/2),top:Math.max(12,(window.innerHeight-220)/2)};
  return <div className="tour-layer" aria-label="Guided tutorial">
    {rect?<>
      <div className="tour-shade" style={{left:0,top:0,right:0,height:rect.top}}/>
      <div className="tour-shade" style={{left:0,top:rect.bottom,right:0,bottom:0}}/>
      <div className="tour-shade" style={{left:0,top:rect.top,width:rect.left,height:Math.max(0,rect.bottom-rect.top)}}/>
      <div className="tour-shade" style={{left:rect.right,top:rect.top,right:0,height:Math.max(0,rect.bottom-rect.top)}}/>
      <div className={`tour-focus ${step.shape==='circle'?'tour-focus-circle':''}`} style={{left:rect.left,top:rect.top,width:rect.right-rect.left,height:rect.bottom-rect.top}}/>
    </>:<div className="tour-shade" style={{inset:0}}/>}
    <section className="tour-popup" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-desc" style={popupStyle}>
      <div className="tour-popup-head"><span>{step.tab==='Chromatograms'?'Raw data':step.tab} · {index+1} of {steps.length}</span><button type="button" aria-label="Close guided tutorial" onClick={onClose}><X size={17}/></button></div>
      <h2 id="tour-title">{step.title}</h2><p id="tour-desc">{step.description}</p>{step.note&&<p className="tour-note">{step.note}</p>}
      <div className="tour-progress" aria-hidden="true"><span style={{width:`${100*(index+1)/steps.length}%`}}/></div>
      <div className="tour-popup-actions"><button type="button" className="button secondary small-btn" onClick={onClose}>Skip tour</button><div><button type="button" className="button secondary small-btn" disabled={index===0} onClick={()=>setIndex(i=>i-1)}><ArrowLeft size={14}/> Back</button><button ref={nextRef} type="button" className="button primary small-btn" onClick={()=>finish?onClose():setIndex(i=>i+1)}>{finish?'Finish':'Next'}{!finish&&<ArrowRight size={14}/>}</button></div></div>
    </section>
  </div>;
}

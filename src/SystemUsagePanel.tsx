import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Cpu, MemoryStick } from 'lucide-react';
import { browserSystemUsage } from './webControl.ts';
import { formatGigabytes, isSystemUsage, memoryPercent, usageLevel, type SystemUsage } from './systemUsage.ts';

const POLL_MS = 3000;

function Meter({icon, label, percent, text, title}: {icon: ReactNode; label: string; percent: number; text: string; title: string}) {
  return <div className="usage-row" title={title}>
    <div className="usage-label">{icon}<span>{label}</span><strong>{text}</strong></div>
    <div className={`usage-bar usage-${usageLevel(percent)}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><span style={{width: `${percent}%`}}/></div>
  </div>;
}

/** Sidebar card: CPU and memory use of the computer that runs OpenDIA. Hidden while there is no value. */
export default function SystemUsagePanel({source}: {source: 'desktop' | 'worker' | null}) {
  const [usage, setUsage] = useState<SystemUsage | null>(null);
  useEffect(() => {
    setUsage(null);
    if (!source) return;
    let active = true;
    let failures = 0;
    let timer = 0;
    async function update() {
      if (document.hidden) return;
      try {
        const value = source === 'desktop' ? await invoke<unknown>('system_usage') : await browserSystemUsage();
        if (!active) return;
        failures = 0;
        setUsage(isSystemUsage(value) ? value : null);
      } catch {
        // An older worker or app has no system usage: stop asking after a few failures.
        if (active && ++failures >= 3) { window.clearInterval(timer); setUsage(null); }
      }
    }
    void update();
    timer = window.setInterval(() => void update(), POLL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [source]);
  if (!usage) return null;
  const memory = memoryPercent(usage);
  const where = source === 'desktop' ? 'this computer' : 'the computer that runs OpenDIA';
  return <section className="sidebar-usage" aria-label="Computer use">
    <p className="usage-heading">COMPUTER USE</p>
    {usage.cpuPercent !== null && <Meter icon={<Cpu size={14}/>} label="CPU" percent={usage.cpuPercent} text={`${Math.round(usage.cpuPercent)}%`}
      title={`Processor use of ${where}, all ${usage.cpuCount} cores together.`}/>}
    <Meter icon={<MemoryStick size={14}/>} label="Memory" percent={memory} text={`${formatGigabytes(usage.memoryUsed)} of ${formatGigabytes(usage.memoryTotal)}`}
      title={`Memory in use on ${where}: ${Math.round(memory)}%.`}/>
  </section>;
}

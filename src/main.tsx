import React from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import LinkedTraceDock, {type DockSelection} from './LinkedTraceDock.tsx';
import './styles.css';

const popup = isTauri() ? new URLSearchParams(window.location.search).get('traceInspector') : null;
let popupSelection: DockSelection | null = null;
if (popup) {
  try {
    const parsed: unknown = JSON.parse(popup);
    if (parsed && typeof parsed === 'object' &&
        'root' in parsed && typeof parsed.root === 'string' &&
        'columns' in parsed && Array.isArray(parsed.columns) &&
        'cells' in parsed && Array.isArray(parsed.cells) &&
        'enabled' in parsed && typeof parsed.enabled === 'boolean' &&
        parsed.cells.every((v: unknown)=>typeof v==='string') &&
        parsed.columns.every((c: unknown)=>!!c && typeof c==='object' && 'kind' in c && 'label' in c)) {
      popupSelection=parsed as DockSelection;
    }
  } catch { /* A malformed local inspector URL never starts analysis. */ }
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{popup
    ? <main className="trace-popup-content">{popupSelection
        ? <LinkedTraceDock {...popupSelection} popup />
        : <p role="alert">Invalid chromatogram inspector request.</p>}</main>
    : <App />}</React.StrictMode>
);


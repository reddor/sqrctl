import { useEffect, useRef, useState } from 'react';
import { spacingPresets, type Spacing } from '../editor/autoLayout';
import { GRID } from '../editor/layout';

type Settings = { spacing: Spacing; snapToGrid: boolean };
const key = 'sqrctl.graph.layout.v1';
const presets = Object.keys(spacingPresets) as Spacing[];

export function useLayoutSettings() {
  const [settings, set] = useState<Settings>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (presets.includes(value?.spacing)) return { spacing: value.spacing, snapToGrid: value.snapToGrid === true };
    } catch { /* Storage is optional. */ }
    return { spacing: 'Balanced', snapToGrid: false };
  });
  const update = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    set(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the in-memory setting. */ }
  };
  return { ...settings, update };
}

export function LockIcon({ open = false }: { open?: boolean }) {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <rect x="4" y="9" width="12" height="9" rx="2" />
    <path d={open ? 'M6 9V6a4 4 0 0 1 8 0' : 'M6 9V6a4 4 0 0 1 8 0v3'} />
    <path d="M10 12v3" />
  </svg>;
}

interface LayoutControlsProps {
  settings: ReturnType<typeof useLayoutSettings>;
  count: number;
  locked: number;
  selected: number;
  lockedSelection: number;
  connected: boolean;
  onArrange: (selection: boolean) => void;
  onLock: (locked: boolean) => void;
}

export function LayoutControls({ settings, count, locked, selected, lockedSelection, connected, onArrange, onLock }: LayoutControlsProps) {
  const [open, setOpen] = useState(false);
  const control = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => { if (!control.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);
  const unlock = !!selected && lockedSelection === selected;
  return <div className="layout-tools" ref={control} onKeyDown={e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button className="layout-trigger" ref={trigger} aria-label="Layout" title="Layout and grid settings"
      aria-expanded={open} aria-controls={open ? 'layout-options' : undefined} onClick={() => setOpen(!open)}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <rect x="1.5" y="2.5" width="6" height="5" rx="1" /><rect x="1.5" y="12.5" width="6" height="5" rx="1" />
        <path d="M8 5h2v10H8m2-5h3" /><rect x="13" y="7.5" width="5.5" height="5" rx="1" />
      </svg>
      <span>Layout</span>
      {settings.snapToGrid && <i title="Snap to Grid is on" />}
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m2 4 4 4 4-4" /></svg>
    </button>
    {open && <div id="layout-options" className="layout-options" role="group" aria-label="Layout settings">
      <div className="layout-label">Spacing <small>{count} {count === 1 ? 'node' : 'nodes'} · {locked} locked</small></div>
      <div className="layout-spacing" role="group" aria-label="Spacing">
        {presets.map((name, i) => <button key={name} aria-pressed={settings.spacing === name}
          onClick={() => settings.update({ spacing: name })}>
          <svg viewBox="0 0 52 26" fill="currentColor" aria-hidden="true">
            {[0, 1].map(side => [0, 1].map(row => <rect key={side * 2 + row} width="12" height="6" rx="1.5"
              x={20 + (side ? 1 : -1) * (8 + 4 * i)} y={10 + (row ? 1 : -1) * (4 + 2 * i)} />))}
          </svg>{name}
        </button>)}
      </div>
      <button className="layout-apply" disabled={!connected || count === locked} onClick={() => onArrange(false)}>Auto Layout</button>
      <button aria-label="Auto Layout Selection" disabled={!connected || !selected || selected === lockedSelection}
        onClick={() => onArrange(true)}>Auto Layout Selection <small>{selected} selected</small></button>
      <div className="layout-manual">
        <label><input aria-label="Snap to Grid" type="checkbox" checked={settings.snapToGrid} onChange={e => settings.update({ snapToGrid: e.target.checked })} />
          Snap to Grid <small>{GRID} units</small></label>
        <button disabled={!connected || !selected} onClick={() => onLock(!unlock)}>
          <LockIcon open={unlock} />{unlock ? 'Unlock' : 'Lock'} {selected > 1 ? 'Positions' : 'Position'}
        </button>
      </div>
    </div>}
  </div>;
}

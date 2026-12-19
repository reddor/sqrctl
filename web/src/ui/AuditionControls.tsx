import { useEffect } from 'react';
import type { InstrumentAudition } from './useInstrumentAudition';

export function PresetArrows({ audition, quick = false, disabled = false }: {
  audition: InstrumentAudition; quick?: boolean; disabled?: boolean;
}) {
  return <span className="preset-arrows">
    {[-1, 1].map(direction => {
      const label = direction < 0 ? 'Previous preset' : 'Next preset';
      return <button key={direction} aria-label={label} title={label + ' · Audition'}
        disabled={disabled || (quick ? !audition.hasOptions : !audition.results.visible.length)}
        onClick={e => { e.stopPropagation(); audition.cycle(direction, quick); }}>{direction < 0 ? '‹' : '›'}</button>;
    })}
  </span>;
}

export function AuditionControls({ audition, cancel }: { audition: InstrumentAudition; cancel: () => void }) {
  const { candidate, busy, compare, original, commit } = audition;
  const release = () => compare(false);
  useEffect(() => {
    if (!original) return;
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', release);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', release);
    };
  }, [original, compare]);
  return <div className="audition-actions">
    <button className="compare-original" aria-pressed={original} disabled={!candidate}
      title="Hold to hear the original sound. Release to return to the preset."
      onPointerDown={e => {
        if (e.button || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        compare(true);
      }}
      onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) compare(true); }
      }}
      onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); release(); } }}>
      Original
    </button>
    <button onClick={cancel}>Cancel</button>
    <button className="primary" disabled={!candidate || busy || original} onClick={() => void commit()}>Keep</button>
  </div>;
}

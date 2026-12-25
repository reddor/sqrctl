import { useState } from 'react';
import { hasPendingRecording, useEditor } from '../editor/store';

// Draw a family of phase-shifted traces, independent of the audio thread.
const waves = Array.from({ length: 16 }, (_, line) =>
  Array.from({ length: 161 }, (_, i) => {
    const x = i / 160;
    const y = Math.sin(17 * x - line * .14) * Math.sin(Math.PI * x) * 47 + 55 + (line - 8) * 2;
    return i * 2 + ',' + y.toFixed(1);
  }).join(' '));

export function PatchStart({ play }: { play: (id: string) => void }) {
  const [hidden, setHidden] = useState(false);
  const [pending, setPending] = useState(false);
  const disabled = useEditor(s => !s.connected || hasPendingRecording(s));
  if (hidden) return null;
  const start = async () => {
    setPending(true);
    try {
      const id = await useEditor.getState().addStarterInstrument();
      if (id) play(id);
    } finally { setPending(false); }
  };
  return <section className="patch-start" aria-label="Quick start">
    <svg viewBox="0 0 320 110" preserveAspectRatio="none" fill="none" aria-hidden="true">
      {waves.map((points, i) => <polyline key={i} points={points} stroke={`hsl(${164 + i * 4} 80% 70%)`} />)}
    </svg>
    <div>
      <h2>Play your first sound</h2>
      <p>Add a wired synth, then click the piano or play with A–K.</p>
      <button className="primary" disabled={disabled || pending} onClick={() => void start()}>
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="1.5" y="3" width="17" height="14" rx="2" /><path d="M7 3v14m6-14v14"/><path strokeWidth="3" d="M7 3v8m6-8v8"/>
        </svg>
        {pending ? 'Adding synth…' : 'Add synth & play'}
      </button>
    </div>
    <button className="dismiss-start" aria-label="Dismiss quick start" onClick={() => setHidden(true)}>×</button>
  </section>;
}

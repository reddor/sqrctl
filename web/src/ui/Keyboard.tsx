import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B', 'C'];
const keys = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k'];
export function Keyboard({ node }: { node: EngineNode }) {
  const keyboardNode = useEditor((s) => s.keyboardNode);
  const connected = useEditor((s) => s.connected);
  const ownDevice = useEditor((s) => s.midiOwnedNodes.includes(node.id));
  const enabled = connected && keyboardNode === node.id && node.data.available === true;
  const occupied = !enabled && !ownDevice && node.data.available === true && !!node.data.owner;
  const [pending, setPending] = useState(false);
  const bind = async () => {
    setPending(true);
    try {
      if (enabled) await useEditor.getState().releaseKeyboard();
      else await useEditor.getState().enableKeyboard(node.id, occupied);
    } finally { setPending(false); }
  };
  const [pressed, setPressed] = useState<number[]>([]);
  const held = useRef(new Set<number>());
  const note = (pitch: number, on: boolean) => {
    if (!enabled || held.current.has(pitch) === on) return;
    if (on) held.current.add(pitch); else held.current.delete(pitch);
    setPressed([...held.current]);
    void useEditor.getState().sendNote(node.id, pitch, on);
  };
  useEffect(() => {
    const release = () => { for (const pitch of held.current) void useEditor.getState().sendNote(node.id, pitch, false); held.current.clear(); setPressed([]); };
    window.addEventListener('blur', release);
    const visibility = () => { if (document.visibilityState === 'hidden') release(); };
    document.addEventListener('visibilitychange', visibility);
    return () => { release(); window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', visibility); };
  }, [node.id, enabled]);
  return <div className="prop-section">
    <div className="section-title">Play keyboard</div>
    <button disabled={!connected || pending} onClick={() => void bind()}>{enabled ? 'Release keyboard' : occupied ? 'Take over keyboard' : 'Enable keyboard'}</button>
    {occupied && <p className="muted">This input is in use by another session. Taking over releases its held notes and gives this page control.</p>}
    {enabled && <>
      <div className="piano" tabIndex={0} aria-label="Virtual keyboard" onKeyDown={(e) => { const index = keys.indexOf(e.key.toLowerCase()); if (index >= 0) { e.preventDefault(); note(60 + index, true); } }} onKeyUp={(e) => { const index = keys.indexOf(e.key.toLowerCase()); if (index >= 0) { e.preventDefault(); note(60 + index, false); } }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) for (const pitch of [...held.current]) note(pitch, false); }}>
        {names.map((name, i) => <button key={i} aria-label={`Play ${name}${i === 12 ? 5 : 4}`} className={`${name.includes('♯') ? 'black-key' : 'white-key'} ${pressed.includes(60 + i) ? 'pressed' : ''}`}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); note(60 + i, true); } }}
          onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); note(60 + i, false); } }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); note(60 + i, true); }} onPointerUp={() => note(60 + i, false)} onPointerCancel={() => note(60 + i, false)} onLostPointerCapture={() => note(60 + i, false)}>{name}<small>{keys[i].toUpperCase()}</small></button>)}
      </div>
      <p className="muted">Click notes or focus the keyboard and use A–K. Enable Audible to hear the local engine.</p>
    </>}
  </div>;
}

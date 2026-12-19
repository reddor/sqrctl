import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { controlMidiNode, useEditor } from '../editor/store';
import { channelName } from '../editor/mixer';
import { detectController } from '../core/controllers';
import { MidiControllerSettings } from './MidiControllerSettings';

const performanceInput = (device: { name: string; manufacturer?: string }) => detectController(device).portRole(device) === 'performance';

export function MidiControl() {
  const button = useRef<HTMLButtonElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const [settings, setSettings] = useState(false);
  const devices = useEditor(s => s.midiDevices), master = useEditor(s => s.masterMidiId);
  const connected = useEditor(s => s.connected);
  const destination = useEditor(s => {
    const node = controlMidiNode(s);
    return node && s.document ? channelName(s.document, node) || node.id : null;
  });
  const [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
  const inputs = devices.filter(d => d.provider === 'browser' && d.direction === 'input' && performanceInput(d));
  const keyboard = inputs.find(d => d.id === master);
  useEffect(() => { if (!connected) { setOpen(false); setSettings(false); } }, [connected]);
  const activate = async () => {
    setBusy(true);
    try {
      if (!useEditor.getState().browserMidiEnabled) await useEditor.getState().enableBrowserMidi();
      const state = useEditor.getState();
      if (!state.connected || !state.browserMidiEnabled) return;
      const available = state.midiDevices.filter(d => d.provider === 'browser' && d.direction === 'input' && performanceInput(d));
      if (available.length === 1) await state.setMasterMidi(state.masterMidiId === available[0].id ? null : available[0].id);
      else setOpen(true);
    } finally { setBusy(false); }
  };
  return <>
    <button ref={button} className="toolbar-icon midi-keyboard-button" aria-label="MIDI keyboard" aria-pressed={!!master}
      aria-haspopup={inputs.length === 1 ? undefined : 'dialog'} aria-expanded={open}
      disabled={!connected || busy} title={keyboard ? `${keyboard.name} · ${inputs.length > 1 ? 'Choose MIDI input' : 'Click to disconnect'}` : 'Enable MIDI keyboard'}
      onClick={() => void activate()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3ZM7.5 12v7M12 5v14M16.5 12v7" /><path d="M6 5h3v7H6ZM15 5h3v7h-3Z" fill="currentColor" /></svg>
    </button>
    <button ref={settingsButton} className="toolbar-icon" aria-label="MIDI controller settings" title="MIDI controller settings" aria-haspopup="dialog" aria-expanded={settings} disabled={!connected || busy}
      onClick={() => { setSettings(true); if (!useEditor.getState().browserMidiEnabled) void useEditor.getState().enableBrowserMidi(); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {master && <span className="midi-destination" role="status" aria-label="Master MIDI destination"
      title={destination ? `Master keyboard → ${destination}. Select another MIDI input or sequencer to change destination. Other selections keep it here.` : 'Select a MIDI input or sequencer to play the master keyboard.'}>
      {destination ? `→ ${destination}` : 'Select a MIDI node'}
    </span>}
    {open && connected && createPortal(<MidiInputDialog onClose={() => { setOpen(false); button.current?.focus(); }} />, document.body)}
    {settings && connected && createPortal(<MidiControllerSettings onClose={() => { setSettings(false); settingsButton.current?.focus(); }} />, document.body)}
  </>;
}

function MidiInputDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const devices = useEditor(s => s.midiDevices), master = useEditor(s => s.masterMidiId);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const inputs = devices.filter(d => d.provider === 'browser' && d.direction === 'input' && performanceInput(d));
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const close = () => { dialog.current?.close(); onClose(); };
  const choose = async (id: string | null) => {
    setBusy(true); setError(null);
    try {
      await useEditor.getState().setMasterMidi(id);
      const state = useEditor.getState();
      if (state.masterMidiId === id && !state.lastError) close();
      else setError(state.lastError || 'The keyboard could not connect. Please try again.');
    } finally { setBusy(false); }
  };
  const refresh = async () => {
    setBusy(true); setError(null);
    try { await useEditor.getState().enableBrowserMidi(); setError(useEditor.getState().lastError); }
    finally { setBusy(false); }
  };
  return <dialog ref={dialog} className="dialog midi-input-dialog" aria-labelledby="midi-input-title" aria-describedby="midi-input-description"
    onCancel={event => { event.preventDefault(); close(); }}>
    <h2 id="midi-input-title">MIDI keyboard</h2>
    <p id="midi-input-description">{inputs.length ? 'Choose a keyboard, then select a MIDI input or sequencer to play. The destination stays assigned while you edit other nodes. Focusing an onscreen piano also changes the destination.' : 'No MIDI inputs found. Connect a keyboard, then refresh.'}</p>
    <div className="midi-input-list">
      {inputs.map(device => <button key={device.id} aria-pressed={master === device.id} disabled={busy} onClick={() => void choose(device.id)}>
        <span>{device.name}</span>{master === device.id && <span className="midi-input-connected">Connected</span>}
      </button>)}
    </div>
    {error && <p className="prop-error" role="alert">{error}</p>}
    <div className="actions">
      {master && <button disabled={busy} onClick={() => void choose(null)}>Disconnect keyboard</button>}
      <button disabled={busy} onClick={() => void refresh()}>Refresh</button>
      <button onClick={close}>Close</button>
    </div>
  </dialog>;
}

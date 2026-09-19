import { useState } from 'react';
import { useEditor } from '../editor/store';

export function MidiControl() {
  const devices = useEditor(s => s.midiDevices), enabled = useEditor(s => s.browserMidiEnabled);
  const master = useEditor(s => s.masterMidiId), connected = useEditor(s => s.connected);
  const target = useEditor(s => s.midiTarget), destination = useEditor(s => s.recordingTarget);
  const armed = useEditor(s => s.recordArmed), take = useEditor(s => s.engineStatus?.sequencing?.take);
  const document = useEditor(s => s.document);
  const live = useEditor(s => s.workspace === 'live' && !s.patternNode);
  const [busy, setBusy] = useState(false);
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const node = document?.nodes.find(n => n.id === ((armed || recording) && destination ? destination.nodeId : target));
  const action = async (run: () => Promise<void>) => { setBusy(true); try { await run(); } finally { setBusy(false); } };
  const subject = destination?.patternId ? 'current pattern' : destination?.slot !== undefined ? `scene ${destination.slot + 1}` : 'arrangement';
  return <div className="midi-control-bar" role="group" aria-label="Master MIDI controls">
    <label>Master keyboard<select aria-label="Master keyboard" value={master ?? ''} disabled={!connected || !enabled || busy} onChange={e => void action(() => useEditor.getState().setMasterMidi(e.target.value || null))}>
      <option value="">None</option>
      {devices.filter(d => d.provider === 'browser' && d.direction === 'input').map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select></label>
    {!enabled && <button disabled={!connected || busy} onClick={() => void action(() => useEditor.getState().enableBrowserMidi())}>Enable MIDI</button>}
    <span className="midi-destination">→ {node ? node.name || node.id : 'Select a sequencer'}</span>
    <span className={armed || recording ? 'recording-state' : 'muted'} role="status">{armed ? `● Armed · ${subject} · Press Play to record` : recording ? `● Recording ${subject} · Record again to finish` : node ? live ? 'Play notes to audition · ● in an empty slot records notes' : 'Play notes to audition · Record adds notes to this pattern' : 'Choose a lane in Live or a sequencer in Patch'}</span>
  </div>;
}

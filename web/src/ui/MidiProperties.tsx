import { useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { Keyboard } from './Keyboard';

export function MidiProperties({ node }: { node: EngineNode }) {
  const devices = useEditor((s) => s.midiDevices);
  const browserEnabled = useEditor((s) => s.browserMidiEnabled);
  const nativeAvailable = useEditor((s) => s.nativeMidiAvailable);
  const nativeReason = useEditor((s) => s.nativeMidiReason);
  const transport = useEditor((s) => s.transportKind);
  const connected = useEditor((s) => s.connected);
  const owned = useEditor((s) => s.midiOwnedNodes.includes(node.id) || s.keyboardNode === node.id);
  const keyboardEnabled = useEditor((s) => s.keyboardNode === node.id);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const direction = node.type === 'midi.input' ? 'input' : 'output';
  const available = node.data.available === true;
  const occupied = available && !owned;
  const choices = devices.filter((d) => d.direction === direction);
  const device = choices.find((d) => `${d.provider}:${d.id}` === selected);
  const action = async (run: () => Promise<unknown>) => { setPending(true); try { await run(); } finally { setPending(false); } };
  return <section className="prop-section midi-properties">
    <div className="section-heading"><h4>MIDI {direction}</h4><span className={`badge ${available && connected ? 'ok' : ''}`}>{!connected ? 'Engine offline' : available ? owned ? 'Connected' : 'In use' : 'Not connected'}</span></div>
    <p className="device-current">{String(node.data.deviceName ?? node.data.deviceKey ?? 'Choose a MIDI device below.')}</p>
    {!!node.data.provider && <p className="muted">{node.data.provider === 'native' ? 'On the engine server' : node.data.provider === 'keyboard' ? 'Virtual keyboard in this page' : node.data.provider === 'browser' ? 'On the browser computer' : 'External MIDI endpoint'}{!available && node.data.deviceKey ? ' · reconnect to use this device' : ''}</p>}
    <fieldset disabled={!connected || pending}>
      <label htmlFor={`midi-device-${node.id}`}>Device</label>
      <select id={`midi-device-${node.id}`} aria-label={`MIDI ${direction} device`} value={selected} onChange={(e) => setSelected(e.target.value)}>
        <option value="">Select a device…</option>
        {selected && !device && <option value={selected}>Selected device disconnected</option>}
        {(['browser', 'native'] as const).map((provider) => <optgroup key={provider} label={provider === 'browser' ? 'Browser devices · this computer' : 'Native devices · engine server'}>
          {choices.filter((d) => d.provider === provider).map((d) => <option key={d.id} value={`${provider}:${d.id}`}>{d.name}</option>)}
        </optgroup>)}
      </select>
      <div className="device-actions">
        <button className="primary" disabled={!device} onClick={() => device && void action(() => useEditor.getState().bindMidi(node.id, device, occupied))}>{occupied ? 'Take over & connect' : 'Connect device'}</button>
        {owned && available && <button onClick={() => void action(() => useEditor.getState().releaseMidi(node.id))}>Release device</button>}
      </div>
      <div className="device-actions secondary">
        <button onClick={() => void action(() => useEditor.getState().enableBrowserMidi())}>{browserEnabled ? 'Refresh browser devices' : 'Enable browser MIDI'}</button>
        {nativeAvailable && <button onClick={() => void action(() => useEditor.getState().refreshMidiDevices())}>Refresh server devices</button>}
      </div>
    </fieldset>
    {occupied && <p className="muted">Another session owns this endpoint. Taking over releases its held notes.</p>}
    {browserEnabled && !choices.some((d) => d.provider === 'browser') && <p className="muted">No browser MIDI {direction} devices found. Plug in a device to update this list.</p>}
    {nativeAvailable && !choices.some((d) => d.provider === 'native') && <p className="muted">No native MIDI {direction} devices found on the server.</p>}
    {transport === 'ws' && !nativeAvailable && <p className="muted">{nativeReason}</p>}
    {direction === 'input' && <details className="property-details" open={keyboardEnabled || node.data.provider === 'keyboard' || !node.data.deviceKey}><summary>Virtual keyboard</summary><Keyboard node={node} /></details>}
  </section>;
}

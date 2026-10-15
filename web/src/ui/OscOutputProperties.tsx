import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import { oscOutputConfig, type OscOutputStatus } from '../editor/osc';
import type { EngineNode } from '../editor/types';

export function OscOutputBadge({ node }: { node: EngineNode }) {
  const available = useEditor(s => s.connected && s.nativeOscOutputAvailable);
  const config = oscOutputConfig(node.data);
  return <div className="node-device-status" title={`${config.host}:${config.port}${config.address}`}>
    <span className={`device-dot ${available && config.enabled ? 'online' : ''}`} />
    {!available ? 'Native host required' : config.enabled ? config.address : 'OSC disabled'}
  </div>;
}

export function OscOutputProperties({ node }: { node: EngineNode }) {
  const available = useEditor(s => s.connected && s.nativeOscOutputAvailable);
  const [draft, setDraft] = useState(() => oscOutputConfig(node.data));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<OscOutputStatus>();
  const baseline = JSON.stringify(node.data);
  const [base, setBase] = useState(baseline);
  const dirty = JSON.stringify(draft) !== JSON.stringify(oscOutputConfig(JSON.parse(base)));
  useEffect(() => {
    if (!dirty) { setDraft(oscOutputConfig(JSON.parse(baseline))); setBase(baseline); }
  }, [baseline, dirty]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    setStatus(undefined);
    const poll = async () => {
      try {
        const next = await useEditor.getState().readOscOutputStatus();
        if (!stopped) setStatus(next);
      } catch { /* Connection status supplies the unavailable state. */ }
      if (!stopped) timer = setTimeout(() => void poll(), 1000);
    };
    if (available) void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [available, node.id, baseline]);
  const current = status?.nodes?.find(item => item.nodeId === node.id);
  return <section className="prop-section" aria-label="OSC output">
    <div className="section-title">OSC output</div>
    {!available && <p role="status">Native host required. Connect to a server running with --live to send OSC. These settings are saved with the patch.</p>}
    <form className="node-settings" onSubmit={event => {
      event.preventDefault();
      if (baseline !== base && dirty) { setError('Settings changed elsewhere. Reload before applying this draft.'); return; }
      setPending(true); setError('');
      void useEditor.getState().setNodeData(node.id, { ...node.data, ...draft }, base)
        .then(ok => {
          if (ok) {
            const saved = useEditor.getState().document?.nodes.find(item => item.id === node.id)?.data ?? { ...node.data, ...draft };
            setDraft(oscOutputConfig(saved)); setBase(JSON.stringify(saved));
          } else setError(useEditor.getState().lastError ?? 'Could not save OSC settings.');
        })
        .finally(() => setPending(false));
    }}>
      <fieldset disabled={pending}>
        <label>Destination IPv4<input aria-label="OSC destination" value={draft.host} required maxLength={15}
          onChange={event => setDraft({ ...draft, host: event.target.value })} /></label>
        <label>UDP port<input aria-label="OSC port" type="number" min={1} max={65535} step={1} required value={draft.port}
          onChange={event => setDraft({ ...draft, port: Number(event.target.value) })} /></label>
        <label>OSC address<input aria-label="OSC address" value={draft.address} required maxLength={256}
          onChange={event => setDraft({ ...draft, address: event.target.value })} /></label>
        <label>Arguments<select aria-label="OSC argument type" value={draft.format}
          onChange={event => setDraft({ ...draft, format: event.target.value as typeof draft.format })}>
          <option value="float">Float</option><option value="int">Integer (rounded)</option><option value="bool">Boolean (nonzero = true)</option>
        </select></label>
        <label>Send mode<select aria-label="OSC send mode" value={draft.mode}
          onChange={event => setDraft({ ...draft, mode: event.target.value as typeof draft.mode })}>
          <option value="continuous">Continuous</option><option value="trigger">On rising trigger</option>
        </select></label>
        {draft.mode === 'continuous' && <label>Updates per second<input aria-label="OSC update rate" type="number" min={1} max={240} required value={draft.rate}
          onChange={event => setDraft({ ...draft, rate: Number(event.target.value) })} /></label>}
        <label className="checkbox-label"><input aria-label="Enable OSC output" type="checkbox" checked={draft.enabled}
          onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /> Enable output</label>
        <div className="selection-actions">
          <button className="tiny" type="submit" disabled={!dirty}>{pending ? 'Saving…' : 'Apply OSC settings'}</button>
          {dirty && <button className="tiny" type="button" onClick={() => {
            setDraft(oscOutputConfig(node.data)); setBase(baseline); setError('');
          }}>Reload settings</button>}
        </div>
      </fieldset>
    </form>
    <p className="muted">Each Value channel becomes one argument. {draft.mode === 'trigger'
      ? 'A rising edge above zero sends the values captured at that instant.'
      : 'Sends while native audio is active, including when transport is stopped.'}</p>
    {available && <p role="status">{current?.state === 'error' ? current.error : current?.state === 'disabled' || !node.data.enabled ? 'Output disabled' : 'Ready'}
      {current && ` · ${current.sent} packets sent`}{!!current?.failed && ` · ${current.failed} failed`}
      {!!status?.dropped && ` · ${status.dropped} output samples/events dropped across all OSC nodes`}</p>}
    {error && <p className="prop-error" role="alert">{error}</p>}
    <p className="muted">UDP send counts do not confirm receipt by the destination.</p>
  </section>;
}

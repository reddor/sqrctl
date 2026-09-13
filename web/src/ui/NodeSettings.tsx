import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { automationTargets } from '../editor/factories';
import { AutomationPreview } from './AutomationPreview';

type Field = { key: string; label: string; default: number | string; min?: number; max?: number; choices?: string[] };
const fields: Record<string, Field[]> = {
  oscillator: [{ key: 'wave', label: 'Waveform', default: 'sine', choices: ['sine', 'saw'] }],
  'filter.svf': [{ key: 'mode', label: 'Filter mode', default: 'lowpass', choices: ['lowpass', 'highpass', 'bandpass', 'notch'] }],
  instrument: [{ key: 'voices', label: 'Voices', default: 16, min: 1, max: 32 }],
  'audio.input': [{ key: 'channels', label: 'Channels', default: 2, min: 1, max: 32 }],
  feedback: [{ key: 'channels', label: 'Channels', default: 1, min: 1, max: 32 }],
  'midi.transpose': [{ key: 'semitones', label: 'Semitones', default: 0, min: -127, max: 127 }],
  'midi.filter': [{ key: 'channel', label: 'Channel (0–15, -1 = all)', default: -1, min: -1, max: 15 }, { key: 'low', label: 'Lowest note', default: 0, min: 0, max: 127 }, { key: 'high', label: 'Highest note', default: 127, min: 0, max: 127 }],
};

export function NodeSettings({ node }: { node: EngineNode }) {
  const document = useEditor((s) => s.document)!;
  const types = useEditor((s) => s.types);
  const schema = fields[node.type];
  const source = JSON.stringify(node.data);
  const [data, setData] = useState(node.data);
  const [base, setBase] = useState(source);
  const [error, setError] = useState('');
  const channelSource = (Array.isArray(node.data.channels) ? node.data.channels : [0]).join(', ');
  const [channels, setChannels] = useState(channelSource);
  const dirty = JSON.stringify(data) !== base || (node.type === 'channel.map' && channels !== channelSource);
  const [pending, setPending] = useState(false);
  useEffect(() => { if (!dirty) { setData(JSON.parse(source)); setBase(source); setChannels(channelSource); } }, [source, dirty, channelSource]);
  const put = (key: string, value: unknown) => setData((d) => ({ ...d, [key]: value }));
  if (!schema && !['channel.map', 'sequencer', 'automation'].includes(node.type)) return null;
  const notes = (node.type === 'sequencer' && Array.isArray(data.notes) ? data.notes : []) as number[];
  const steps = notes.every((n) => typeof n === 'number' || typeof n === 'string');
  const points = (node.type === 'automation' && Array.isArray(data.points) ? data.points : []) as { beat: number; values: number[] }[];
  const targets = node.type === 'automation' && data.target ? automationTargets(document, types, node.id) : [];
  return <form className="prop-section node-settings" aria-label="Node settings" onSubmit={(e) => {
    e.preventDefault();
    if (source !== base && dirty) { setError('Settings changed elsewhere. Reload before applying this draft.'); return; }
    try {
      const numeric = (value: unknown) => { if (String(value).trim() === '' || !Number.isFinite(Number(value))) throw new Error('Enter a finite value in each numeric field.'); return Number(value); };
      const settings = { ...data };
      for (const f of schema ?? []) if (!f.choices) settings[f.key] = numeric(data[f.key] ?? f.default);
      if (node.type === 'channel.map') settings.channels = channels.split(',').map(numeric);
      if (node.type === 'sequencer' && steps) { settings.notes = notes.map(numeric); settings.beatsPerStep = numeric(data.beatsPerStep ?? 0.25); settings.gate = numeric(data.gate ?? 0.5); }
      if (node.type === 'automation') { settings.length = numeric(data.length); settings.points = points.map((p) => ({ beat: numeric(p.beat), values: p.values.map(numeric) })); }
      setPending(true);
      void useEditor.getState().setNodeData(node.id, settings).then((ok) => {
        if (ok) { const saved = useEditor.getState().document?.nodes.find((n) => n.id === node.id)?.data ?? settings; setData(saved); setBase(JSON.stringify(saved)); setChannels((Array.isArray(saved.channels) ? saved.channels : [0]).join(', ')); setError(''); }
        else setError(useEditor.getState().lastError ?? 'Invalid settings.');
      }).finally(() => setPending(false));
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  }}>
    <fieldset disabled={pending}>
    <div className="section-title">{node.type === 'sequencer' ? 'Step sequencer' : node.type === 'automation' ? 'Automation signal' : 'Settings'}</div>
    {schema?.map((f) => <label key={f.key}>{f.label}{f.choices ? <select aria-label={f.label} value={String(data[f.key] ?? f.default)} onChange={(e) => put(f.key, e.target.value)}>{f.choices.map((c) => <option key={c}>{c}</option>)}</select> : <input aria-label={f.label} type="number" min={f.min} max={f.max} step={1} value={String(data[f.key] ?? f.default)} onChange={(e) => put(f.key, e.target.value)} required />}</label>)}
    {node.type === 'channel.map' && <label>Source channels (0–31)<input aria-label="Source channels" value={channels} onChange={(e) => setChannels(e.target.value)} /><span>Comma-separated; repeat a channel to duplicate it.</span></label>}
    {node.type === 'sequencer' && <>
      {steps ? <>
        <div className="step-grid">{notes.map((note, i) => <label key={i}>Step {i + 1}<input aria-label={`Step ${i + 1} note`} type="number" min={-1} max={127} step={1} value={note} onChange={(e) => put('notes', notes.map((n, j) => j === i ? e.target.value : n))} /></label>)}</div>
        <p className="muted">MIDI notes: 60 = C4 · -1 = rest</p>
        <div className="selection-actions"><button type="button" className="tiny" disabled={notes.length >= 64} onClick={() => put('notes', [...notes, -1])}>Add step</button><button type="button" className="tiny" disabled={notes.length <= 1} onClick={() => put('notes', notes.slice(0, -1))}>Remove last step</button></div>
        <label>Beats per step<input type="number" min={0.015625} max={64} step="any" value={String(data.beatsPerStep ?? 0.25)} onChange={(e) => put('beatsPerStep', e.target.value)} /></label>
        <label>Gate<input type="number" min={0.001} max={1} step="any" value={String(data.gate ?? 0.5)} onChange={(e) => put('gate', e.target.value)} /></label>
      </> : <p>This patch uses polyphonic note events. Edit their timing in the Data editor.</p>}
      <label className="checkbox-label"><input type="checkbox" checked={data.loop !== false} onChange={(e) => put('loop', e.target.checked)} />Loop</label>
    </>}
    {node.type === 'automation' && <>
      {data.target ? <><p className="muted">This older lane overrides a parameter directly. New automation nodes have an out connector.</p>
      <label>Legacy target<select aria-label="Automation target" value={JSON.stringify(data.target)} onChange={(e) => {
        const target = JSON.parse(e.target.value) as { nodeId: string; portId: string };
        const selected = targets.find((t) => t.nodeId === target.nodeId && t.portId === target.portId)!;
        setData((d) => ({ ...d, target, points: points.map((p) => ({ ...p, values: [...selected.values] })) }));
      }}>
        {!targets.some((t) => t.nodeId === (data.target as { nodeId: string }).nodeId && t.portId === (data.target as { portId: string }).portId) && <option value={JSON.stringify(data.target)}>Current target (connected or unavailable)</option>}
        {targets.map((t) => <option key={`${t.nodeId}/${t.portId}`} value={JSON.stringify({ nodeId: t.nodeId, portId: t.portId })}>{t.label} ({t.nodeId.slice(-6)})</option>)}
      </select><span>Changing targets resets point values to the new parameter’s default.</span></label>
      <button className="tiny" type="button" disabled={dirty} onClick={() => {
        setPending(true);
        void useEditor.getState().convertAutomation(node.id).then((ok) => { if (!ok) setError(useEditor.getState().lastError ?? 'Conversion failed.'); }).finally(() => setPending(false));
      }}>Convert to signal output</button>
      <p className="muted">Moves beside the target and connects when enabled. After conversion, stopping outputs the first point. Undo restores the old behavior.</p></> : <>
        <p className="muted">Connect out to any signal input, such as cutoff or gain. Play runs the curve in beats. Stopped or disabled, it outputs the first point.</p>
        <label>Output channels<select aria-label="Automation output channels" value={points[0]?.values.length ?? 1} onChange={(e) => {
          const width = Number(e.target.value);
          put('points', points.map((p) => ({ ...p, values: Array.from({ length: width }, (_, c) => p.values[c % p.values.length]) })));
        }}>{Array.from({ length: 32 }, (_, c) => <option key={c} value={c + 1}>{c === 0 ? 'Mono' : c === 1 ? 'Stereo' : `${c + 1} channels`}</option>)}</select></label>
      </>}
      <AutomationPreview points={points} length={Number(data.length)} linear={data.interpolation !== 'hold'} />
      <label>Length (beats)<input type="number" min={0.001} max={1e6} step="any" value={String(data.length)} onChange={(e) => put('length', e.target.value)} /></label>
      <label>Interpolation<select value={String(data.interpolation ?? 'linear')} onChange={(e) => put('interpolation', e.target.value)}><option value="linear">Linear</option><option value="hold">Hold</option></select></label>
      <label className="checkbox-label"><input type="checkbox" checked={data.loop === true} onChange={(e) => put('loop', e.target.checked)} />Loop</label>
      <label className="checkbox-label"><input type="checkbox" checked={data.enabled !== false} onChange={(e) => put('enabled', e.target.checked)} />Enabled</label>
      {points.map((point, i) => <div className="automation-point" key={i}>
        <label>Beat<input aria-label={`Point ${i + 1} beat`} type="number" step="any" min={0} max={Number(data.length)} value={point.beat} onChange={(e) => put('points', points.map((p, j) => i === j ? { ...p, beat: e.target.value } : p))} /></label>
        {point.values.map((v, channel) => <label key={channel}>Ch {channel + 1}<input aria-label={`Point ${i + 1} channel ${channel + 1}`} type="number" step="any" value={v} onChange={(e) => put('points', points.map((p, j) => i === j ? { ...p, values: p.values.map((v, c) => c === channel ? e.target.value : v) } : p))} /></label>)}
        <button type="button" className="tiny" aria-label={`Remove point ${i + 1}`} disabled={points.length <= 1 || i === 0} onClick={() => put('points', points.filter((_, j) => i !== j))}>×</button>
      </div>)}
      <button type="button" className="tiny" onClick={() => { const beat = Number(data.length); if (Number(points.at(-1)!.beat) < beat) put('points', [...points, { beat, values: [...points.at(-1)!.values] }]); else if (points.length > 1) { const i = points.length - 1; put('points', [...points.slice(0, i), { beat: (Number(points[i - 1].beat) + beat) / 2, values: [...points[i].values] }, points[i]]); } }}>Add point</button>
    </>}
    <div className="selection-actions"><button className="tiny" type="submit" disabled={!dirty}>Apply settings</button>{dirty && <button className="tiny" type="button" onClick={() => { setData(JSON.parse(source)); setBase(source); setChannels(channelSource); setError(''); }}>Reload settings</button>}</div>
    {error && <p className="prop-error" role="alert">{error}</p>}
    </fieldset>
  </form>;
}

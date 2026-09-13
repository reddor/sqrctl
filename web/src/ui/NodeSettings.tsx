import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';

type Field = { key: string; label: string; default: number | string; min?: number; max?: number; choices?: string[] };
const fields: Record<string, Field[]> = {
  'envelope.follow': [{ key: 'mode', label: 'Detection', default: 'peak', choices: ['peak', 'rms'] }],
  lfo: [{ key: 'wave', label: 'Waveform', default: 'sine', choices: ['sine', 'triangle', 'saw', 'square'] }],
  limiter: [{ key: 'lookaheadMs', label: 'Lookahead (ms)', default: 5, min: 0, max: 20 }],
  oscillator: [{ key: 'wave', label: 'Waveform', default: 'sine', choices: ['sine', 'saw'] }],
  'filter.svf': [{ key: 'mode', label: 'Filter mode', default: 'lowpass', choices: ['lowpass', 'highpass', 'bandpass', 'notch'] }],
  instrument: [{ key: 'voices', label: 'Voices', default: 16, min: 1, max: 32 }],
  'audio.input': [{ key: 'channels', label: 'Channels', default: 2, min: 1, max: 32 }],
  feedback: [{ key: 'channels', label: 'Channels', default: 1, min: 1, max: 32 }],
  'midi.transpose': [{ key: 'semitones', label: 'Semitones', default: 0, min: -127, max: 127 }],
  'midi.filter': [{ key: 'channel', label: 'Channel (0–15, -1 = all)', default: -1, min: -1, max: 15 }, { key: 'low', label: 'Lowest note', default: 0, min: 0, max: 127 }, { key: 'high', label: 'Highest note', default: 127, min: 0, max: 127 }],
};

export function NodeSettings({ node }: { node: EngineNode }) {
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
  if (!schema && node.type !== 'channel.map') return null;
  return <form className="prop-section node-settings" aria-label="Node settings" onSubmit={(e) => {
    e.preventDefault();
    if (source !== base && dirty) { setError('Settings changed elsewhere. Reload before applying this draft.'); return; }
    try {
      const numeric = (value: unknown) => { if (String(value).trim() === '' || !Number.isFinite(Number(value))) throw new Error('Enter a finite value in each numeric field.'); return Number(value); };
      const settings = { ...data };
      for (const f of schema ?? []) if (!f.choices) settings[f.key] = numeric(data[f.key] ?? f.default);
      if (node.type === 'channel.map') settings.channels = channels.split(',').map(numeric);
      setPending(true);
      void useEditor.getState().setNodeData(node.id, settings, base).then((ok) => {
        if (ok) { const saved = useEditor.getState().document?.nodes.find((n) => n.id === node.id)?.data ?? settings; setData(saved); setBase(JSON.stringify(saved)); setChannels((Array.isArray(saved.channels) ? saved.channels : [0]).join(', ')); setError(''); }
        else setError(useEditor.getState().lastError ?? 'Invalid settings.');
      }).finally(() => setPending(false));
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  }}>
    <fieldset disabled={pending}>
    <div className="section-title">Settings</div>
    {schema?.map((f) => <label key={f.key}>{f.label}{f.choices ? <select aria-label={f.label} value={String(data[f.key] ?? f.default)} onChange={(e) => put(f.key, e.target.value)}>{f.choices.map((c) => <option key={c}>{c}</option>)}</select> : <input aria-label={f.label} type="number" min={f.min} max={f.max} step={1} value={String(data[f.key] ?? f.default)} onChange={(e) => put(f.key, e.target.value)} required />}</label>)}
    {node.type === 'channel.map' && <label>Source channels (0–31)<input aria-label="Source channels" value={channels} onChange={(e) => setChannels(e.target.value)} /><span>Comma-separated; repeat a channel to duplicate it.</span></label>}
    <div className="selection-actions"><button className="tiny" type="submit" disabled={!dirty}>Apply settings</button>{dirty && <button className="tiny" type="button" onClick={() => { setData(JSON.parse(source)); setBase(source); setChannels(channelSource); setError(''); }}>Reload settings</button>}</div>
    {error && <p className="prop-error" role="alert">{error}</p>}
    </fieldset>
  </form>;
}

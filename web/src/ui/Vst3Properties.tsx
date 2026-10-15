import { useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';
import { vst3Controls, type Vst3Catalog, type Vst3Description } from '../editor/vst3';
import { Vst3EditorDialog } from './Vst3EditorDialog';

export function Vst3Properties({ node }: { node: EngineNode }) {
  const editorAvailable = useEditor(s => s.connected && s.nativeVst3EditorAvailable);
  const [catalog, setCatalog] = useState<Vst3Catalog>();
  const [description, setDescription] = useState<Vst3Description>();
  const [selected, setSelected] = useState('');
  const [parameter, setParameter] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const popup = useRef<Window | null>(null);
  const openWindow = () => {
    setError('');
    if (popup.current && !popup.current.closed) { popup.current.focus(); return; }
    const url = new URL(location.href);
    url.search = ''; url.hash = '';
    url.searchParams.set('vst3Editor', node.id);
    url.searchParams.set('pluginName', String(node.data.pluginName ?? node.name ?? 'VST3 plugin'));
    url.searchParams.set('wsUrl', useEditor.getState().wsUrl ?? '');
    // Keep this synchronous with the click so browsers can allow the popup.
    popup.current = window.open(url.href, `sqrctl-vst3-${encodeURIComponent(`${useEditor.getState().wsUrl}/${node.id}`)}`, 'popup,width=820,height=640,resizable=yes,scrollbars=yes');
    if (!popup.current) setError('The browser blocked the plugin window. Allow pop-ups for this site, or use Open plugin UI.');
  };
  const configured = typeof node.data.plugin === 'string' && !!node.data.plugin;
  const controls = vst3Controls(node.data);
  const available = description?.controls.filter(c => !controls.some(p => p.id === c.id)) ?? [];
  const run = async (work: () => Promise<void>) => {
    setPending(true); setError('');
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(false); }
  };
  const save = async (data: Record<string, unknown>) => {
    if (!await useEditor.getState().setNodeData(node.id, data, JSON.stringify(node.data)))
      throw new Error(useEditor.getState().lastError ?? 'Could not update plugin.');
  };
  return <section className="prop-section" aria-label="VST3 plugin">
    <div className="section-title">VST3 plugin</div>
    <fieldset disabled={pending}>
      {!configured ? <>
        <button onClick={() => void run(async () => { setCatalog(await useEditor.getState().listVst3()); })}>Find installed plugins</button>
        {catalog && <>
          <label>Plugin<select aria-label="VST3 plugin" value={selected} onChange={e => setSelected(e.target.value)}>
            <option value="">Select a plugin…</option>
            {catalog.plugins.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          {!catalog.plugins.length && <p>No plugins found. Install a VST3 plugin on the server or set SQRCTL_VST3_PATH before starting it.</p>}
          <button disabled={!selected} onClick={() => void run(async () => {
            const plugin = await useEditor.getState().describeVst3(selected);
            await save({ ...node.data, plugin: plugin.id, pluginName: plugin.name, stateHex: plugin.stateHex ?? '', controls: plugin.controls.slice(0, 16) });
            setDescription(plugin);
          })}>Load plugin</button>
          {catalog.errors.map((e, i) => <p className="prop-error" key={i}>{e.module}: {e.error}</p>)}
        </>}
        <p>Connect audio to In for effects, or MIDI for instruments. An empty VST3 node passes audio through.</p>
      </> : <>
        <p>{String(node.data.pluginName ?? node.data.plugin)}</p>
        {editorAvailable && <div className="vst3-editor-actions">
          <button onClick={() => setEditorOpen(true)}>Open plugin UI</button>
          <button onClick={openWindow}>Open UI in new window</button>
        </div>}
        <p>Parameter values use 0–1. Connect automation to their ports. Settings are saved with the patch.</p>
        {!description && <button onClick={() => void run(async () => setDescription(await useEditor.getState().describeVst3(String(node.data.plugin))))}>Show available parameters</button>}
        {description && <p>Plugin latency: {description.latencySamples} samples (uncompensated).</p>}
        {available.length > 0 && controls.length < 128 && <>
          <label>Add parameter<select aria-label="VST3 parameter" value={parameter} onChange={e => setParameter(e.target.value)}>
            <option value="">Select a parameter…</option>
            {available.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <button disabled={!parameter} onClick={() => void run(async () => {
            const control = available.find(p => String(p.id) === parameter);
            const saved = (node.data.parameterValues as Record<string, number> | undefined)?.[parameter];
            if (control) await save({ ...node.data, controls: [...controls, { ...control, default: saved ?? control.default }] });
            setParameter('');
          })}>Expose parameter</button>
        </>}
      </>}
    </fieldset>
    {pending && <p role="status">Loading plugin…</p>}
    {error && <p className="prop-error" role="alert">{error}</p>}
    {editorOpen && <Vst3EditorDialog nodeId={node.id} name={String(node.data.pluginName ?? node.name ?? 'VST3 plugin')} onClose={() => setEditorOpen(false)} />}
  </section>;
}

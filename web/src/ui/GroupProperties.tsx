import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import { editorMetadata } from '../editor/parameters';
import { isGroupType } from '../editor/ports';
import { moveError } from '../editor/groupEditing';
import type { EngineNode } from '../editor/types';

export function PortProperties({ node }: { node: EngineNode }) {
  const [port, setPort] = useState(String(node.data.port));
  const [kind, setKind] = useState<'signal' | 'midi'>(node.data.kind === 'midi' ? 'midi' : 'signal');
  const values = JSON.stringify(node.parameters.default ?? [0]);
  const [defaults, setDefaults] = useState((node.parameters.default ?? [0]).join(', '));
  const [error, setError] = useState('');
  useEffect(() => { setPort(String(node.data.port)); setKind(node.data.kind === 'midi' ? 'midi' : 'signal'); setDefaults((JSON.parse(values) as number[]).join(', ')); }, [node.id, node.data.port, node.data.kind, values]);
  return <form className="prop-section" aria-label="Group port settings" onSubmit={(e) => {
    e.preventDefault();
    const parsed = defaults.split(',').map((v) => v.trim() ? Number(v) : NaN);
    if (kind === 'signal' && (parsed.length > 32 || parsed.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e9))) { setError('Enter 1–32 finite channel values separated by commas.'); return; }
    void useEditor.getState().editGroupPort(node.id, port, kind, parsed).then((ok) => setError(ok ? '' : useEditor.getState().lastError ?? 'Could not update port.'));
  }}>
    <div className="section-title">Group interface</div>
    <label>Port ID<input aria-label="Port ID" value={port} onChange={(e) => setPort(e.target.value)} /></label>
    <label>Type<select aria-label="Port type" value={kind} onChange={(e) => setKind(e.target.value as 'signal' | 'midi')}><option value="signal">Signal</option><option value="midi">MIDI</option></select></label>
    {node.type === 'group.input' && kind === 'signal' && <label>Default per channel<input aria-label="Port defaults" value={defaults} onChange={(e) => setDefaults(e.target.value)} /></label>}
    <button className="tiny" type="submit">Apply port</button>
    {error && <p className="prop-error" role="alert">{error}</p>}
  </form>;
}

export function GroupInterface({ node }: { node: EngineNode }) {
  const document = useEditor((s) => s.document)!;
  const ports = document.nodes.filter((n) => n.parent === node.id && ['group.input', 'group.output'].includes(n.type)).sort((a, b) => Number(editorMetadata(a).portOrder ?? 0) - Number(editorMetadata(b).portOrder ?? 0) || a.id.localeCompare(b.id));
  return <div className="prop-section">
    <div className="section-title">Inputs and outputs</div>
    {ports.map((port) => <div className="port-list-row" key={port.id}>
      <button className="tiny port-name" onClick={() => { useEditor.getState().navigateToGroup(node.id); useEditor.getState().select(port.id); }}>{port.type === 'group.input' ? '→' : '←'} {String(port.data.port)} · {port.data.kind === 'midi' ? 'MIDI' : 'Signal'}</button>
      <button className="tiny" aria-label={`Move ${port.data.port} up`} onClick={() => void useEditor.getState().reorderPort(port.id, -1)}>↑</button>
      <button className="tiny" aria-label={`Move ${port.data.port} down`} onClick={() => void useEditor.getState().reorderPort(port.id, 1)}>↓</button>
    </div>)}
    <div className="selection-actions">
      <button className="tiny" onClick={() => void useEditor.getState().createNode('group.input', [-340, ports.length * 110], node.id)}>Add input</button>
      <button className="tiny" onClick={() => void useEditor.getState().createNode('group.output', [760, ports.length * 110], node.id)}>Add output</button>
      <button className="tiny" onClick={() => void useEditor.getState().createNode('group.input', [-340, ports.length * 110], node.id, 'midi')}>Add MIDI input</button>
      <button className="tiny" onClick={() => void useEditor.getState().createNode('group.output', [760, ports.length * 110], node.id, 'midi')}>Add MIDI output</button>
      {node.type === 'group' && <button className="tiny" onClick={() => void useEditor.getState().ungroup(node.id)}>Ungroup</button>}
    </div>
  </div>;
}

export function MoveSelection({ ids }: { ids: string[] }) {
  const document = useEditor((s) => s.document)!;
  const [destination, setDestination] = useState('');
  const current = document.nodes.find((n) => n.id === ids[0])?.parent;
  const choices = document.nodes.filter((n) => isGroupType(n.type) && n.id !== current && !moveError(document, ids, n.id));
  return choices.length > 0 ? <div className="prop-section">
    <label>Move selection into<select aria-label="Move destination" value={destination} onChange={(e) => setDestination(e.target.value)}>
      <option value="">Choose a group…</option>
      {choices.map((n) => <option key={n.id} value={n.id}>{n.id === 'root' ? 'Root' : `${n.name || n.type} (${n.id.slice(-6)})`}</option>)}
    </select></label>
    <button className="tiny" disabled={!choices.some((n) => n.id === destination)} onClick={() => void useEditor.getState().moveSelection(ids, destination)}>Move nodes</button>
  </div> : null;
}

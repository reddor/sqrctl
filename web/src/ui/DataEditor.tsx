import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';

export function DataEditor({ node }: { node: EngineNode }) {
  const source = JSON.stringify(node.data, null, 2);
  const [base, setBase] = useState(source);
  const [text, setText] = useState(source);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const dirty = text !== base;
  useEffect(() => { if (!dirty) { setText(source); setBase(source); } }, [source, dirty]);
  const conflict = dirty && source !== base;
  const apply = async () => {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('Data must be a JSON object.');
      setPending(true); setError('');
      if (await useEditor.getState().setNodeData(node.id, parsed)) {
        const saved = JSON.stringify(useEditor.getState().document?.nodes.find((n) => n.id === node.id)?.data ?? parsed, null, 2);
        setText(saved); setBase(saved);
      } else setError(useEditor.getState().lastError ?? 'Could not apply settings.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(false); }
  };
  return <div className="prop-section">
    <div className="section-title">Data ({node.type}){dirty && ' · unapplied'}</div>
    <textarea aria-label="Node data JSON" rows={10} value={text} disabled={pending} onChange={(e) => setText(e.target.value)} />
    {conflict && <p className="prop-error">Settings changed while you were editing. Your draft is preserved. Reload the settings or apply your draft.</p>}
    <div className="selection-actions">
      <button className="tiny" disabled={pending || !dirty} onClick={() => void apply()}>Apply data</button>
      {dirty && <button className="tiny" onClick={() => { setText(source); setBase(source); setError(''); }}>Reload settings</button>}
    </div>
    {error && <div className="prop-error" role="alert">{error}</div>}
  </div>;
}

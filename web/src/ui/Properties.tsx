import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import { categoryOf } from './nodeColors';

// Full editor for the selected node: name, signal parameters (per-channel), and
// the raw `data` block for node types with operator settings.
export function Properties() {
  const selected = useEditor((s) => s.selected);
  const document = useEditor((s) => s.document);
  const types = useEditor((s) => s.types);
  const setParameter = useEditor((s) => s.setParameter);
  const setNodeData = useEditor((s) => s.setNodeData);
  const renameNode = useEditor((s) => s.renameNode);
  const deleteNode = useEditor((s) => s.deleteNode);
  const select = useEditor((s) => s.select);

  const node = document?.nodes.find((n) => n.id === selected);
  const descriptor = node ? types.get(node.type) : undefined;
  const [dataText, setDataText] = useState('');

  // Reset the data editor whenever the selection or its data changes.
  useEffect(() => {
    setDataText(JSON.stringify(node?.data ?? {}, null, 2));
  }, [node?.id, node?.data]);

  if (!node) {
    return (
      <div className="panel properties">
        <h3>Properties</h3>
        <div className="empty">Select a node to edit its parameters.</div>
      </div>
    );
  }

  const category = categoryOf(node.type);

  const applyData = () => {
    try {
      const parsed = JSON.parse(dataText);
      void setNodeData(node.id, parsed);
    } catch (error) {
      console.error('Invalid data JSON', error);
    }
  };

  return (
    <div className="panel properties">
      <h3>Properties</h3>

      <div className="prop-row">
        <span className="label">Name</span>
        <input
          value={node.name}
          placeholder={node.type}
          onChange={(e) => void renameNode(node.id, e.target.value)}
        />
      </div>

      <div className="prop-row">
        <span className="label">Type</span>
        <span className="badge" style={{ background: `${category.color}22`, color: category.color }}>
          {node.type}
        </span>
        <span className="badge">{node.parent === 'root' ? 'root' : `→ ${node.parent}`}</span>
      </div>

      {descriptor?.inputs.some((p) => p.kind === 'signal') && (
        <div className="prop-section">
          <div className="section-title">Parameters</div>
          {descriptor.inputs
            .filter((p) => p.kind === 'signal')
            .map((port) => {
              const values = node.parameters[port.id] ?? port.default ?? [0];
              return (
                <div key={port.id} style={{ marginBottom: 8 }}>
                  <label>{port.id}</label>
                  {values.map((v, i) => (
                    <div className="prop-row" key={i}>
                      {values.length > 1 && <span className="label">ch{i}</span>}
                      <input
                        type="number"
                        step="any"
                        value={Number(v.toFixed(5))}
                        onChange={(e) => {
                          const next = values.slice();
                          next[i] = parseFloat(e.target.value) || 0;
                          void setParameter(node.id, port.id, next);
                        }}
                      />
                    </div>
                  ))}
                </div>
              );
            })}
        </div>
      )}

      <div className="prop-section">
        <div className="section-title">Data ({node.type})</div>
        <textarea
          style={{ width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
          rows={10}
          value={dataText}
          onChange={(e) => setDataText(e.target.value)}
        />
        <button className="tiny" style={{ marginTop: 6 }} onClick={applyData}>
          Apply data
        </button>
      </div>

      <div className="prop-section" style={{ display: 'flex', gap: 8 }}>
        <button
          className="danger"
          onClick={() => {
            void deleteNode(node.id);
            select(null);
          }}
        >
          Delete node
        </button>
      </div>
    </div>
  );
}

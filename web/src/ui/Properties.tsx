import { useEffect, useState } from 'react';
import { useEditor } from '../editor/store';
import { categoryOf } from './nodeColors';
import { descriptorFor, isGroupType } from '../editor/ports';
import { groupingError } from '../editor/actions';
import { ParameterNumber, ParameterSliders, SliderSettings } from './ParameterControl';

// Full editor for the selected node: name, signal parameters (per-channel), and
// the raw `data` block for node types with operator settings.
export function Properties() {
  const selected = useEditor((s) => s.selected);
  const selectedIds = useEditor((s) => s.selectedIds);
  const document = useEditor((s) => s.document);
  const types = useEditor((s) => s.types);
  const setParameter = useEditor((s) => s.setParameter);
  const setNodeData = useEditor((s) => s.setNodeData);
  const renameNode = useEditor((s) => s.renameNode);
  const deleteNode = useEditor((s) => s.deleteNode);

  const node = document?.nodes.find((n) => n.id === selected);
  const descriptor = node && document ? descriptorFor(document, node, types) : undefined;
  const [dataText, setDataText] = useState('');
  const [dataError, setDataError] = useState('');

  // Reset the data editor whenever the selection or its data changes.
  useEffect(() => {
    setDataText(JSON.stringify(node?.data ?? {}, null, 2));
  }, [node?.id, node?.data]);

  if (selectedIds.length > 1 && document) {
    const reason = groupingError(document, selectedIds);
    return <div className="panel properties">
      <h3>{selectedIds.length} nodes selected</h3>
      <p>Group these nodes to create inputs and outputs for crossing wires.</p>
      <div className="selection-actions">
        <button disabled={!!reason} title={reason ?? 'Ctrl/Cmd G'} onClick={() => void useEditor.getState().groupSelection(selectedIds)}>Group selection</button>
        <button onClick={() => useEditor.getState().copySelection(selectedIds)}>Copy selection</button>
        <button className="danger" onClick={() => void useEditor.getState().deleteSelection(selectedIds)}>Delete selection</button>
      </div>
      {reason && <p className="muted">{reason}</p>}
    </div>;
  }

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
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('Data must be a JSON object.');
      setDataError('');
      void setNodeData(node.id, parsed);
    } catch (error) {
      setDataError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="panel properties">
      <h3>Properties</h3>

      {isGroupType(node.type) && <button className="open-group-property" onClick={() => useEditor.getState().navigateToGroup(node.id)}>
        Open {node.type} →
      </button>}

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
                  {document?.connections.some((e) => e.to === node.id && e.input === port.id)
                    ? <p className="muted">Connected · stored default below</p>
                    : <ParameterSliders node={node} port={port} />}
                  {values.map((v, i) => (
                    <div className="prop-row" key={i}>
                      {values.length > 1 && <span className="label">ch{i}</span>}
                      <ParameterNumber
                        value={v} label={`${port.id} value${values.length > 1 ? ` channel ${i + 1}` : ''}`}
                        onCommit={(value) => {
                          const next = values.slice();
                          next[i] = value;
                          void setParameter(node.id, port.id, next);
                        }}
                      />
                    </div>
                  ))}
                  <SliderSettings node={node} port={port} />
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
        {dataError && <div className="prop-error" role="alert">{dataError}</div>}
      </div>

      <div className="prop-section" style={{ display: 'flex', gap: 8 }}>
        <button
          className="danger"
          onClick={() => {
            void deleteNode(node.id);
          }}
        >
          Delete node
        </button>
      </div>
    </div>
  );
}

import { useEditor } from '../editor/store';
import { categoryOf } from './nodeColors';
import { descriptorFor, isGroupType } from '../editor/ports';
import { groupingError } from '../editor/actions';
import { ParameterNumber, ParameterSliders, SliderSettings } from './ParameterControl';
import { DataEditor } from './DataEditor';
import { GroupInterface, PortProperties, MoveSelection } from './GroupProperties';
import { NodeSettings } from './NodeSettings';
import { Keyboard } from './Keyboard';

// Full editor for the selected node: name, signal parameters (per-channel), and
// the raw `data` block for node types with operator settings.
export function Properties() {
  const selected = useEditor((s) => s.selected);
  const selectedIds = useEditor((s) => s.selectedIds);
  const document = useEditor((s) => s.document);
  const types = useEditor((s) => s.types);
  const setParameter = useEditor((s) => s.setParameter);
  const renameNode = useEditor((s) => s.renameNode);
  const deleteNode = useEditor((s) => s.deleteNode);

  const node = document?.nodes.find((n) => n.id === selected);
  const descriptor = node && document ? descriptorFor(document, node, types) : undefined;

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
      <MoveSelection ids={selectedIds} />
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
          onFocus={() => useEditor.getState().beginGesture()}
          onBlur={() => useEditor.getState().endGesture()}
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

      {isGroupType(node.type) && <GroupInterface node={node} />}
      {isGroupType(node.type) && node.id !== 'root' && <button className="open-group-property" disabled={!useEditor.getState().connected || !useEditor.getState().presetsSupported} onClick={() => useEditor.getState().requestPresetSave(node.id)}>Save as preset…</button>}
      <NodeSettings key={`settings-${node.id}`} node={node} />
      {node.type === 'midi.input' && <Keyboard key={`keyboard-${node.id}`} node={node} />}
      {['group.input', 'group.output'].includes(node.type) && <PortProperties key={`port-${node.id}`} node={node} />}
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
                  {node.parent !== 'root' && !['group.input', 'group.output'].includes(node.type) && !document?.connections.some((e) => e.to === node.id && e.input === port.id) && <button className="tiny" onClick={() => void useEditor.getState().exposeParameter(node.id, port.id)}>Expose {port.id} on group</button>}
                </div>
              );
            })}
        </div>
      )}

      <DataEditor key={`data-${node.id}`} node={node} />
      <MoveSelection ids={selectedIds} />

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

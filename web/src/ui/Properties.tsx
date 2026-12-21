import { isPattern } from '../editor/patterns';
import { useEditor } from '../editor/store';
import { categoryOf } from './nodeColors';
import { descriptorFor, isGroupType } from '../editor/ports';
import { groupingError } from '../editor/actions';
import { ParameterNumber, ParameterSliders, SliderSettings } from './ParameterControl';
import { DataEditor } from './DataEditor';
import { GroupInterface, PortProperties, MoveSelection } from './GroupProperties';
import { NodeSettings } from './NodeSettings';
import { WavetableEditor } from './WavetableEditor';
import { SamplerEditor } from './SamplerEditor';
import { WaveProperties } from './WaveEditor';
import { Vst3Properties } from './Vst3Properties';
import { MidiProperties } from './MidiProperties';
import { OscOutputProperties } from './OscOutputProperties';
import { ConnectionInspector } from './ConnectionInspector';
import { MixerRouting } from './Mixer';
import { channelName, mixerControlIsMono, mixerName } from '../editor/mixer';

// Full editor for the selected node: name, signal parameters (per-channel), and
// the raw `data` block for node types with operator settings.
export function Properties({ onLocate }: { onLocate: (id: string) => void }) {
  const group = useEditor(s => s.currentGroup);
  const selected = useEditor((s) => s.selected);
  const selectedConnection = useEditor((s) => s.selectedConnection);
  const selectedIds = useEditor((s) => s.selectedIds);
  const document = useEditor((s) => s.document);
  const types = useEditor((s) => s.types);
  const setParameter = useEditor((s) => s.setParameter);
  const renameNode = useEditor((s) => s.renameNode);
  const deleteNode = useEditor((s) => s.deleteNode);

  const node = document?.nodes.find((n) => n.id === selected);
  const descriptor = node && document ? descriptorFor(document, node, types) : undefined;

  if (selectedConnection && document?.connections.some((c) => c.id === selectedConnection))
    return <div className="panel properties"><ConnectionInspector key={selectedConnection} id={selectedConnection} document={document} /></div>;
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
    const siblings = document?.nodes.filter(n => n.parent === group && n.id !== group)
      .map(item => ({ item, name: item.type.startsWith('mixer.') ? mixerName(document, item) : item.name || item.type }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) ?? [];
    return (
      <div key="overview" className="panel properties">
        <h3>Properties</h3>
        <p className="muted">{siblings.length
          ? 'Choose a node below to locate it and edit its settings. Select a wire on the canvas to inspect its signal.'
          : 'Add a node from the library to edit its settings.'}</p>
        {siblings.length > 0 && <div className="node-directory" role="group" aria-label="Nodes in this group">
          {siblings.map(({ item, name }) => (
            <button key={item.id} aria-label={`Locate ${name}`} aria-description={item.type} title={`${name} · ${item.type}`} onClick={() => onLocate(item.id)}>
              <span className="directory-color" style={{ background: categoryOf(item.type).color }} />
              <span className="directory-name">{name}</span>
              <span className="muted">{name === item.type ? categoryOf(item.type).name : item.type}</span>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
            </button>
          ))}
        </div>}
      </div>
    );
  }

  const category = categoryOf(node.type);
  const emptyBank = Array.isArray(node.data.patterns) && !node.data.patterns.length;


  return (
    <div key={node.id} className="panel properties">
      <div className="properties-heading"><span className="category-dot" style={{ background: category.color }} /><div><h3>{node.name || (node.type === 'sample' ? 'Sampler' : node.type)}</h3><span className="muted">{node.type}</span></div></div>

      {isGroupType(node.type) && <button className="open-group-property" onClick={() => useEditor.getState().navigateToGroup(node.id)}>
        Open {node.type} →
      </button>}

      <div className="prop-row">
        <span className="label">Name</span>
        <input
          value={node.name}
          aria-label="Node name"
          placeholder={node.type.startsWith('mixer.') && document ? mixerName(document, { ...node, name: '' })
            : node.type === 'sequencer' && document ? channelName(document, { ...node, name: '' }) || node.type : node.type}
          onFocus={() => useEditor.getState().beginGesture()}
          onBlur={() => useEditor.getState().endGesture()}
          onChange={(e) => void renameNode(node.id, e.target.value)}
        />
      </div>

      <p className="muted">Inside {document?.nodes.find((n) => n.id === node.parent)?.name || (node.parent === 'root' ? 'Root' : document?.nodes.find((n) => n.id === node.parent)?.type)}</p>

      {node.type === 'feedback' && <p className="muted">Outputs its input 32 samples later (about 0.67 ms at 48 kHz), allowing a wire to loop back. For audible echoes, put a delay in the loop and a gain below 1 on the return. Try the Feedback delay preset; double-click its group to inspect the wiring. Set Channels to match the loop’s signal width.</p>}
      {node.type === 'delay' && <p className="muted">Seconds sets the echo time (up to 2 seconds). Feedback adds internal repeats. When building an external loop with a feedback node, set this internal feedback to 0.</p>}

      {isGroupType(node.type) && <GroupInterface node={node} />}
      {isGroupType(node.type) && node.id !== 'root' && <button className="open-group-property" disabled={!useEditor.getState().connected || !useEditor.getState().presetsSupported} onClick={() => useEditor.getState().requestPresetSave(node.id)}>Save as preset…</button>}
      <NodeSettings key={`settings-${node.id}`} node={node} />
      {node.type === 'sample' && <SamplerEditor node={node} onLocate={onLocate} />}
      {node.type === 'sequencer.wave' && <WaveProperties node={node} />}
      {node.type === 'vst3' && <Vst3Properties key={`vst3-${node.id}-${String(node.data.plugin ?? '')}`} node={node} />}
      {node.type === 'oscillator.wavetable' && <WavetableEditor key={`wavetable-${node.id}`} node={node} />}
      {node.type === 'adsr.curved' && <p className="muted">Each curve runs from −1 (fast initial movement) to +1 (slow initial movement). Zero is linear. Attack, decay and release keep their set durations.</p>}
      <MixerRouting node={node} />
      {node.type === 'noise.dust' && <p className="muted">Density is the average number of random impulses per second. Bipolar impulses excite rattles, resonators and impact textures.</p>}
      {node.type === 'envelope.percussive' && <p className="muted">A positive trigger edge starts a complete attack and decay. Timing and curves are captured at the trigger; short notes leave the hit ringing. Retriggers start from the current level.</p>}
      {node.type === 'resonator.string.stiff' && <p className="muted">Stiffness stretches upper partials while compensating fundamental tuning. Pickup changes harmonic cancellations from near the bridge (0.02) toward the middle (0.5). Feed external excitation for struck or sustained textures.</p>}
      {isPattern(node.type) && <div className="prop-section">
        <button className="open-group-property" onClick={() => useEditor.getState().openPattern(node.id)}>
          {emptyBank ? 'Open Live' : node.type === 'automation' ? 'Open automation editor' : node.type === 'sequencer.speech' ? 'Open speech editor' : 'Open piano roll editor'} ↗
        </button>
        <p className="muted">{emptyBank ? 'Double-click an empty Live slot to create your first pattern.'
          : `Double-click the node to edit its ${node.type === 'automation' ? 'curve' : node.type === 'sequencer.speech' ? 'piano roll and shared lyrics' : 'notes'}. Changes sync live while you edit.`}</p>
      </div>}
      {['midi.input', 'midi.output'].includes(node.type) && <MidiProperties key={`midi-${node.id}`} node={node} />}
      {node.type === 'osc.output' && <OscOutputProperties key={`osc-${node.id}`} node={node} />}
      {['group.input', 'group.output'].includes(node.type) && <PortProperties key={`port-${node.id}`} node={node} />}
      {descriptor?.inputs.some((p) => p.kind === 'signal') && (
        <div className="prop-section">
          <div className="section-title">Parameters</div>
          {!['osc.output', 'sample'].includes(node.type) && <p className="muted stereo-hint">Ctrl: left · Alt: right · Drag: both<br />Ctrl+Alt-click: mono (keeps left)</p>}
          {descriptor.inputs
            .filter((p) => p.kind === 'signal')
            .map((port) => {
              const values = node.parameters[port.id] ?? port.default ?? [0];
              return (
                <div key={`${node.id}/${port.id}`} className="parameter-card">
                  <div className="section-heading"><h4>{port.label ?? port.id}</h4>{node.type === 'osc.output' && port.id === 'value' ?
                    <select aria-label="OSC value arguments" title="Stored arguments; a connected signal supplies its own channel count" value={values.length}
                      onChange={event => void setParameter(node.id, port.id, Array.from({ length: Number(event.target.value) }, (_, i) => values[i] ?? 0))}>
                      {Array.from({ length: 32 }, (_, i) => <option key={i} value={i + 1}>{i + 1} {i ? 'arguments' : 'argument'}</option>)}
                    </select> : values.length <= 2 && (node.type !== 'sample' || values.length === 2) && !(node.type === 'master' && port.id === 'bpm') && !mixerControlIsMono(node, port.id) && !(node.type === 'vst3' && port.id !== 'in') && node.type !== 'osc.output' ? <button className="tiny" title={values.length === 1 ? 'Duplicate mono value into left and right channels' : 'Return to mono, keeping the left value'} onClick={() => void setParameter(node.id, port.id, values.length === 1 ? [values[0], values[0]] : [values[0]])}>{values.length === 1 ? 'Mono → Stereo' : 'Stereo → Mono'}</button> : <span className="badge">{values.length} channels</span>}</div>
                  {document?.connections.some((e) => e.to === node.id && e.input === port.id)
                    ? <p className="muted">Connected · stored default below</p>
                    : <ParameterSliders node={node} port={port} />}
                  {values.map((v, i) => (
                    <div className="prop-row" key={i}>
                      <span className="label">{node.type === 'osc.output' && port.id === 'value' ? `Arg ${i + 1}` : values.length === 2 ? i === 0 ? 'Left' : 'Right' : values.length > 1 ? `Channel ${i + 1}` : 'Value'}</span>
                      <ParameterNumber
                        value={v} label={`${port.label ?? port.id} value${values.length > 1 ? ` channel ${i + 1}` : ''}`}
                        onCommit={(value) => {
                          const next = values.slice();
                          next[i] = value;
                          void setParameter(node.id, port.id, next);
                        }}
                      />
                    </div>
                  ))}
                  <details className="property-details"><summary>Slider range</summary><SliderSettings node={node} port={port} /></details>
                  {node.parent !== 'root' && !['group.input', 'group.output'].includes(node.type) && !document?.connections.some((e) => e.to === node.id && e.input === port.id) && <button className="tiny" onClick={() => void useEditor.getState().exposeParameter(node.id, port.id)}>Expose {port.label ?? port.id} on group</button>}
                </div>
              );
            })}
        </div>
      )}

      <details className="property-details advanced-properties" key={`advanced-${node.id}`}><summary>Advanced settings</summary>
        {!['midi.input', 'midi.output'].includes(node.type) && <DataEditor key={`data-${node.id}`} node={node} />}
        {!['master', 'mixer.sum'].includes(node.type) && <MoveSelection ids={selectedIds} />}
        <p className="muted node-id">Node ID: {node.id}</p>
      </details>

      <div className="prop-section" style={{ display: 'flex', gap: 8 }}>
        <button
          className="danger"
          disabled={node.type === 'master' || node.type === 'mixer.sum'}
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

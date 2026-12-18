import { memo, useContext, useEffect, type ReactNode } from 'react';
import { WireHighlight } from './useGraphWires';
import { LockIcon } from './LayoutControls';
import { useEditor } from '../editor/store';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { categoryOf } from './nodeColors';
import { ParameterSliders } from './ParameterControl';
import type { SqrctlNodeData } from '../editor/graph';
import { NODE_HEADER_HEIGHT, portRowHeights, positionLocked } from '../editor/layout';
import { isPattern } from '../editor/patterns';
import { PatternPreview } from './PatternPreview';
import { Keyboard } from './Keyboard';
import { OscOutputBadge } from './OscOutputProperties';
import { SampleBadge } from './SamplerEditor';
import { WaveBadge } from './WaveEditor';

// Shared row geometry keeps ports aligned when a parameter expands to stereo.

// A single node in the graph. Inputs get a slider control; an input that is
// wired to a source has no control at all (its value comes from the connection).
// Handles are absolutely pinned to the node's left/right edge and distributed
// down the rows (via `top`) so every pin lands on the correct input/output
// instead of all stacking at the vertical centre.
const SqrctlNode = (props: NodeProps & { footer?: ReactNode }) => {
  const { data, selected, footer } = props;
  const { engineNode, descriptor, connectedInputs, isGroup, displayName: name, mixerDestination } = data as unknown as SqrctlNodeData;
  const wire = useContext(WireHighlight);
  const traceIn = wire?.target === props.id ? wire.targetHandle : undefined;
  const traceOut = wire?.source === props.id ? wire.sourceHandle : undefined;
  const updateInternals = useUpdateNodeInternals();

  const inputs = descriptor?.inputs ?? [];
  const outputs = descriptor?.outputs ?? [];
  const rows = Math.max(inputs.length, outputs.length);
  const heights = portRowHeights(engineNode, inputs, outputs, connectedInputs);
  const geometry = heights.join(',');
  useEffect(() => { updateInternals(engineNode.id); }, [engineNode.id, descriptor, geometry, updateInternals]);
  const rowCenter = (i: number) => NODE_HEADER_HEIGHT + heights.slice(0, i).reduce((sum, h) => sum + h, 0) + heights[i] / 2;
  const category = categoryOf(engineNode.type);

  return (
    <div className={`sqrctl-node${isGroup ? ' group-card' : ''}${selected ? ' selected' : ''}`} title={isGroup || isPattern(engineNode.type) ? 'Double-click to open' : undefined}>
      <div className={`head${isGroup ? ' group-title' : ''}`}>
        <span className="icon" style={{ background: category.color }} />
        <span className="name" title={name}>{name}</span>
        {name !== engineNode.type && <span className="kind" title={engineNode.type}>{engineNode.type}</span>}
        {positionLocked(engineNode) && <button className="node-lock nodrag nopan" title="Unlock position"
          aria-label={`Unlock position of ${name}`} onDoubleClick={e => e.stopPropagation()}
          onClick={e => { e.stopPropagation(); void useEditor.getState().lockPositions([engineNode.id], false); }}>
          <LockIcon />
        </button>}
      </div>

      <div className="body">
        {Array.from({ length: rows }).map((_, i) => {
          const input = inputs[i];
          const output = outputs[i];
          return (
            <div className="row" key={i} style={{ height: heights[i] }}>
              {input && (
                <div className="cell in">
                  <Handle
                    id={input.id}
                    type="target"
                    position={Position.Left}
                    className={`handle ${input.kind}${traceIn === input.id ? ' traced' : ''}`}
                    title={`${input.label ?? input.id} · ${input.kind} input`}
                    style={{ top: rowCenter(i) }}
                  />
                  <span className="label" title={input.label ?? input.id}>{engineNode.type === 'master' && input.id === 'audio' ? 'audio out' : input.label ?? input.id}</span>
                  {connectedInputs.has(input.id) ? <span className="linked" title="Connected to a source">↗</span> : input.kind === 'signal' ? <ParameterSliders node={engineNode} port={input} /> : <span className="value">midi</span>}
                </div>
              )}
              {output && (
                <div className="cell out">
                  <span className="label">{output.id}</span>
                  <Handle
                    id={output.id}
                    type="source"
                    position={Position.Right}
                    className={`handle ${output.kind}${traceOut === output.id ? ' traced' : ''}`}
                    title={`${output.id} · ${output.kind} output`}
                    style={{ top: rowCenter(i) }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {['midi.input', 'midi.output'].includes(engineNode.type) && <div className="node-device-status" title="Select this node to choose its MIDI device"><span className={`device-dot ${engineNode.data.available ? 'online' : ''}`} />{String(engineNode.data.deviceName ?? 'Choose MIDI device')}{engineNode.data.provider === 'native' && <span className="badge">Server</span>}</div>}
      {isPattern(engineNode.type) && <PatternPreview node={engineNode} />}
      {engineNode.type === 'sample' && <SampleBadge node={engineNode} />}
      {engineNode.type === 'sequencer.wave' && <WaveBadge node={engineNode} />}
      {engineNode.type === 'osc.output' && <OscOutputBadge node={engineNode} />}
      {engineNode.type === 'midi.input' && <Keyboard node={engineNode} />}
      {footer}
      {mixerDestination !== undefined && <div className="node-mixer-route">→ {mixerDestination}</div>}
    </div>
  );
};

export default memo(SqrctlNode);

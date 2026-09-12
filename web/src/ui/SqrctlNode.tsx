import { memo, useCallback } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { categoryOf } from './nodeColors';
import { useEditor } from '../editor/store';
import type { SqrctlNodeData } from '../editor/graph';

// Fixed row geometry so the absolutely-positioned handles line up with their
// rows: the header is HEADER_H tall, each port row ROW_H tall, so row i is
// vertically centred at HEADER_H + ROW_H * i + ROW_H / 2. The CSS mirrors this.
const HEADER_H = 34;
const ROW_H = 22;
const rowCenter = (i: number) => HEADER_H + ROW_H * i + ROW_H / 2;

// A single node in the graph. Inputs get a slider control; an input that is
// wired to a source has no control at all (its value comes from the connection).
// Handles are distributed down each edge so every pin lands on the right row.
// A single node in the graph. Inputs get a slider control; an input that is
// wired to a source has no control at all (its value comes from the connection).
// Handles are absolutely pinned to the node's left/right edge and distributed
// down the rows (via `top`) so every pin lands on the correct input/output
// instead of all stacking at the vertical centre.
const SqrctlNode = (props: NodeProps) => {
  const { data, selected } = props;
  const { engineNode, descriptor, connectedInputs } = data as unknown as SqrctlNodeData;
  const setParameter = useEditor((s) => s.setParameter);

  const onParam = useCallback(
    (portId: string, values: number[]) => {
      void setParameter(engineNode.id, portId, values);
    },
    [setParameter, engineNode.id],
  );

  const inputs = descriptor?.inputs ?? [];
  const outputs = descriptor?.outputs ?? [];
  const rows = Math.max(inputs.length, outputs.length);
  const category = categoryOf(engineNode.type);

  return (
    <div className={`sqrctl-node${selected ? ' selected' : ''}`}>
      <div className="head">
        <span className="icon" style={{ background: category.color }} />
        <span className="name">{engineNode.name || engineNode.type}</span>
        <span className="kind">{engineNode.type}</span>
      </div>

      <div className="body">
        {Array.from({ length: rows }).map((_, i) => {
          const input = inputs[i];
          const output = outputs[i];
          return (
            <div className="row" key={i}>
              {input && (
                <div className="cell in">
                  <Handle
                    id={input.id}
                    type="target"
                    position={Position.Left}
                    className={`handle ${input.kind}`}
                    style={{ top: rowCenter(i) }}
                  />
                  <span className="label">{input.id}</span>
                  {renderInputControl(input, engineNode, connectedInputs.has(input.id), onParam)}
                </div>
              )}
              {output && (
                <div className="cell out">
                  <span className="label">{output.id}</span>
                  <Handle
                    id={output.id}
                    type="source"
                    position={Position.Right}
                    className={`handle ${output.kind}`}
                    style={{ top: rowCenter(i) }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// The control under an input label. A connected input gets NO control at all
// (just a marker); an unconnected signal input gets a slider; a midi input gets
// a small readout.
function renderInputControl(
  input: { id: string; kind: string; default?: number[] },
  node: { id: string; parameters: Record<string, number[]> },
  connected: boolean,
  onParam: (portId: string, values: number[]) => void,
) {
  if (connected) {
    return <span className="linked" title="Connected — set by a source node" />;
  }
  if (input.kind !== 'signal') {
    return <span className="value">{input.kind === 'midi' ? 'midi' : '—'}</span>;
  }
  const values = node.parameters[input.id] ?? input.default ?? [0];
  return (
    <>
      {values.map((v, c) => (
        <Slider
          key={c}
          value={v}
          label={values.length > 1 ? `ch${c}` : undefined}
          onChange={(nv) => {
            const next = values.slice();
            next[c] = nv;
            onParam(input.id, next);
          }}
        />
      ))}
    </>
  );
}

// A range slider for one channel of an input. The range is symmetric around the
// current value (at least ±1) so the knob never clips and its position reads
// sensibly; the exact number is shown alongside so precision is not lost.
function Slider({
  value,
  label,
  onChange,
}: {
  value: number;
  label?: string;
  onChange: (v: number) => void;
}) {
  const bound = Math.max(1, Math.abs(value));
  const lo = -bound;
  const hi = bound;
  return (
    <span className="slider-wrap">
      {label && <span className="chan">{label}</span>}
      <input
        className="slider"
        type="range"
        min={lo}
        max={hi}
        step="any"
        value={value}
        // Stop pointer events from starting a node drag while tuning a slider.
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (!Number.isNaN(v)) onChange(v);
        }}
      />
      <span className="value">{trimNum(value)}</span>
    </span>
  );
}

function trimNum(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2).replace(/\.?0+$/, '');
}

export default memo(SqrctlNode);

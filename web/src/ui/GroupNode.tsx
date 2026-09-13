import { memo, useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { categoryOf } from './nodeColors';
import type { SqrctlNodeData } from '../editor/graph';

// A group/instrument container. It is a large box; its member nodes are placed
// at absolute coordinates inside it (the editor does not use React Flow parent
// nesting, so children are independent nodes visually contained by this box).
// The box fills its wrapper (sized by the layout) so it renders as a container
// and can be selected by clicking any of its empty interior.
const GroupNode = (props: NodeProps) => {
  const { data, selected } = props;
  const { engineNode, descriptor } = data as unknown as SqrctlNodeData;
  const updateInternals = useUpdateNodeInternals();
  useEffect(() => { updateInternals(engineNode.id); }, [engineNode.id, descriptor, updateInternals]);
  const category = categoryOf(engineNode.type);
  return (
    <div
      className={`group-node${selected ? ' selected' : ''}`}
      style={
        selected
          ? { borderColor: category.color, boxShadow: `0 0 0 1px ${category.color}` }
          : undefined
      }
    >
      <div className="group-title" style={{ color: category.color }}>
        {engineNode.name || engineNode.type}
        <span className="badge" style={{ marginLeft: 6 }}>
          {engineNode.type}
        </span>
      </div>
      {descriptor?.inputs.map((port, i) => <div key={port.id} className="group-port input" style={{ top: 34 + i * 22 }}>
        <Handle id={port.id} type="target" position={Position.Left} className={`handle ${port.kind}`} />
        <span>{port.id}</span>
      </div>)}
      {descriptor?.outputs.map((port, i) => <div key={port.id} className="group-port output" style={{ top: 34 + i * 22 }}>
        <span>{port.id}</span>
        <Handle id={port.id} type="source" position={Position.Right} className={`handle ${port.kind}`} />
      </div>)}
    </div>
  );
};

export default memo(GroupNode);

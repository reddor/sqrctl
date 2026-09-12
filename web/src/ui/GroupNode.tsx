import { memo } from 'react';
import { type NodeProps } from '@xyflow/react';
import { categoryOf } from './nodeColors';
import type { SqrctlNodeData } from '../editor/graph';

// A group/instrument container. It is a large box; its member nodes are placed
// at absolute coordinates inside it (the editor does not use React Flow parent
// nesting, so children are independent nodes visually contained by this box).
// The box fills its wrapper (sized by the layout) so it renders as a container
// and can be selected by clicking any of its empty interior.
const GroupNode = (props: NodeProps) => {
  const { data, selected } = props;
  const { engineNode } = data as unknown as SqrctlNodeData;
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
    </div>
  );
};

export default memo(GroupNode);

import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { useEditor } from '../editor/store';
import type { SqrctlNodeData } from '../editor/graph';
import SqrctlNode from './SqrctlNode';

// A compact module exposes its external ports; its contents have their own canvas.
const GroupNode = (props: NodeProps) => {
  const { engineNode, childCount } = props.data as unknown as SqrctlNodeData;
  return <SqrctlNode {...props} footer={
    <div className="group-footer">
      <span>{childCount} {childCount === 1 ? 'node' : 'nodes'} inside</span>
      <button className="nodrag nopan" title="Double-click the node or press Enter to open"
        onClick={() => useEditor.getState().navigateToGroup(engineNode.id)}>
        Open {engineNode.type} <span aria-hidden="true">→</span>
      </button>
    </div>
  } />;
};

export default memo(GroupNode);

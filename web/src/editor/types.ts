// The serializable engine document and node-type registry as returned by the
// `snapshot` and `types` protocol methods. These mirror src/model.cpp and
// src/engine.cpp exactly.

export interface EngineNode {
  id: string;
  type: string;
  parent: string; // 'root' or another group/instrument id
  incarnation: string; // decimal string; JS-safe for large values
  parameters: Record<string, number[]>; // port id -> per-channel values
  data: Record<string, unknown>; // engine operator settings
  name: string;
  metadata: Record<string, unknown>; // arbitrary, frontend namespaced
}

export interface EngineEdge {
  id: string;
  from: string;
  output: string;
  to: string;
  input: string;
}

export interface EngineDocument {
  format: 1;
  revision: string;
  nextId: string;
  nodes: EngineNode[];
  connections: EngineEdge[];
  data: Record<string, unknown>;
}

// A port descriptor: id, kind (signal|midi), and default value vector (inputs).
export interface PortDescriptor {
  label?: string;
  id: string;
  kind: 'signal' | 'midi';
  default?: number[];
}

export interface NodeTypeDescriptor {
  type: string;
  version: number;
  inputs: PortDescriptor[];
  outputs: PortDescriptor[];
}

export interface HelloResult {
  presetFormats?: number[];
  library?: { id: string; name: string; writable: boolean };
  protocol: number;
  role: 'master' | 'slave';
  epoch: string;
  revision: string;
  limits: {
    channels: number; operators: number;
    requestBytes?: number; presetBytes?: number; probes?: number;
    nodes?: number; connections?: number; // Older engines
  };
}

export interface StatusResult {
  sequencing?: import('./sequencing').SequencingStatus;
  revision: string;
  activeRevision: string | null;
  frame: string | null;
  beat: number | null;
  tempo: number | null;
  playing: boolean | null;
  droppedEvents: number;
  synchronized: boolean;
}

// The editor's own persisted UI state, stored under this metadata namespace so
// it round-trips through snapshots and replication without any DSP meaning.
export const EDITOR_METADATA_KEY = 'org.example.editor';

export interface EditorMetadata {
  position?: [number, number];
  positionLocked?: boolean;
  sliders?: Record<string, SliderRange>;
  color?: string;
  collapsed?: boolean;
  [key: string]: unknown;
}

export interface SliderRange {
  min: number;
  max: number;
  step: number | 'any';
  scale?: 'linear' | 'logarithmic' | 'power';
}

// A transaction operation batch, matching the engine's `transaction` method.
export type Operation =
  | { op: 'node.create'; id?: string; type: string; parent?: string; parameters?: Record<string, number[]>; data?: Record<string, unknown>; name?: string; metadata?: Record<string, unknown> }
  | { op: 'node.delete'; id: string }
  | { op: 'node.move'; id: string; parent: string }
  | { op: 'node.rename'; id: string; name: string }
  | { op: 'node.data'; id: string; data: Record<string, unknown> }
  | { op: 'node.metadata.set'; id: string; key: string; value: unknown }
  | { op: 'node.metadata.delete'; id: string; key: string }
  | { op: 'parameter.set'; nodeId: string; portId: string; values: number[] }
  | { op: 'parameter.delete'; nodeId: string; portId: string }
  | { op: 'connect'; id?: string; from: string; output: string; to: string; input: string }
  | { op: 'disconnect'; id: string }
  | { op: 'document.data'; data: Record<string, unknown> };

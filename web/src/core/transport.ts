import type { Request, Response, Event } from './protocol';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error' | 'closed';
export interface SampleInfo { id: string; channels: number; frames: number; rate: number; bytes: number }
export type SoundPreview = { kind: 'load'; revision: string; operations: unknown[] }
  | { kind: 'original' | 'candidate' | 'cancel' };

// Optional browser audio control, including a WebSocket-connected follower. A live remote
// WebSocket server renders audio on the server side, so this is absent there.
export interface AudioControl {
  preview(action: SoundPreview): Promise<void>;
  start(opts?: { audible?: boolean }): Promise<void>;
  stop(): Promise<void>;
  setAudible(value: boolean): Promise<void>;
  // Live metering from the render worklet, when available.
  stats(): Promise<{ frames: number; peak: number; ready: boolean }>;
}

// A Transport is a pure message channel between the client and an engine that
// speaks the SQRCTL JSON protocol. Concrete transports differ only in how they
// move bytes (WebSocket vs. a bundled WASM control worker) and whether they can
// also drive local audio. Request correlation lives here; the client layer
// above never sees the wire.
export interface Transport {
  readonly kind: string;
  readonly status: ConnectionStatus;
  connect(): Promise<void>;
  // Send a request and resolve with the matching response message.
  request(req: Request): Promise<Response>;
  // Deliver engine-pushed events (subscriptions, runtime status, resync).
  onEvent(handler: (event: Event) => void): () => void;
  // Observe connection status transitions.
  onStatus(handler: (status: ConnectionStatus) => void): () => void;
  close(): Promise<void>;
  audio?: AudioControl;
  importSample?(file: Blob): Promise<SampleInfo>;
  restoreSample?(file: Blob): Promise<SampleInfo | undefined>;
  releaseSample?(id: string): Promise<boolean>;
}

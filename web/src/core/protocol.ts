// The SQRCTL control protocol. Both the local WASM/AudioWorklet engine and a
// remote WebSocket server speak exactly this JSON, so the client layer is
// transport-agnostic: it only cares about request/response correlation and
// event delivery, never about how the bytes move.

export type Method =
  | 'hello'
  | 'types'
  | 'vst3.list'
  | 'vst3.describe'
  | 'vst3.editor.open'
  | 'vst3.editor.frame'
  | 'vst3.editor.input'
  | 'vst3.editor.close'
  | 'snapshot'
  | 'status'
  | 'monitor.read'
  | 'osc.output.status'
  | 'plan'
  | 'transaction'
  | 'document.load'
  | 'subscribe'
  | 'unsubscribe'
  | 'parameter.schedule'
  | 'transport'
  | 'sequencer.launch'
  | 'sequencer.record'
  | 'sequencer.take'
  | 'device.register'
  | 'device.list'
  | 'device.unregister'
  | 'midi.send'
  | 'midi.note'
  | 'midi.control'
  | 'asset.put'
  | 'sample.upload'
  | 'preset.capture'
  | 'preset.validate'
  | 'preset.instantiate'
  | 'library.list'
  | 'library.samples'
  | 'library.save'
  | 'library.delete';

export interface Request {
  v: 1;
  kind: 'request';
  requestId: string;
  method: Method;
  params?: unknown;
  session?: string;
}

export interface ErrorShape {
  code: string;
  message: string;
}

export interface Response {
  v: 1;
  kind: 'response';
  requestId: string | null;
  ok: boolean;
  result?: unknown;
  error?: ErrorShape;
}

// Engine-pushed events (subscriptions, runtime status, resync).
export interface Event {
  v: 1;
  kind: 'event';
  event: string;
  // Fields vary by event; keep them open so transports can forward untouched.
  [key: string]: unknown;
}

export type Message = Request | Response | Event;

export const isRequest = (m: unknown): m is Request =>
  typeof m === 'object' && m !== null && (m as Message).kind === 'request';
export const isResponse = (m: unknown): m is Response =>
  typeof m === 'object' && m !== null && (m as Message).kind === 'response';
export const isEvent = (m: unknown): m is Event =>
  typeof m === 'object' && m !== null && (m as Message).kind === 'event';

export class EngineError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

import createModule from '../../build/wasm/sqrctl.mjs';
let wasm, engine, performanceRecords;
let follower = false, ready = false;
let decoded;
const chunkBytes = 256 * 1024;
// One pending decode per host. Only transfer standalone chunks, never a heap view.
async function sampleRequest(data) {
  const { id, action } = data;
  const reply = (result, transfer = []) => postMessage({ type: 'sample-result', id, result }, transfer);
  try {
    if (action === 'decode') {
      const { file } = data;
      if (decoded || !file.size || file.size > data.limit + 1024 * 1024) throw new Error('Empty or oversized WAV');
      const ptr = wasm._malloc(file.size);
      if (!ptr) throw new Error('Insufficient memory for WAV import');
      try {
        for (let offset = 0; offset < file.size; offset += chunkBytes) {
          const bytes = await file.slice(offset, offset + chunkBytes).arrayBuffer();
          wasm.HEAPU8.set(new Uint8Array(bytes), ptr + offset);
        }
        const result = wasm._sqr_sample_decode(engine, ptr, file.size);
        if (!result) throw new Error('WAV decode failed');
        const info = JSON.parse(wasm.UTF8ToString(result));
        if (info.error) throw new Error(info.error);
        decoded = info;
        const { pointer, ...descriptor } = info;
        reply(descriptor);
      } finally { wasm._free(ptr); }
    } else if (action === 'chunk') {
      if (!decoded || !Number.isInteger(data.offset) || data.offset < 0 || data.offset >= decoded.bytes)
        throw new Error('Invalid sample offset');
      const start = decoded.pointer + data.offset;
      const buffer = wasm.HEAPU8.slice(start, start + Math.min(chunkBytes, decoded.bytes - data.offset)).buffer;
      reply(buffer, [buffer]);
    } else if (action === 'finish') {
      decoded = undefined;
      if (!wasm._sqr_sample_finish(engine, data.keep ? 1 : 0)) throw new Error('Sample registration failed');
      reply(true);
      drainAll();
    } else if (action === 'release') {
      reply(!!withString(data.asset, p => wasm._sqr_sample_release(engine, p)));
    }
  } catch (error) { postMessage({ type: 'sample-result', id, error: error.message }); }
}
const sessions = new Set();
function withString(text, fn) {
  const pointer = wasm._malloc(wasm.lengthBytesUTF8(text) + 1);
  if (!pointer) throw new Error('Control memory capacity exceeded');
  try { wasm.stringToUTF8(text, pointer, wasm.lengthBytesUTF8(text) + 1); return fn(pointer); }
  finally { wasm._free(pointer); }
}
// These two plans belong to this browser only. They never enter the editor
// protocol, the follower relay, or the engine's published plan cache.
let audition;
function compilePreview(revision, operations) {
  try {
    const result = withString(JSON.stringify({ revision, operations }), p => wasm._sqr_preview_plan(engine, p));
    if (!result) throw new Error('Insufficient memory for preview');
    const { pointer, bytes, error } = JSON.parse(wasm.UTF8ToString(result));
    if (error) throw new Error(error);
    return wasm.HEAPU8.slice(pointer, pointer + bytes).buffer;
  } finally { wasm._sqr_preview_plan(engine, 0); }
}
function preview({ id, action }) {
  try {
    if (action.kind === 'load') {
      const { revision, operations } = action;
      const original = audition?.revision === revision ? audition.original : compilePreview(revision, []);
      audition = { revision, original, candidate: compilePreview(revision, operations) };
    }
    if (!audition && action.kind !== 'cancel') throw new Error('The preview has ended.');
    const original = action.kind === 'original' || action.kind === 'cancel';
    const buffer = audition && audition.playingOriginal !== original
      ? (original ? audition.original : audition.candidate).slice(0) : undefined;
    if (audition) audition.playingOriginal = original;
    if (action.kind === 'cancel') audition = undefined;
    postMessage({ type: 'preview-result', id, buffer }, buffer ? [buffer] : []);
  } catch (error) { postMessage({ type: 'preview-result', id, error: error.message }); }
}
function drain(session) {
  withString(session, pointer => {
    for (;;) {
      const value = wasm._sqr_poll(engine, pointer);
      if (!value) break;
      const message = JSON.parse(wasm.UTF8ToString(value));
      if (session === '@runtime') {
        // A real graph replaces the preview directly. Incremental edits need
        // the original graph back first, before their deltas are applied.
        if (audition && (message.event === 'runtime.sequences' ||
            (message.event === 'runtime.event' && BigInt(message.data.revision) > BigInt(audition.revision)))) {
          const { original, playingOriginal } = audition;
          audition = undefined;
          if (!playingOriginal) postMessage({ type: 'plan', buffer: original }, [original]);
        }
        if (message.event === 'runtime.plan' || message.event === 'resync_required') {
          audition = undefined;
          const bytes = wasm._sqr_plan_size(engine);
          const data = wasm._sqr_export_plan(engine);
          if (!bytes || !data) throw new Error('Plan export failed');
          const buffer = wasm.HEAPU8.slice(data, data + bytes).buffer;
          postMessage({ type: 'plan', buffer, revision: message.revision }, [buffer]);
        } else if (message.event === 'runtime.sequences') {
          const bytes = wasm._sqr_sequences_size(engine), data = wasm._sqr_export_sequences(engine);
          if (!bytes || !data) throw new Error('Sequence export failed');
          const buffer = wasm.HEAPU8.slice(data, data + bytes).buffer;
          postMessage({ type: 'sequences', buffer, barrier: message.barrier }, [buffer]);
        } else if (message.event === 'runtime.event') postMessage({ type: 'runtime', event: message.data });
        else if (message.event === 'runtime.error') throw new Error(message.message);
      } else postMessage({ type: 'message', session, message });
    }
  });
}
function drainAll() {
  drain('@runtime');
  for (const session of sessions) drain(session);
  for (;;) {
    const pointer = wasm._sqr_poll_upstream(engine);
    if (!pointer) break;
    postMessage({ type: 'upstream', message: JSON.parse(wasm.UTF8ToString(pointer)) });
  }
}
onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      wasm = await createModule({ instantiateWasm(imports, receive) {
        const instance = new WebAssembly.Instance(data.module, imports);
        receive(instance, data.module); return instance.exports;
      } });
      follower = !!data.follower;
      engine = wasm._sqr_create(data.sampleRate, 0, follower ? 1 : 0);
      performanceRecords = wasm._malloc(128 * 56);
      if (!performanceRecords) throw new Error('Sequencing output memory capacity exceeded');
      if (!engine) throw new Error('Control engine initialization failed');
      if (follower && !wasm._sqr_connect_upstream(engine)) throw new Error('Follower connection failed');
      drainAll();
      if (!follower) { ready = true; postMessage({ type: 'ready' }); }
    } else if (data.type === 'preview') {
      preview(data);
    } else if (data.type === 'sample') {
      await sampleRequest(data);
    } else if (data.type === 'upstream') {
      if (!withString(JSON.stringify(data.message), pointer => wasm._sqr_receive_upstream(engine, pointer))) throw new Error('Follower synchronization failed');
      drainAll();
      if (!ready && data.message.event === 'state.snapshot') { ready = true; postMessage({ type: 'ready' }); }
    } else if (data.type === 'request') {
      if (!engine) throw new Error('Control engine is not ready');
      withString(data.session, session => withString(JSON.stringify(data.message), message => wasm._sqr_submit(engine, session, message)));
      // Plan/event messages precede the acknowledgement, allowing hosts to await activation.
      sessions.add(data.session);
      drainAll();
    } else if (data.type === 'performance') {
      if (data.count > 128 || data.records.byteLength !== 128 * 56) throw new Error('Invalid sequencing output');
      wasm.HEAPU8.set(data.records, performanceRecords);
      wasm._sqr_receive_performance(engine, performanceRecords, data.count, data.overflow ? 1 : 0);
      drainAll();
      postMessage({ type: 'performance-ack' });
    } else if (data.type === 'midi-output') {
      for (let i = 0; i < Math.min(128, data.count); i++) {
        const offset = i * 5;
        const source = BigInt(data.records[offset]) | (BigInt(data.records[offset + 1]) << 32n);
        const frame = BigInt(data.records[offset + 2]) | (BigInt(data.records[offset + 3]) << 32n);
        wasm._sqr_receive_midi_output(engine, source, frame, data.records[offset + 4], 0);
      }
      if (data.panic) wasm._sqr_receive_midi_output(engine, 0n, 0n, 0, 1);
      for (const session of sessions) drain(session);
      postMessage({ type: 'midi-output-ack' });
    } else if (data.type === 'close') {
      if (engine) wasm._sqr_destroy(engine); engine = 0; close();
    }
  } catch (error) { postMessage({ type: 'error', message: String(error), requestId: data.message?.requestId }); }
};

import createModule from '../../build/wasm/sqrctl.mjs';
let wasm, engine;
const sessions = new Set();
function withString(text, fn) {
  const pointer = wasm._malloc(wasm.lengthBytesUTF8(text) + 1);
  if (!pointer) throw new Error('Control memory capacity exceeded');
  try { wasm.stringToUTF8(text, pointer, wasm.lengthBytesUTF8(text) + 1); return fn(pointer); }
  finally { wasm._free(pointer); }
}
function drain(session) {
  withString(session, pointer => {
    for (;;) {
      const value = wasm._sqr_poll(engine, pointer);
      if (!value) break;
      const message = JSON.parse(wasm.UTF8ToString(value));
      if (session === '@runtime') {
        if (message.event === 'runtime.plan' || message.event === 'resync_required') {
          const bytes = wasm._sqr_plan_size(engine);
          const data = wasm._sqr_export_plan(engine);
          if (!bytes || !data) throw new Error('Plan export failed');
          const buffer = wasm.HEAPU8.slice(data, data + bytes).buffer;
          postMessage({ type: 'plan', buffer }, [buffer]);
        } else if (message.event === 'runtime.event') postMessage({ type: 'runtime', event: message.data });
      } else postMessage({ type: 'message', session, message });
    }
  });
}
onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      wasm = await createModule({ instantiateWasm(imports, receive) {
        const instance = new WebAssembly.Instance(data.module, imports);
        receive(instance, data.module); return instance.exports;
      } });
      engine = wasm._sqr_create(data.sampleRate, 0, 0);
      if (!engine) throw new Error('Control engine initialization failed');
      drain('@runtime'); postMessage({ type: 'ready' });
    } else if (data.type === 'request') {
      if (!engine) throw new Error('Control engine is not ready');
      withString(data.session, session => withString(JSON.stringify(data.message), message => wasm._sqr_submit(engine, session, message)));
      // Plan/event messages precede the acknowledgement, allowing hosts to await activation.
      sessions.add(data.session);
      drain('@runtime'); for (const session of sessions) drain(session);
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

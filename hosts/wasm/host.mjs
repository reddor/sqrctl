// WebKit checks the page's audio session when entering the background.
// A preview and a keyboard can share the page, each with its own context.
let audibleHosts = 0;
let playbackSession;
function updatePlaybackSession(audible) {
  audibleHosts += audible ? 1 : -1;
  try {
    if (audible && audibleHosts === 1) {
      const session = navigator.audioSession;
      if (session?.type === 'auto') {
        session.type = 'playback';
        playbackSession = session;
      }
    } else if (!audibleHosts) {
      const session = playbackSession;
      playbackSession = undefined;
      if (session?.type === 'playback') session.type = 'auto';
    }
  } catch { /* Audio Session is optional and may be restricted by the browser. */ }
}

// Thin host binding. All node semantics and JSON command handling live in C++/WASM.
export class SqrctlHost extends EventTarget {
  static async create({ context = new AudioContext(), channels = 2, inputChannels = 2, upstream } = {}) {
    if (channels < 1 || channels > 32 || inputChannels < 1 || inputChannels > 32) throw new Error('Channel count must be 1..32');
    if (context.state !== 'suspended') await context.suspend();
    const host = new SqrctlHost();
    host.context = context; host.counter = 0; host.requests = new Map(); host.workletRequests = new Map();
    host.transfers = Promise.resolve();
    try {
    const response = await fetch(new URL('../../build/wasm/sqrctl.wasm', import.meta.url));
    if (!response.ok) throw new Error(`WASM fetch failed: ${response.status}`);
    const bytes = await response.arrayBuffer();
    const module = await WebAssembly.compile(bytes);
    await context.audioWorklet.addModule(new URL('./worklet.mjs', import.meta.url));
    host.node = new AudioWorkletNode(context, 'sqrctl', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [channels], processorOptions: { channels, inputChannels } });
    host.gain = context.createGain(); host.gain.gain.value = 0; // Host stays silent until explicitly started audibly.
    host.node.connect(host.gain).connect(context.destination);
    host.node.onprocessorerror = () => host.fail(new Error('AudioWorklet processor failed'));
    host.node.port.onmessageerror = () => host.fail(new Error('Worklet response deserialization failed'));
    host.node.port.onmessage = ({ data }) => {
      if (data.type === 'midi-output' || data.type === 'performance') { host.worker?.postMessage(data); return; }
      if (data.error && !data.id) {
        host.fail(new Error(data.error));
      }
      const pending = host.workletRequests.get(data.id);
      if (pending) { host.workletRequests.delete(data.id); data.error ? pending.reject(new Error(data.error)) : pending.resolve(data); }
    };
    // Raw bytes also work when compiled modules cannot cross the worklet agent cluster.
    // Compilation/instantiation happen once while the context is suspended.
    await host.worklet({ type: 'init', bytes }, [bytes]);
    host.worker = new Worker(new URL('./control-worker.mjs', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Engine initialization timed out')), 15000);
      host.initTimer = timer;
      host.removeUpstream = upstream?.onEvent(message => host.worker.postMessage({ type: 'upstream', message }));
      host.worker.onerror = event => { const error = new Error(event.message || 'Control worker failed'); host.fail(error); reject(error); };
      host.worker.onmessageerror = () => { const error = new Error('Control worker message failed'); host.fail(error); reject(error); };
      host.worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(timer); resolve(); }
        else if (data.type === 'preview-result') {
          const pending = host.requests.get(data.id);
          if (!pending) return;
          host.requests.delete(data.id);
          if (data.error) pending.reject(new Error(data.error));
          else if (!data.buffer) host.transfers.then(pending.resolve, pending.reject);
          else host.#withSuspendedRenderer(() => host.worklet({ type: 'plan', buffer: data.buffer }, [data.buffer]))
            .then(pending.resolve, pending.reject);
        }
        else if (data.type === 'sample-result') {
          const pending = host.requests.get(data.id);
          if (!pending) return;
          host.requests.delete(data.id);
          if (data.error) pending.reject(new Error(data.error));
          else pending.resolve(data.result);
        }
        else if (data.type === 'upstream') {
          upstream.request(data.message).then(message => {
            if (!message.ok && data.message.method === 'subscribe') throw new Error(message.error?.message || 'Follower subscription failed');
            host.worker.postMessage({ type: 'upstream', message });
          }).catch(error => { host.fail(error); reject(error); });
        }
        else if (data.type === 'midi-output-ack' || data.type === 'performance-ack') host.node.port.postMessage(data);
        else if (data.type === 'error') { const error = new Error(data.message); host.fail(error); reject(error); }
        else if (data.type === 'plan') {
          host.transfers = host.transfers.then(async () => {
            const resume = context.state === 'running';
            if (resume) await context.suspend();
            try { await host.worklet(data, [data.buffer]); }
            finally { if (resume) await context.resume(); }
          });
          host.transfers.catch(error => host.fail(error));
        } else if (data.type === 'runtime' || data.type === 'sequences') {
          host.transfers = host.transfers.then(() => host.worklet(data, data.buffer ? [data.buffer] : []));
          host.transfers.catch(error => host.fail(error));
        } else if (data.type === 'message') {
          host.dispatchEvent(new CustomEvent('message', { detail: data }));
          const m = data.message, pending = host.requests.get(m.requestId);
          if (m.kind === 'response' && pending) {
            host.requests.delete(m.requestId);
            if (!m.ok) pending.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
            else host.transfers.then(() => pending.resolve(m.result), pending.reject);
          }
        }
      };
      host.worker.postMessage({ type: 'init', module, sampleRate: context.sampleRate, follower: !!upstream });
    });
    await host.transfers;
    return host;
    } catch (error) {
      clearTimeout(host.initTimer); host.removeUpstream?.();
      host.worker?.terminate(); host.node?.disconnect(); host.gain?.disconnect();
      if (context.state !== 'closed') await context.close();
      throw error;
    }
  }
  fail(error) {
    this.#endPlayback();
    this.failure = error;
    for (const pending of this.workletRequests.values()) pending.reject(error);
    for (const pending of this.requests.values()) pending.reject(error);
    this.workletRequests.clear(); this.requests.clear();
    if (!this.closed) this.dispatchEvent(new CustomEvent('error', { detail: error }));
  }
  worklet(message, transfer = []) {
    if (this.failure || this.closed) return Promise.reject(this.failure || new Error('Host is closed'));
    const id = `w-${++this.counter}`;
    return new Promise((resolve, reject) => { this.workletRequests.set(id, { resolve, reject }); this.node.port.postMessage({ ...message, id }, transfer); });
  }
  #samples = new Map();
  #sampleQueue = Promise.resolve();
  #sampleRequest(action, params = {}) {
    if (this.closed || this.failure) return Promise.reject(this.failure || new Error('Host closed'));
    const id = 'sample-' + ++this.counter;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'sample', action, id, ...params });
    });
  }
  #sampleTask(task) {
    const result = this.#sampleQueue.then(task);
    this.#sampleQueue = result.catch(() => {});
    return result;
  }
  #withSuspendedRenderer(task) {
    const result = this.transfers.then(async () => {
      const resume = this.context.state === 'running', generation = this.#startRequest;
      if (resume) await this.context.suspend();
      try { return await task(); }
      finally {
        if (resume && this.#startRequest === generation && !this.closed) await this.context.resume();
      }
    });
    // A rejected import leaves the existing graph usable.
    this.transfers = result.catch(() => {});
    return result;
  }
  // Host-local WAV import. No file data crosses the JSON protocol.
  importSample(file) {
    return this.#sampleTask(async () => {
      if (!(file instanceof Blob)) throw new TypeError('Expected a WAV File or Blob');
      const { sampleBudget, sampleBytes } = await this.stats();
      const sample = Object.freeze(await this.#sampleRequest('decode', { file, limit: sampleBudget }));
      let registered = false;
      try {
        if (this.#samples.has(sample.id)) return sample;
        if (sample.bytes > sampleBudget - sampleBytes)
          throw new Error(`Sample requires ${sample.bytes} bytes, ${sampleBudget - sampleBytes} available`);
        await this.#withSuspendedRenderer(async () => {
          await this.worklet({ type: 'sample-begin', sample });
          let uploaded = false;
          try {
            for (let offset = 0; offset < sample.bytes;) {
              const buffer = await this.#sampleRequest('chunk', { offset });
              const count = buffer.byteLength;
              await this.worklet({ type: 'sample-chunk', offset, buffer }, [buffer]);
              offset += count;
            }
            await this.worklet({ type: 'sample-finish', keep: true });
            uploaded = true;
            await this.#sampleRequest('finish', { keep: true });
            registered = true;
            this.#samples.set(sample.id, sample);
          } catch (error) {
            if (uploaded) await this.worklet({ type: 'sample-release', sample });
            else await this.worklet({ type: 'sample-finish', keep: false });
            throw error;
          }
        });
        return sample;
      } finally {
        if (!registered) await this.#sampleRequest('finish', { keep: false }).catch(() => {});
      }
    });
  }
  releaseSample(id) {
    return this.#sampleTask(async () => {
      const sample = this.#samples.get(id);
      if (!sample) return false;
      if (!await this.#sampleRequest('release', { asset: id })) return false;
      await this.#withSuspendedRenderer(() => this.worklet({ type: 'sample-release', sample }));
      this.#samples.delete(id);
      return true;
    });
  }
  preview(action) {
    if (this.closed || this.failure) return Promise.reject(this.failure || new Error('Host closed'));
    const id = 'preview-' + ++this.counter;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'preview', id, action });
    });
  }
  request(method, params = {}, session = 'client') {
    if (this.failure || this.closed) return Promise.reject(this.failure || new Error('Host is closed'));
    if (method === 'monitor.read') return this.transfers.then(() => this.worklet({ type: 'monitor', params, session })).then((data) => data.result);
    const requestId = `r-${++this.counter}`;
    const response = new Promise((resolve, reject) => {
      this.requests.set(requestId, { resolve, reject });
      this.worker.postMessage({ type: 'request', session, message: { v: 1, kind: 'request', requestId, method, params } });
    });
    return method === 'status' ? response.then(async result => {
      const stats = await this.stats();
      return { ...result, frame: stats.frame, activeRevision: stats.activeRevision, droppedEvents: stats.droppedEvents,
        beat: stats.beat, tempo: stats.tempo, playing: stats.playing,
        sampleCount: stats.sampleCount, sampleBytes: stats.sampleBytes, sampleBudget: stats.sampleBudget };
    }) : response;
  }
  #audible = false;
  #startRequest = 0;
  #recoverAudio = () => {
    if (document.hidden) return;
    // Wait out any intentional suspension for a structural edit.
    this.transfers.then(() => {
      const { state } = this.context;
      if (this.#audible && !document.hidden && (state === 'interrupted' || state === 'suspended'))
        return this.context.resume();
    }).catch(() => { /* The next Play gesture can retry a blocked resume. */ });
  };
  #setPlayback(audible) {
    if (this.#audible === audible) return;
    this.#audible = audible;
    updatePlaybackSession(audible);
    if (audible) {
      document.addEventListener('visibilitychange', this.#recoverAudio);
      window.addEventListener('pageshow', this.#recoverAudio);
    } else {
      document.removeEventListener('visibilitychange', this.#recoverAudio);
      window.removeEventListener('pageshow', this.#recoverAudio);
    }
  }
  #endPlayback() {
    ++this.#startRequest;
    this.#setPlayback(false);
  }
  async start({ audible = false } = {}) {
    const request = ++this.#startRequest;
    // Request resume inside the user's gesture, before waiting for worker transfers.
    await Promise.all([this.context.resume(), this.transfers]);
    // An autoplay request can settle long after a later mute, stop or close.
    if (this.#startRequest !== request) return;
    this.#setPlayback(audible);
    this.gain.gain.value = audible ? 1 : 0;
  }
  async stop() {
    this.#endPlayback();
    await this.context.suspend();
  }
  stats() { return this.worklet({ type: 'stats' }); }
  async close() {
    if (this.closed) return;
    this.#endPlayback();
    try {
      await this.transfers; await this.context.suspend(); await this.worklet({ type: 'close' });
    } finally {
      this.removeUpstream?.();
      this.closed = true; this.fail(new Error('Host is closed'));
      this.worker.terminate(); this.node.disconnect(); this.gain.disconnect();
      if (this.context.state !== 'closed') await this.context.close();
    }
  }
}

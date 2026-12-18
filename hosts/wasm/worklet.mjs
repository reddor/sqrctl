import createModule from '../../build/wasm/sqrctl.mjs';
// AudioWorklets expose an audio clock, but no Performance object. Emscripten's
// steady_clock uses performance.now(); monitor leases can follow render time.
globalThis.performance ??= { now: () => currentTime * 1000 };
class SqrctlProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.port.onmessageerror = () => this.port.postMessage({ error: 'Worklet message deserialization failed' });
    this.channels = options.processorOptions.channels ?? 2;
    this.inputChannels = options.processorOptions.inputChannels ?? 2;
    this.maxFrames = 1024;
    this.frames = 0; this.peak = 0; this.ready = false;
    this.midiPending = false;
    this.performancePending = false;
    this.port.onmessage = async ({ data }) => {
      try {
        if (data.type === 'midi-output-ack') { this.midiPending = false; return; }
        if (data.type === 'performance-ack') { this.performancePending = false; return; }
        if (data.type === 'init') {
          const module = new WebAssembly.Module(data.bytes);
          this.wasm = await createModule({ instantiateWasm(imports, receive) {
            const instance = new WebAssembly.Instance(module, imports);
            receive(instance, module); return instance.exports;
          } });
          this.renderer = this.wasm._sqr_render_create(1);
          this.midi = this.wasm._malloc(128 * 5 * 4);
          if (!this.midi) throw new Error('MIDI output memory capacity exceeded');
          this.midiView = new Uint32Array(this.wasm.HEAPU8.buffer, this.midi, 128 * 5);
          this.performanceRecords = this.wasm._malloc(128 * 56);
          if (!this.performanceRecords) throw new Error('Sequencing output memory capacity exceeded');
          this.performanceView = new Uint8Array(this.wasm.HEAPU8.buffer, this.performanceRecords, 128 * 56);
          // Structured clone copies a typed array's entire backing buffer. Never
          // post a WASM heap view: a single note would copy all 128 MiB on the
          // audio thread. Reuse small standalone buffers for outbound messages.
          this.performanceMessage = new Uint8Array(this.performanceView.length);
          this.midiMessage = new Uint32Array(this.midiView.length);
          this.output = this.wasm._malloc(this.channels * this.maxFrames * 4);
          this.input = this.wasm._malloc(this.inputChannels * this.maxFrames * 4);
          if (!this.renderer || !this.output || !this.input) throw new Error('Render memory capacity exceeded');
          // Construct every buffer view before rendering, including non-128 frame quanta.
          this.outputViews = []; this.inputViews = [];
          for (let n = 0; n <= this.maxFrames; n++) {
            this.outputViews[n] = Array.from({ length: this.channels }, (_, c) => this.wasm.HEAPF32.subarray(this.output / 4 + c * n, this.output / 4 + (c + 1) * n));
            this.inputViews[n] = Array.from({ length: this.inputChannels }, (_, c) => this.wasm.HEAPF32.subarray(this.input / 4 + c * n, this.input / 4 + (c + 1) * n));
          }
          this.ready = true;
        } else if (data.type === 'sample-begin' || data.type === 'sample-release') {
          const { id, rate, channels, frames, bytes } = data.sample;
          if (!/^sha256:[0-9a-f]{64}$/.test(id)) throw new Error('Invalid sample ID');
          const p = this.wasm._malloc(72);
          if (!p) throw new Error('No memory for sample ID');
          try {
            this.wasm.stringToUTF8(id, p, 72);
            if (data.type === 'sample-release') {
              if (!this.wasm._sqr_render_sample_release(this.renderer, p)) throw new Error('Sample still in use');
            } else {
              if (!Number.isInteger(frames) || frames < 1 || frames > 0xffffffff ||
                  (channels !== 1 && channels !== 2) || bytes !== frames * channels * 4 || this.upload)
                throw new Error('Invalid sample upload');
              const pointer = this.wasm._sqr_render_sample_reserve(this.renderer, p, rate, channels, frames);
              if (!pointer) throw new Error('Insufficient sample memory');
              this.upload = { pointer, bytes, offset: 0 };
            }
          } finally { this.wasm._free(p); }
        } else if (data.type === 'sample-chunk') {
          const u = this.upload;
          if (!u || u.offset !== data.offset || u.offset + data.buffer.byteLength > u.bytes)
            throw new Error('Invalid sample chunk');
          this.wasm.HEAPU8.set(new Uint8Array(data.buffer), u.pointer + u.offset);
          u.offset += data.buffer.byteLength;
        } else if (data.type === 'sample-finish') {
          const u = this.upload;
          this.upload = null;
          const complete = u && u.bytes === u.offset;
          const ok = this.wasm._sqr_render_sample_finish(this.renderer, data.keep && complete ? 1 : 0);
          if (data.keep && (!complete || !ok)) throw new Error('Sample verification failed');
        } else if (data.type === 'plan') {
          // Host contract: the AudioContext is suspended while allocating/preparing plans.
          const bytes = new Uint8Array(data.buffer);
          const pointer = this.wasm._malloc(bytes.byteLength);
          if (!pointer) throw new Error('Plan transfer capacity exceeded');
          try {
            this.wasm.HEAPU8.set(bytes, pointer);
            if (!this.wasm._sqr_render_install(this.renderer, pointer, bytes.byteLength)) throw new Error('Invalid or oversized render plan');
            this.wasm._sqr_render_process(this.renderer, this.output, this.channels, 0);
            this.wasm._sqr_render_collect(this.renderer);
          } finally { this.wasm._free(pointer); }
        } else if (data.type === 'sequences') {
          // This payload contains only compiled notes, never a PreparedPlan or
          // DSP buffers. Apply it without suspending the context or resetting voices.
          const bytes = new Uint8Array(data.buffer);
          const pointer = this.wasm._malloc(bytes.byteLength);
          if (!pointer) throw new Error('Sequence transfer capacity exceeded');
          try {
            this.wasm.HEAPU8.set(bytes, pointer);
            if (!this.wasm._sqr_render_sequences(this.renderer, pointer, bytes.byteLength, BigInt(data.barrier))) throw new Error('Invalid sequence update');
            this.wasm._sqr_render_process(this.renderer, this.output, this.channels, 0);
            this.wasm._sqr_render_collect(this.renderer);
          } finally { this.wasm._free(pointer); }
        } else if (data.type === 'runtime') {
          const e = data.event;
          if (!this.wasm._sqr_render_event(this.renderer, e.kind, BigInt(e.frame), BigInt(e.source), BigInt(e.key), e.value, e.data, BigInt(e.revision), BigInt(e.barrier), BigInt(e.origin))) throw new Error('Render event queue full');
        } else if (data.type === 'monitor') {
          const request = JSON.stringify(data.params);
          const size = this.wasm.lengthBytesUTF8(request) + 1;
          if (size > 65536 || String(data.session).length > 128) throw new Error('Monitor request too large');
          const input = this.wasm._malloc(size), session = this.wasm._malloc(512);
          if (!input || !session) { this.wasm._free(input); this.wasm._free(session); throw new Error('Monitor capacity exceeded'); }
          try {
            this.wasm.stringToUTF8(request, input, size);
            this.wasm.stringToUTF8(data.session, session, 512);
            const result = this.wasm._sqr_render_monitor(this.renderer, session, input);
            if (!result) throw new Error('Invalid monitor request');
            this.port.postMessage({ id: data.id, result: JSON.parse(this.wasm.UTF8ToString(result)) });
          } finally { this.wasm._free(input); this.wasm._free(session); }
          return;
        } else if (data.type === 'stats') {
          const pointer = this.wasm._sqr_render_status(this.renderer);
          if (!pointer) throw new Error('Renderer status unavailable');
          const status = JSON.parse(this.wasm.UTF8ToString(pointer));
          this.port.postMessage({ id: data.id, frames: this.frames, peak: this.peak, ready: this.ready, ...status }); return;
        } else if (data.type === 'close') {
          this.ready = false;
          this.wasm._sqr_render_destroy(this.renderer);
          this.wasm._free(this.input); this.wasm._free(this.output);
          this.wasm._free(this.midi);
          this.wasm._free(this.performanceRecords);
          this.renderer = this.input = this.output = 0;
        }
        this.port.postMessage({ id: data.id, ok: true });
      } catch (error) { this.port.postMessage({ id: data.id, error: String(error) }); }
    };
  }
  process(inputs, outputs) {
    const destination = outputs[0];
    if (!this.ready || !destination?.length) return true;
    const n = destination[0].length;
    if (n > this.maxFrames || destination.length > this.channels) return true;
    const source = inputs[0];
    for (let c = 0; c < this.inputChannels; c++) {
      if (source?.[c]) this.inputViews[n][c].set(source[c]);
      else this.inputViews[n][c].fill(0);
    }
    this.wasm._sqr_render_process_io(this.renderer, this.input, this.inputChannels, this.output, this.channels, n);
    if (!this.performancePending) {
      const count = this.wasm._sqr_render_performance(this.renderer, this.performanceRecords, 128);
      const overflow = this.wasm._sqr_render_performance_overflow(this.renderer);
      if (count || overflow) {
        this.performancePending = true;
        this.performanceMessage.set(this.performanceView);
        this.port.postMessage({ type: 'performance', records: this.performanceMessage, count, overflow });
      }
    }
    if (!this.midiPending) {
      let midiCount = this.wasm._sqr_render_midi_output(this.renderer, this.midi, 128);
      const midiPanic = this.wasm._sqr_render_midi_panic(this.renderer);
      if (midiPanic) {
        // Discard the remaining pre-panic events so delayed note-ons cannot
        // restart a note after recovery. The renderer queue holds at most 4096.
        for (let i = 0; i < 32 && this.wasm._sqr_render_midi_output(this.renderer, this.midi, 128); i++) {}
        midiCount = 0;
      }
      if (midiCount || midiPanic) {
        this.midiPending = true;
        this.midiMessage.set(this.midiView);
        this.port.postMessage({ type: 'midi-output', records: this.midiMessage, count: midiCount, panic: midiPanic });
      }
    }
    let peak = 0;
    for (let c = 0; c < destination.length; c++) {
      destination[c].set(this.outputViews[n][c]);
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(destination[c][i]));
    }
    this.peak = peak; this.frames += n;
    return true;
  }
}
registerProcessor('sqrctl', SqrctlProcessor);

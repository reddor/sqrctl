import type { SqrctlClient } from './client';
import type { Event } from './protocol';
import type { EngineDocument } from '../editor/types';
import type { MidiSource } from './controllers';

export interface MidiDevice {
  id: string;
  name: string;
  manufacturer?: string;
  direction: 'input' | 'output';
  provider: 'browser' | 'native';
}
interface Binding {
  nodeId: string;
  owner: string;
  key: string;
  incarnation: string;
  device: MidiDevice;
  port?: MIDIInput | MIDIOutput;
  listener?: (e: MIDIMessageEvent) => void;
  pending: number[];
  sending: boolean;
  sequence: number;
}

// The bus transports MIDI 1 short messages, without SysEx or running status.
export function midiBytes(data: number): number[] {
  const status = data & 255;
  const length = status >= 0xf8 || status === 0xf6 ? 1 : status === 0xf2 ? 3 :
    status === 0xf1 || status === 0xf3 || (status & 0xe0) === 0xc0 ? 2 : 3;
  return [status, (data >> 8) & 127, (data >> 16) & 127].slice(0, length);
}
export function packMidi(bytes: Uint8Array): number | undefined {
  if (!bytes.length || bytes.length > 3 || bytes[0] < 0x80 || [0xf0, 0xf4, 0xf5, 0xf7, 0xf9, 0xfd].includes(bytes[0])) return;
  if ([...bytes.slice(1)].some((b) => b > 127)) return;
  const packed = bytes[0] | ((bytes[1] ?? 0) << 8) | ((bytes[2] ?? 0) << 16);
  return midiBytes(packed).length === bytes.length ? packed : undefined;
}

export class MidiDevices {
  private access?: MIDIAccess;
  private closed = false;
  private bindings = new Map<string, Binding>();
  private master?: MIDIInput;
  private masterListener?: (e: MIDIMessageEvent) => void;
  private controller?: MIDIInput;
  private controllerListener?: (e: MIDIMessageEvent) => void;
  private selectionQueue = Promise.resolve();
  constructor(private client: SqrctlClient, private changed: () => void,
    private error: (error: unknown) => void,
    private control: (data: number | null) => void = () => {},
    private controllerMessage: (data: number, source: MidiSource) => boolean = () => false) {}

  get enabled() { return !!this.access; }
  get devices(): MidiDevice[] {
    return this.access ? [...this.access.inputs.values(), ...this.access.outputs.values()]
      .filter((p) => p.state === 'connected')
      .map((p) => ({ id: p.id, name: p.name || p.manufacturer || 'Unnamed MIDI device', manufacturer: p.manufacturer ?? '', direction: p.type, provider: 'browser' })) : [];
  }
  get ownedNodes() { return [...this.bindings.keys()]; }
  get masterId() { return this.master?.id ?? null; }
  get controllerId() { return this.controller?.id ?? null; }

  // Port switches share a queue so two async open() calls cannot install stale listeners.
  private selectPort(action: () => Promise<void>) {
    const task = this.selectionQueue.then(action);
    this.selectionQueue = task.catch(() => {});
    return task;
  }
  setMaster(id: string | null) { return this.selectPort(() => this.openMaster(id)); }
  setController(id: string | null) { return this.selectPort(() => this.openController(id)); }

  private async openController(id: string | null) {
    if (this.closed) throw new Error('The engine connection changed.');
    const port = id ? this.access?.inputs.get(id) : undefined;
    if (id && (!port || port.state !== 'connected')) throw new Error('The MIDI control input is disconnected.');
    if (port && (port === this.master || [...this.bindings.values()].some(b => b.port === port)))
      throw new Error('This input is already used by the keyboard or a MIDI node. Keyboard controls can be learned without selecting a separate control input.');
    if (port === this.controller) return;
    await port?.open();
    if (this.closed || port?.state === 'disconnected') { await port?.close(); return; }
    this.dropController();
    this.controller = port;
    if (port) {
      this.controllerListener = e => {
        const data = e.data && packMidi(e.data);
        if (data != null && this.controller === port) this.controllerMessage(data, 'control');
      };
      port.addEventListener('midimessage', this.controllerListener as EventListener);
    }
    this.changed();
  }
  private dropController() {
    const port = this.controller;
    if (!port) return;
    this.controller = undefined;
    if (this.controllerListener) port.removeEventListener('midimessage', this.controllerListener as EventListener);
    this.controllerListener = undefined;
    void port.close().catch(this.error);
    this.changed();
  }

  private async openMaster(id: string | null) {
    if (this.closed) throw new Error('The engine connection changed.');
    const port = id ? this.access?.inputs.get(id) : undefined;
    if (id && (!port || port.state !== 'connected')) throw new Error('The master keyboard is disconnected.');
    if (port && port === this.controller) throw new Error('Disconnect this MIDI control input before using it as the keyboard.');
    if (port && [...this.bindings.values()].some(b => b.port === port))
      throw new Error('Release this keyboard from its MIDI node before using it as the master keyboard.');
    if (port === this.master) return;
    await port?.open();
    if (this.closed || port?.state === 'disconnected') { await port?.close(); return; }
    this.dropMaster();
    this.master = port;
    if (port) {
      this.masterListener = e => {
        const data = e.data && packMidi(e.data);
        if (data != null && (data & 255) < 0xf0 && this.master === port && !this.controllerMessage(data, 'performance')) this.control(data);
      };
      port.addEventListener('midimessage', this.masterListener as EventListener);
    }
    this.changed();
  }
  private dropMaster() {
    const port = this.master;
    if (!port) return;
    this.master = undefined;
    this.dropController();
    if (this.masterListener) port.removeEventListener('midimessage', this.masterListener as EventListener);
    this.masterListener = undefined;
    this.control(null);
    void port.close().catch(this.error);
    this.changed();
  }

  async enable() {
    if (this.access) { this.changed(); return; }
    if (!navigator.requestMIDIAccess) throw new Error(window.isSecureContext ? 'This browser does not support Web MIDI.' : 'Browser MIDI needs HTTPS or localhost. Server MIDI is still available over WebSocket.');
    const access = await navigator.requestMIDIAccess({ sysex: false });
    if (this.closed) return;
    this.access = access;
    access.onstatechange = () => {
      if (this.master?.state === 'disconnected') this.dropMaster();
      if (this.controller?.state === 'disconnected') this.dropController();
      for (const b of this.bindings.values()) if (b.port?.state === 'disconnected') {
        this.drop(b);
        void this.unregister(b.nodeId).catch(this.error);
      }
      this.changed();
    };
    this.changed();
  }

  bind(nodeId: string, incarnation: string, device: MidiDevice, takeOver: boolean) {
    return this.selectPort(() => this.openBinding(nodeId, incarnation, device, takeOver));
  }
  private async openBinding(nodeId: string, incarnation: string, device: MidiDevice, takeOver: boolean) {
    if (this.closed) throw new Error('The engine connection changed.');
    const previous = this.bindings.get(nodeId);
    const duplicate = [...this.bindings.values()].find((b) => b.nodeId !== nodeId && b.device.provider === device.provider && b.device.direction === device.direction && b.device.id === device.id);
    if (duplicate) throw new Error('This device is already assigned to another node in this page. Release it there first.');
    const port = device.provider === 'browser' ? (device.direction === 'input' ? this.access?.inputs.get(device.id) : this.access?.outputs.get(device.id)) : undefined;
    if (port && port === this.master) throw new Error('This device is the master keyboard. Disconnect it with the keyboard button in the top bar before assigning it to a node.');
    if (port && port === this.controller) throw new Error('This device is the MIDI control input. Disconnect it in MIDI controller settings before assigning it to a node.');
    if (device.provider === 'browser' && (!port || port.state !== 'connected')) throw new Error('The browser device is disconnected. Refresh devices and choose it again.');
    if (previous?.port && previous.port === port) {
      // Re-registering the same port releases held notes in the engine too.
      this.silence(previous);
    }
    await port?.open();
    try {
      if (this.closed) throw new Error('The engine connection changed.');
      const key = device.provider === 'native' ? device.id : `browser:${device.direction}:${device.id}`;
      const result = await this.client.request<{ owner: string }>('device.register', {
        nodeId, deviceKey: key, direction: device.direction, provider: device.provider, deviceName: device.name, takeOver,
      });
      if (this.closed) { await port?.close(); return; }
      if (previous) this.drop(previous, previous.port !== port);
      const b: Binding = { nodeId, incarnation, owner: result.owner, key, device, port, pending: [], sending: false, sequence: 0 };
      this.bindings.set(nodeId, b);
      if (port?.type === 'input') {
        b.listener = (e) => {
          const data = e.data && packMidi(e.data);
          if (data === undefined || data === null || this.bindings.get(nodeId) !== b) return;
          if (b.pending.length >= 1024) {
            this.error(new Error('MIDI input overflow. The device was released to prevent stuck notes.'));
            void this.release(nodeId).catch(this.error); return;
          }
          b.pending.push(data);
          void this.flush(b);
        };
        port.addEventListener('midimessage', b.listener as EventListener);
      }
      this.changed();
    } catch (error) {
      if (port !== previous?.port) await port?.close();
      throw error;
    }
  }

  private async flush(b: Binding) {
    if (b.sending) return;
    b.sending = true;
    try {
      while (b.pending.length && this.bindings.get(b.nodeId) === b && !this.closed)
        await this.client.sendMidi(b.nodeId, String(++b.sequence), b.pending.splice(0, 128).map((data) => ({ data })));
    } catch (error) {
      this.error(error);
      if (this.bindings.get(b.nodeId) === b) await this.release(b.nodeId).catch(this.error);
    } finally { b.sending = false; }
  }

  async release(nodeId: string) {
    const b = this.bindings.get(nodeId);
    if (b) this.drop(b);
    await this.unregister(nodeId);
  }
  private async unregister(nodeId: string) {
    try { await this.client.request('device.unregister', { nodeId }); }
    catch (error) {
      // An exhausted event queue can reject unregister. Still silence voices
      // after stopping the physical input; surface the ownership-release error.
      await this.client.request('transport', { action: 'panic' }).catch(() => {});
      throw error;
    }
  }
  private silence(b: Binding) {
    if (b.port?.type !== 'output' || b.port.state !== 'connected') return;
    try {
      const output = b.port as MIDIOutput & { clear?: () => void };
      output.clear?.();
      for (let channel = 0; channel < 16; channel++) {
        output.send([0xb0 | channel, 64, 0]);
        output.send([0xb0 | channel, 120, 0]);
      }
    } catch (error) { this.error(error); }
  }
  private drop(b: Binding, close = true) {
    if (this.bindings.get(b.nodeId) !== b) return;
    this.bindings.delete(b.nodeId);
    b.pending = [];
    if (b.listener) b.port?.removeEventListener('midimessage', b.listener as EventListener);
    this.silence(b);
    if (close) void b.port?.close().catch(this.error);
    this.changed();
  }
  reconcile(document: EngineDocument) {
    for (const b of this.bindings.values()) {
      const node = document.nodes.find((n) => n.id === b.nodeId);
      if (!node || node.incarnation !== b.incarnation || !node.data.available || node.data.owner !== b.owner || node.data.deviceKey !== b.key) this.drop(b);
    }
  }
  event(event: Event) {
    if (event.event === 'midi.output') {
      const b = this.bindings.get(String(event.nodeId));
      if (b?.port?.type === 'output' && typeof event.data === 'number') {
        try { (b.port as MIDIOutput).send(midiBytes(event.data)); }
        catch (error) { this.error(error); void this.release(b.nodeId).catch(this.error); }
      }
    } else if (event.event === 'device.released') {
      const b = this.bindings.get(String(event.nodeId)); if (b) this.drop(b);
    } else if (event.event === 'midi.panic' || event.event === 'resync_required') {
      for (const b of this.bindings.values()) this.silence(b);
    }
  }
  close() {
    this.closed = true;
    this.dropMaster();
    this.dropController();
    if (this.access) this.access.onstatechange = null;
    for (const b of this.bindings.values()) this.drop(b);
  }
}

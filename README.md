# SQRCTL core

A headless C++20 synth engine with native and WebAssembly targets. The shared patch is a node tree; each engine independently builds its operator call list, including implicit adds, channel instances, group bridges, and MIDI routes. JSON never enters the audio callback.

For a complete musical demo, open [Afterimage](examples/afterimage.md): an original
64-bar synthwave song with ten synthesized instruments, editable patterns,
automation and a full mixer. Load `examples/afterimage.json` in the editor and
press Play, or run `node scripts/generate-afterimage.mjs --render` for a WAV.

[Night Ferry](examples/night-ferry.md) is a 3:48 deep house track at 120 BPM.
A four-note piano hook returns on a detuned synth lead over swung percussion
and sidechained strings. Open `examples/night-ferry.json` or run
`node scripts/generate-night-ferry.mjs --render`.

[December Calling](examples/december-calling.md) is a 3:56 holiday synth-pop
instrumental at 108 BPM. Glass bells trade phrases with a warm lead over
chorused strings, sleigh bells and a drum machine. Open
`examples/december-calling.json` or run `node scripts/generate-december-calling.mjs --render`.

For something darker, [Blackwater Array](examples/blackwater-array.md) is a
174 BPM, 128-bar drum-and-bass song with eerie evolving pads, chopped breaks,
distorted Reese/FM bass and a deep mono sub. Open `examples/blackwater-array.json`,
or run `node scripts/generate-blackwater-array.mjs --render` for the 3:05 WAV.

[Race Condition](examples/race-condition.md) is a 3:16 cinematic electronic score
with interlocking clocks, a five-note signal and a double-time showdown. Open
`examples/race-condition.json` or run `node scripts/generate-race-condition.mjs --render`.

[Someone Else Is Here](examples/someone-else-is-here.md) opens with quiet
arpeggios and builds to a four-on-the-floor pulse of kick drum and filtered
noise. Open `examples/someone-else-is-here.json` or run
`node scripts/generate-someone-else-is-here.mjs --render` for the 3:20 score.

For warm electric piano, [Amber Hour](examples/amber-hour.md) is a 3:03 soul/jazz
track at 88 BPM, built around the new **Amber suitcase** preset: touch-sensitive
tine synthesis, preamp/cabinet colour, compression, stereo tremolo, chorus and
room. Load `examples/amber-hour.json`, or render with
`node scripts/generate-amber-hour.mjs --render`.

For something deliberately uneventful, [Mezzanine](examples/mezzanine.md) is a
2:39 elevator bossa at 112 BPM: soft flute, nylon-style plucks, warm piano and
polite percussion in C major. Open `examples/mezzanine.json`, or render with
`node scripts/generate-mezzanine.mjs --render`.

For heavy Miami bass and b-boy electro, [Miami Pressure / B-Boy Voltage](examples/electro-packs.md)
adds twelve factory presets: booming 808s, snare, clap, cowbell, metallic hats,
two punchy basses, robot vowels and a laser. Open `examples/miami-pressure.json`
or `examples/bboy-voltage.json` for editable eight-bar grooves, or run
`node scripts/render-electro.mjs` for stereo WAV previews.

The [tiny track exporter](docs/tiny-export.md) generates a self-contained,
size-focused player with only `song_init` and `song_render`. It supports native
embedding and a minimal WASM target, with math operations as its only external
runtime dependencies.

The [global mixer](docs/mixer.md) provides channels and sends across groups, with a permanent
Mixer Sum, live stereo RMS/peak meters, and a shared mixer panel in the web editor.

The [generator showcase](examples/generator-showcase.json) auditions four new
sample-free voices: phase modulation with local feedback, triangle/saw/pulse
morphing, wooden mallets and struck metal. Their source nodes and controls are
described in the [audio toolkit](docs/audio-toolkit.md). Each kernel is optional
in tiny exports; unused sources do not bring their DSP into existing songs.

This is the first implementation of [PLAN.md](PLAN.md). It provides a usable engine and host integration, with explicit limits listed below. There is no legacy patch compatibility requirement.

## Build and test

On Windows, portable tools can be installed under the ignored `.tools` directory. Emscripten's installer needs Python on the first run; an installed SDK supplies its own Python afterward. No machine-wide installation is made.

```powershell
.\scripts\bootstrap.ps1
.\scripts\build.ps1 -Target all -Test
```

The Windows WASM script invokes the SDK's Python compiler entry point. Native binaries are in `build/native`; the WASM module and glue are in `build/wasm`. Bootstrap and CI pin Emscripten 4.0.23. An existing Unity WebGL Emscripten installation can also be selected with `scripts/build-wasm.ps1 -Toolchain <Emscripten-directory> -Test`; the script uses workspace-local configuration/cache and the installation's matching system libraries.

With existing native tools on other systems:

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native
ctest --test-dir build/native --output-on-failure
```

The root build now produces both `sqrctl` (CLI/audio host) and
`sqrctl_webserver` (HTTP/WebSocket host) on Windows and Linux. Server integration
tests require Python 3. To build the web editor alongside the server:

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_WEB=ON
cmake --build build/native --config Release --parallel 4
cmake --install build/native --config Release --prefix build/server-package
```

This requires Node/npm and produces a relocatable package with the server in
`bin` and editor assets in `share/sqrctl/web`. Run `sqrctl_webserver --live` and
open `http://127.0.0.1:8080/`; omit `--live` for a control-only server, or add
`--bind 0.0.0.0` for LAN access. On Windows the equivalent build command is
`scripts/build.ps1 -Target native -Web -Test`. See the
[server guide](hosts/server/README.md) for build options, audio devices and tests.

The native server also offers an opt-in [MCP endpoint](hosts/server/README.md#mcp-access).
Run `sqrctl_webserver --mcp` and connect a Streamable HTTP client to
`http://127.0.0.1:8080/mcp` to inspect/edit the shared patch and work with presets;
add `--live` for native playback control. MCP is loopback-only and needs no editor
assets or additional runtime dependencies.

Build `build/wasm/sqrctl.mjs` and `sqrctl.wasm` before building the web target
(the Windows `-Web` script does this automatically). Production editor bundles
include these files. A server without `--live` owns the shared patch while each
browser creates a WASM follower with independent playback, MIDI and metering.
With `--live`, playback stays on the native server.

MIDI input/output nodes can select browser-local devices or devices attached to
the live native server. Linux server MIDI uses ALSA (`libasound2-dev` at build
time); Windows uses WinMM. The [editor guide](web/README.md#midi-devices-and-parameter-controls)
also documents Ctrl/Alt stereo parameter editing and the updated properties panel.

Native Windows builds also host [VST3 instruments and effects](docs/vst3.md).
With a live server, add a `vst3` node in the browser to choose an installed
plugin, route stereo audio/MIDI and automate its parameters. The native CLI
supports offline rendering of these patches and `--vst3-list` discovery.

Both native hosts accept opt-in [OSC UDP control](docs/osc.md) for parameters,
tempo and native transport. Add `--osc-port 9000` to enable a localhost listener,
or explicitly use `--osc-bind 0.0.0.0` for a trusted LAN controller. Parameter
edits also appear in connected browser editors; standalone WASM has no UDP listener.
The `osc.output` node sends patch signals to other OSC software through a live
native host, with continuous or triggered sending and an editor configuration panel.

With an activated Emscripten SDK:

```sh
emcmake cmake -S . -B build/wasm -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_NATIVE_HOST=OFF
cmake --build build/wasm
node build/wasm/sqrctl_tests.js
```

The same behavior suite runs natively and in WASM. It covers compilation, signal/MIDI behavior, state retention, protocol failure cases, replication, spectral alias rejection, envelope timing, filter response, polyphonic sequencing, and parameter automation. Allocation instrumentation checks that the tested audio callback paths allocate and free no memory. Separate checks prepare/render 32 instruments with eight held voices each and the complete automated track. Timing measurements have no machine-independent pass threshold.

Additional integration checks:

```sh
node scripts/parity-test.mjs
node scripts/parity-test.mjs examples/track.json 32
node scripts/sample-parity.mjs
node scripts/sample-memory.mjs
npm install
npx playwright install chromium
npm run test:browser
```

The parity test compares native/WASM documents and stereo audio rendered with different callback sizes. Its default is 12,000 frames; optional patch and duration arguments exercise a complete arrangement. The browser test starts a temporary loopback HTTP server and exercises a real, silent AudioWorklet, including parameter changes, structural updates, suspend/resume, and the eight-instrument track. `SQRCTL_BROWSER` may select an installed Chromium/Edge executable; `SQRCTL_PLAYWRIGHT` may select an existing Playwright package.

### Local validation, 2026-09-11

- Windows native build: LLVM MinGW 23.1.1 / CMake 4.4.3; 64 behavior tests, the steady/modulated 32-instrument capacity checks, and the automated-track check passed.
- WASM build: Unity's installed Emscripten 4.0.20-git toolchain; the same 64 tests, both capacity checks and automated-track check passed under Node 26.4.0.
- Callback allocation/free instrumentation reported zero for all tested render paths on both targets.
- Native/WASM parity: matching documents, zero sample difference for the 12,000-frame basic patch, and maximum absolute difference 4.47e-8 over the complete 32-second automated track (1,536,000 stereo frames). WASM used irregular callback sizes.
- Headless Edge AudioWorklet: silent audio rendering, rejected invalid edits, parameter updates, structural replacement, suspend/resume, wired automation and return to stored defaults after disconnecting, the eight-instrument track, and metadata updates with zero AudioContext suspensions passed.
- Three-minute sequencing regression: exact expected sample positions under both one-sample and 32-sample scheduling. Note-clock accumulation uses compensated summation.
- Native audio device enumeration and silent playback startup/shutdown passed. Offline sequenced instrument rendering passed.

There were no physical MIDI input devices connected, so physical MIDI exchange and hot-plug behavior remain unverified. Virtual MIDI routing, ownership, output dispatch, disconnection, and queue overflow are covered by the engine tests. CI workflows are provided for Windows/Linux native and Linux Emscripten/browser validation, but have not been run remotely. [DSP_PERFORMANCE.md](DSP_PERFORMANCE.md) records the local benchmark results. Device deadline stress, sanitizer coverage, and broader hardware measurements remain future validation work.

## Native host

```powershell
.\build\native\sqrctl.exe --patch examples/basic.json --render out.wav --seconds 2
.\build\native\sqrctl.exe --patch examples/instrument.json --render sequence.wav --seconds 4
.\build\native\sqrctl.exe --patch examples/track.json --render track.wav --seconds 32
.\build\native\sqrctl.exe --devices
.\build\native\sqrctl.exe --patch examples/basic.json --live
.\build\native\sqrctl.exe --live --capture --audio-in 0 --audio-out 0 --midi-in 0
.\build\native\sqrctl.exe --patch examples/basic.json --dump
```

The live host uses 48 kHz stereo device I/O; offline rendering and the core accept 8–192 kHz and up to 32 channels. Audio is handled by miniaudio. Physical MIDI uses Windows WinMM; virtual MIDI through the bus is portable. The host lists available devices and can open selected audio and MIDI devices. Selected MIDI devices register endpoint nodes owned by `native-hardware`; query a snapshot for their node IDs and connect them normally.

Without `--render` or `--dump`, the host accepts one JSON request per stdin line and emits responses/events on stdout. Logs use stderr. `--live` enables audio processing; otherwise the CLI operates as a control-only engine. Closing stdin stops the host. `--run-seconds N` runs a bounded host session without stdin for integration checks.

Files containing `operations` are construction batches, as in the examples. A saved snapshot has `format: 1` and is loaded as a document. Loading resets physical-device availability and assigns fresh node incarnations to reject stale performance events. Offline WAV output is interleaved IEEE float32.

## Control protocol

Every request has `v: 1`, `kind: "request"`, a string `requestId`, `method`, and optional `params`. A host assigns a session identity; client JSON cannot assert ownership of another session. Responses have the same request ID, `ok`, and either `result` or a structured `error`.

```json
{"v":1,"kind":"request","requestId":"edit-1","method":"transaction","params":{"operations":[{"op":"parameter.set","nodeId":"osc","portId":"frequency","values":[220,221]}]}}
```

| Method | Parameters / result |
| --- | --- |
| `hello` | Protocol, role, epoch, revision, limits, `audio.live` renderer capability |
| `types` | Available node types and signal/MIDI ports |
| `snapshot` | Complete serializable document |
| `status` | Desired/active revisions, local frame position, dropped-event count |
| `plan` | Local compilation diagnostics, including implicit add count |
| `transaction` | `operations`, optional decimal-string `expectedRevision` |
| `document.load` | `document` snapshot |
| `subscribe` | `target: {kind: node/group/document, id}`, optional `recursive` |
| `unsubscribe` | `subscriptionId` |
| `parameter.schedule` | `nodeId`, `portId`, full-width `values`, decimal-string local `frame`; transient |
| `transport` | Local `action: play/stop/panic/seek`; seek uses `beat` |
| `sequencer.launch` | Local `actions: [{nodeId, action: launch/stop/return, patternId?, loop?}]`, `quantization` in beats (0 = now) |
| `sequencer.record` | Local `action: start/stop`; start quantization defaults to 4 beats; optional `nodeId` records that sequencer's MIDI input instead of Live launches |
| `sequencer.take` | Latest local take, including ready-to-apply transaction `operations` when finished |
| `device.register` | `deviceKey`, `direction: input/output`, optional `name`, `parent`, `nodeId` for rebinding; `takeOver: true` explicitly replaces an existing endpoint's active owner |
| `device.unregister` | `nodeId`; owning session releases the endpoint and its notes, retaining the node and wiring |
| `midi.note` | `nodeId`, decimal-string `incarnation`, integer `note` and `velocity` (0..127; velocity 0 releases). Session-local virtual notes; no device registration required. |
| `midi.send` | `nodeId`, decimal-string producer `sequence`, `events: [{data, frame?}]` |
| `asset.put` | Immutable host-assigned `id` and mono float32 `samples` at the engine sample rate |
| `preset.capture` | `nodeId` of a group/instrument, `presetId`, `title`, optional `description`, `tags`; returns `preset`, port `summary`, and `warnings` |
| `preset.validate` | `preset` package; returns derived requirements and public ports without editing the document |
| `preset.instantiate` | `preset`, optional `parent` (default root), `position: [x,y]`, `expectedRevision`; returns `rootId`, `idMap`, document `revision` |

`hello.presetFormats` advertises supported package versions. Presets use
`format: "sqrctl.preset", version: 1` with `id`, immutable revision label, title,
description, tags, an empty `assets` array, derived `requirements`, and
`graph: {root, nodes, connections}`. Package nodes have local IDs, no incarnations,
and a root group/instrument whose parent is empty. Insertion copies the definition
with fresh IDs and incarnations in one authoritative commit; the library is not
needed to load the resulting patch. Version 1 supports synthesis presets up to
900 KB / 480 nodes and connections combined. Hardware endpoints and sample nodes
must remain outside these presets. See [PRESETS.md](PRESETS.md) for the design.

Unregistering or disconnecting clears device ownership and marks the endpoint offline;
the node ID and connections remain intact. Register an existing `nodeId` to claim it
again. Taking over an available endpoint requires `takeOver: true`, cancels the
previous input owner's held and scheduled notes, and emits `device.released` to
that owner. Later MIDI sends from the old session are rejected. Registration
returns `nodeId`, `source`, and the host-assigned `owner`; omitting `name` preserves
the existing node name.

Transactions support `node.create`, `node.delete`, `node.move`, `node.rename`, `node.data`, `node.metadata.set`, `node.metadata.delete`, `parameter.set`, `parameter.delete`, `connect`, `disconnect`, and `document.data`. See the example patches for exact construction fields. Connected input defaults remain stored but do not contribute to the connected signal. Moving connected nodes across group boundaries requires rewiring in the same transaction.

Every document includes a permanent `master` node under `root`. It cannot be
created, deleted, reparented or included in a preset. Its `audio` input feeds the
audio output, and its mono `bpm` input defaults to 120 (stored range 1–1000).
Set tempo using `parameter.set` with `nodeId: "master"`, `portId: "bpm"`, and
`values: [137]`, or connect any signal, including automation, to that input.
The renderer samples the first signal channel after each render quantum, clamps
finite values to 1–1000, and retains the previous tempo for non-finite signals.
BPM changes are not sample accurate. Documents no longer contain `transport`,
and transport tempo commands are removed. Additional `audio.output` nodes
remain additive output sinks.

`parameter.delete` takes `nodeId` and `portId` and removes a stored override, restoring the port's default. It rejects an absent override. When the effective channel width is unchanged it uses the same parameter event path as `parameter.set`. When removing or renaming a group input, remove its old parent override and update external connections in the same atomic transaction.

Each node, including groups and device endpoints, has a persisted `metadata` object for arbitrary frontend/subscriber JSON. Supply it on `node.create`, then update individual top-level keys in ordinary transactions:

```json
{
  "operations": [
    {
      "op": "node.metadata.set",
      "id": "osc",
      "key": "org.example.editor",
      "value": { "position": [120, 80], "colour": "blue", "collapsed": false }
    }
  ]
}
```

`node.metadata.delete` takes `id` and `key`. Setting `null` stores a JSON null; deletion is explicit and is harmless if the key is absent. A set replaces that key's entire value, preserving other keys. Use namespaced keys by convention; they are not permissions. The master orders conflicting edits, and `expectedRevision` provides an optional optimistic concurrency check. Keys contain 1–256 UTF-8 bytes; the whole serialized metadata object is limited to 64 KiB per node. Missing metadata loads as `{}`. Metadata is included in snapshots, filtered subscriptions, save/load and follower replication. It has no DSP semantics: metadata-only transactions neither rebuild/install an audio plan nor send render events, including on rendering followers and the browser host. The document revision advances even when the active render-plan revision is unchanged. Node `data` continues to hold engine-defined operator settings.

`status` includes the renderer's `beat` (zero-based musical position), `tempo` (current BPM), and `playing` state alongside `frame`, revision and event counters. These values are published at audio callback boundaries and are `null` on a control-only engine. The browser's local/follower host supplies them from its AudioWorklet. Stopping holds the beat position; seeking updates it on the next render callback.

Subscriptions always begin with `state.snapshot`. Later `state.changed` events contain RFC 6902 JSON patches against that exact subscription's previous document. Whole-document subscriptions receive the persisted document shape; filtered subscriptions receive `nodes`, `connections`, and external endpoint references. Group subscriptions include their target and direct children, or all descendants when recursive. Removal of the watched root emits `state.removed`.

Each subscription has a consecutive delivery `sequence`; revisions may skip on filtered views. A full outbox emits `resync_required` and removes the affected session's subscriptions. Resubscribe for a fresh snapshot. The implementation uses resnapshot recovery, not an unbounded event journal. Up to 256 completed requests per session are cached for retry deduplication; retries outside that window require reconciliation.

Parameter edits with unchanged channel width use a typed event path and a 3 ms smoothing time, without recompiling the active graph. Manual smoothing advances once per parameter as the engine renders, including while instrument voices are inactive; new voices inherit the current value. `parameter.schedule` changes performance state without changing the saved tree. An enabled automation node produces its curve at the out port during transport playback. Structural edits prepare before commit and activate at a render boundary; parameter events wait for the topology they address. Tempo is shared document state; play/stop/seek and live MIDI are local performance operations relayed to the master.

MIDI uses standard packed short messages: status in bits 0–7, data1 in 8–15, data2 in 16–23. Example note-on: `0x90 | (60 << 8) | (100 << 16)`. The JSON form uses an integer, not hexadecimal text. An omitted frame means the next render opportunity. Scheduled events use the receiving renderer's local frame clock; the host must map external clocks. Late events execute at the next opportunity. MIDI note-on velocity zero is note-off. Disconnect/unregister clears that source's held and scheduled notes; queue overflow has a reserved panic path. Output adapters must reset their endpoints on `midi.panic` or `resync_required`; the native adapter does this.

## Embedding and replication

`include/sqrctl/engine.hpp` exposes `Engine`, `Document`, and the compiler. `include/sqrctl/render.hpp` exposes the renderer without JSON or OS dependencies. The flat C API is in `include/sqrctl/c_api.h` and is also exported to WASM.

Use exactly one control producer for an engine. Call `submit`/`poll`/`service` on that control thread; call `Renderer::process` on the audio thread with caller-owned planar buffers. Allocate a renderer on the heap. Stop audio before destroying the engine. `service()` reclaims retired plans and drains MIDI output. No host callback is invoked by the renderer.

A master can have multiple clients and slaves. A slave sends local edit requests upstream and only updates its tree from accepted master events:

```cpp
sqrctl::Engine master({48000, false, false});
sqrctl::Engine slave({48000, false, true});
slave.connect_upstream();
// A transport/in-memory link pumps these queues until idle:
sqrctl::Json message;
while (slave.poll_upstream(message)) master.submit("peer", message);
while (master.poll("peer", message)) slave.receive_upstream(message);
```

Repeat that pump after changes. `master.disconnect("peer")` marks its contributed devices offline; call `slave.disconnect_upstream()` on link loss. Reconnection creates a new snapshot subscription. The internal `relay` envelope scopes each follower client beneath its connection. Graph edits, document loads, preset insertions and device registration go upstream. `transport`, `midi.send`, `midi.note`, `parameter.schedule`, monitoring and status stay local. Device bindings are shared; physical MIDI is accepted only for endpoints registered through that follower, while virtual notes can play any MIDI input locally, and its MIDI output is delivered only to those local owners. A simple client can instead speak directly to the server without instantiating a follower.

Set `render: true` on a C++ follower to render its mirrored tree locally. With `render: false`, it prepares binary plans and emits runtime events for an external renderer, as used by the browser worker/AudioWorklet. Tree replication does not exchange call lists or DSP state. Performance clocks remain independent. `asset.put` supplies assets locally to each instance; only references are replicated. The browser adapter sends uploaded assets to both its follower and server. Supplying a missing asset retries local preparation. The C API includes upstream connect/disconnect/poll/receive calls.

## Browser host

`hosts/wasm/host.mjs` supplies a thin worker/AudioWorklet adapter:

```js
import { SqrctlHost } from './hosts/wasm/host.mjs';
const synth = await SqrctlHost.create();
await synth.request('transaction', patch); // { operations: [...] }
await synth.start({ audible: true });       // call from a user gesture
synth.addEventListener('message', event => console.log(event.detail));
// await synth.close() when finished
```

Serve the workspace or package the module URLs equivalently. WASM must be served with `application/wasm`. This baseline does not require shared memory or cross-origin isolation. The host is silent by default; tests render without making sound. An existing AudioContext may be passed to `create`, but this initial adapter manages suspension and closes that context on `close`.

JSON handling/compilation happens in the worker. The worklet receives a validated binary plan with kernel IDs and offsets. A structural edit briefly suspends the AudioContext for allocation/preparation, installs the plan, then resumes it. Note-pattern edits compile only sequence data in the worker and transfer it without rebuilding the DSP graph or suspending audio, including on WebSocket followers. Unchanged held notes and Live launch timing survive these updates. Parameter/MIDI events continue through a bounded runtime path while playing. Worklet buffer views are preallocated for quanta of 1–1024 frames. This is not yet an uninterrupted browser graph-editing implementation; preallocated incremental plan ingestion is future work.

## DSP and sequencing

[Sampler](docs/samples.md) loads mono and stereo WAVs by content ID. Drop a
WAV in Patch, audition it and drag the waveform handles to trim or loop it.
Each `sample` node has one cursor per voice. Use **Make instrument** on a
new root sampler to play it from a keyboard.
Drop a WAV into [Arrange or Live](docs/samples.md#wave-lanes) to create a
Wave lane with a mixer channel. Trim and loop placements in Arrange, or
edit the source range and beat length shared by linked clips. Playback
follows tempo by changing speed and pitch together.
Open [Samples](docs/samples.md#sample-library) to scan WAV folders, search by
tag, audition and drag sounds into Patch, Arrange or Live. The
[sample update plan](SAMPLES.md) covers portable song bundles.
[DSP_PERFORMANCE.md](DSP_PERFORMANCE.md) records the
synthesis algorithms, numerical checks and benchmark procedure.

Core node types include:

| Function | Types |
| --- | --- |
| Structure | `master`, `group`, `instrument`, `group.input`, `group.output` |
| Sources | `constant`, `oscillator` (sine/PolyBLEP saw), `pulse` (PolyBLEP), `noise`, `sample` |
| Math and effects | `frac`, `add`, `multiply`, `gain`, `clip`, `filter` (one-pole lowpass), `filter.crossover` (24 dB/octave), `filter.svf` (resonant lowpass/highpass/bandpass/notch), `delay`, `feedback` |
| Voice control | `note` (pitch/gate/velocity), `envelope` (exponential AR), `adsr` (linear stages) |
| Channels and I/O | `channel.map`, `channel.merge`, `channel.sum`, `audio.input`, `audio.output` |
| External control | `osc.output` (native UDP; continuous or triggered, 1–32 arguments) |
| MIDI and sequencing | `midi.input`, `midi.output`, `midi.merge`, `midi.transpose`, `midi.filter`, `sequencer`, `sequencer.wave`, `automation`, `transport.beats` |

### Frequency crossover

`filter.crossover` splits `in` into `low` and `high` with a fourth-order Linkwitz–Riley filter. The `frequency` input sets the split in Hz (default 1000) and accepts modulation. Each band is down 6 dB at the split. At a fixed frequency, adding the two bands at unity gain gives a flat magnitude response with a phase shift.

For a three-band EQ, split at 250 Hz, then split the high band at 2500 Hz. To match phase before mixing, pass the low band through another 2500 Hz crossover and add both of its outputs. Apply separate gains to the resulting low, mid and high bands.

### Sequencer patterns

`sequencer` has MIDI `in` and `out` ports. Connect a keyboard to `in` and an instrument to `out` for live monitoring and note recording. Its pattern bank is shared by the global **Live** and **Arrange** workspaces:

```json
{
  "patterns": [{
    "id": "a", "name": "Verse", "length": 4, "loop": true,
    "notes": [
      { "beat": 0, "duration": 2, "note": 60, "velocity": 100, "channel": 0 },
      { "beat": 2, "duration": 1, "note": 67, "velocity": 85, "channel": 0 }
    ]
  }],
  "slots": ["a", null, "a"],
  "clips": [{ "id": "intro", "pattern": "a", "beat": 0, "length": 16, "offset": 0, "loop": true, "transpose": 0 }]
}
```

`length` and placements use beats. Each note fits within its pattern; empty patterns are valid. Live slots reference pattern IDs; empty slots leave playback unchanged. Arrangement clips reference the same patterns and cannot overlap in one lane. Clip length can repeat or trim a pattern. **Make unique** creates an independent variation. Same-beat note-offs precede note-ons; identical pitches have separate identities for internal voice release. External MIDI 1.0 cannot carry those identities.

Live launches use the renderer's shared clock and can be quantized individually or as a scene. Live takes over a lane until **Return to arrangement**; stopped Live lanes stay silent. Stop and seek clear overrides and held notes. Seek/offsets skip notes whose onset is earlier; note chasing is not implemented. Unchanged lanes and Live patterns retain playback across graph replacement, including saving a take. Editing note data updates the existing renderer: unchanged sustained notes keep playing, moved/deleted held notes are released, and future notes follow the new timing. Other MIDI voices and DSP state remain intact. Transactions that also change wiring or other operator settings still use normal graph replacement.

**Record** captures Live launches and stops into arrangement clips, copying the played pattern contents. Finishing inserts the complete take as one undoable edit. The red button in an empty MIDI slot records incoming notes into a new pattern, including velocity, channel and sustain duration. Recording and **Preview pattern** start at the next four-beat bar boundary, matching the default Live launch timing; at beat zero they start immediately. A queued recording shows **Next bar…** and can be cancelled before it begins. Recording currently uses fixed tempo and locks patch edits. See [the sequencing guide](docs/sequencing.md) for the workflow, schema, limits and remaining work.

`examples/track.json` contains an eight-instrument, 64-beat arrangement at 128 BPM, including synthesized drums, shared effects, master fade, looping bass-filter and pulse-width automation, and stepped echo levels. It needs no sample assets. `node scripts/generate-track.mjs` regenerates it.

### Beat-synced modulation

`transport.beats` outputs the playback position in beats on `out`. It follows tempo changes and seeks sample by sample and holds its position while stopped. Its `phase` output wraps from 0 to 1 each beat, calculated before rounding the position to a float for better precision on long timelines.

For a sine LFO, connect `phase` to the `phase` input of `oscillator.phase` and set its frequency to 0 Hz. For one cycle every four beats, send `out` through `multiply` by 0.25 and then `frac` into that same phase input. The `frac` node computes `x - floor(x)` per channel.

### Automation signals

Create an `automation` node with the following `data`, then wire its `out` signal to an input such as a filter's `cutoff`. One output can drive multiple inputs, pass through groups, or be combined with other signals using ordinary math nodes. No target node or parameter is configured on the automation node.

```json
{
  "length": 16,
  "loop": true,
  "enabled": true,
  "interpolation": "linear",
  "points": [
    { "beat": 0, "values": [450] },
    { "beat": 8, "values": [1600] },
    { "beat": 16, "values": [450] }
  ]
}
```

Points start at beat zero, have strictly increasing beat positions, and fit within `length`. Every values array has the same width (1–32 channels), which determines the output width. The editor offers mono, stereo and multichannel output, a curve preview, and numeric point editing. `linear` interpolates each channel; `hold` keeps a point's value until the next point. A non-looping lane holds its last value. A looping lane returns to beat zero at its length; a point at the end serves as a ramp endpoint. `loop` defaults to false, `enabled` to true and interpolation to `linear`.

During transport playback the output supplies sample-accurate values, with no additional parameter smoothing. Tempo changes and seeks change its position on the beat timeline. Stopped or disabled automation outputs the first point. All voices read the same transport-driven curve, including voices started partway through playback. Automation edits preserve held notes and evaluate the new curve at the current transport position on activation. Output does not overwrite saved parameters or generate per-sample JSON changes. Copying or saving an automation group as a preset creates independent instances as with any other signal source.

Automation has only the signal-output form. Direct-target automation is not supported. The bundled track uses ordinary wires for every automation connection.

Automation also supports `patterns`, `slots` and `clips` in the bank shape above. Each pattern contains `length`, `points` and `interpolation` instead of notes, and every pattern has the same channel width. Bank `idle` values define the output when stopped or outside clips. Automation can launch independently or with the note patterns in a scene. A Live one-shot returns to the arranged curve at the current song position; explicit Stop uses idle values. Recording Live automation launches creates arrangement clips. Recording knob gestures, curved interpolation and touch/latch modes remain future work.

### Pattern editors

Automation and sequencer nodes show compact previews on the canvas. Double-click a node, press Enter on a selected node, or click its preview to open the larger editor. Properties also has an Open editor button.

- **Automation:** double-click the graph to add a point; drag to move it. Choose the channel, linear/hold interpolation, beat snap and value range. Precise numeric editing is available below the graph. Beat zero is fixed; points cannot cross their neighbours. Adding a point interpolates the other channels so their curves remain continuous.
- **Sequencer:** use the piano roll to draw, move and resize notes. Set pitch, duration, velocity and MIDI channel numerically; duplicate or delete notes, or clear the pattern. Empty spaces are rests. Adjust the visible beat window and pitch range for longer patterns. Step patterns open as equivalent note events, preserving rests and gate timing; applying stores the event form. Arrangement placements, repeats, transposition and song length remain editable.

Edits stay in a local draft until **Apply changes** (Ctrl/Cmd+Enter). Each application is one graph undo step. **Discard & close** or Escape discards an unapplied draft. Transport and audible controls are available in the editor. If the node settings change in another session, the editor preserves the draft and requires a reload before it can replace those settings.

### Connection activity and scopes

Connection indicators reflect live signal level or MIDI events. Select one wire to inspect it in the properties panel: signal connections have a stereo waveform, peak, RMS and current value; MIDI connections show the latest message after routing filters and transposition. Constant control values appear as a steady line. Silent or unrendered wires remain idle.

**Stabilize** estimates periodicity and aligns two cycles at a rising crossing, producing a stationary waveform for regular signals. It falls back to a free-running view for noise, ramps and other signals without a reliable period. **Freeze** holds the waveform; the time-window control selects the free-running span. Scope captures are approximate (up to 12 kHz, 1024 samples, first two channels); frequency estimates are intended for roughly 35–2500 Hz. Inside an instrument, the scope follows the newest sounding voice, while the activity peak covers all voices.

The editor polls `monitor.read` with `{ "edges": ["connection-id"], "scope": "connection-id" }`. Monitoring is transient, with no graph edits, subscriptions or undo entries. The renderer uses preallocated buffers and bounded queues; it captures existing compiled buffers without adding DSP operators. Up to 256 visible connections and four scopes can be watched across eight sessions. Watches expire after two seconds without refresh. Native engines expose the same data through WebSocket; control-only servers report that monitoring is unavailable. WASM obtains it directly from its AudioWorklet. Live monitor responses are not retained in the request replay cache.

### Feedback delay example

Load [`examples/feedback-delay.json`](examples/feedback-delay.json), press **Play**, and enable **Audible** when using the local browser engine. The patch plays a short pluck every four beats with fading stereo echoes. A wired automation node varies the wet level. Double-click **Feedback delay** to inspect the numbered nodes; the breadcrumb returns to Root.

The **Feedback delay** preset in the editor's Presets tab provides the same effect for other patches. Connect `in` and `out`; `seconds` sets left/right delay times, `repeats` sets the return gain, and `wet` sets the echo level. Set repeats to 0 for a single echo or 0.5 for successively quieter repeats. Keep the return gain below 1 for a decaying loop.

```text
dry ──► add ──► delay ──┬──► wet gain ──► output (plus dry)
         ▲             │
         └─ feedback ◄─ repeat gain
```

`feedback` is a **32-sample memory**, about 0.67 ms at 48 kHz. It makes the cyclic wiring valid by returning earlier samples; the `delay` node supplies the audible echo time (up to two seconds). Repeats are separated by the delay time plus 32 samples. In this example the delay's own `feedback` parameter is 0 because repeats use the external loop. Set the feedback node's **Channels** to match the loop (2 in this stereo example); it defaults to mono.

`node scripts/generate-feedback-delay.mjs` regenerates the example and its built-in preset together.

## Compiler and current bounds

The [audio toolkit and factory library](docs/audio-toolkit.md) adds linked dynamics, anti-aliased shaping, fractional rubberband delays, string synthesis, modulation and stereo reverb. Load `examples/factory-showcase.json` to try a complete arrangement, or insert individual groups from the preset browser.

The built-in library contains 126 presets. Search **Presets** for **Race Condition**, **Someone Else Is Here** or **Night Ferry** to find each track’s instruments, percussion and effects. Try **Glass key**, **Anglepoise** or **Pool lights** with a keyboard, then run the audio through **Dotted echo** and lower its mix for a blend of dry sound and repeats.

Start with Starter synth, Level control and Resonant lowpass. Try Amber suitcase, PWM strings, Silk phaser and Touch wah for richer sounds. Phase metal, Morph reed, Wooden modes and Struck alloy demonstrate the new sound generators. Spectral drift, Drawbar glass, Vowel current and Prism pluck add procedural wavetables with a harmonic editor and curved ADSR. Audition them in the [wavetable showcase](examples/wavetable-showcase.json). Punch kick, Brush snare, Dust shaker, Dispersive wire, Double course and Rosin wash demonstrate one-shot percussion, colored noise and richer strings in the [percussion/string showcase](examples/percussion-strings-showcase.json). The **MIDI** category includes chords, arpeggiation, octave layering, keyboard splitting, CC mapping and signal-to-note conversion. The [MIDI guide](docs/midi.md) links three playable examples that demonstrate these with synths and effects.

The compiler follows output dependencies, eliminates group/routing wrappers, expands channels, inserts adds and MIDI fan-in routes, and folds immutable constant math. Mutable parameters remain runtime bindings. Ordinary signal inputs expand cyclically to the widest input; merging/reduction is explicit. The renderer executes operators in blocks of up to 32 samples, splitting at MIDI, parameter and sequencer event boundaries. Signals still support per-sample modulation and irregular host callbacks. Feedback retains a fixed 32-sample delay.

Preparation binds parameter inputs to shared buffers and removes parameter instructions from per-voice execution. Manual smoothing and automation run once per parameter/channel per block, then all voices read those buffers. The `plan` response includes `sharedParameters`, `expandedOperators`, `renderCalls` and `automationLanes` for diagnosing the resulting workload. Timed manual updates find their parameter by stable key rather than scanning every voice.

Default limits include 512 document nodes, 2048 connections, 32 channels, 2048 instructions per program, 32 instrument instances, 32 voices per instrument, 65,536 expanded voice instructions, 512 MIDI routes, 4096 scheduled live events, and 32 MiB of prepared DSP state and legacy inline samples. Imported WAVs use a separate budget of 16 MiB in WASM or 256 MiB on native, with up to 128 distinct assets per plan.

Each of up to 64 sequencers permits 1024 source notes/steps, 256 placements and 16,384 expanded note events; the plan permits 65,536 sequence events in total. Compiled note events do not consume the live-event queue. Runtime ingestion is capped per callback. Compiler/resource failures preserve the prior master document and plan. A slave with an unsupported local plan still advances its shared tree and reports local execution failure.

Automation is bounded to 128 lanes, 4096 points per lane, 16,384 points and 262,144 scalar values in total. These limits also apply when decoding and preparing a transferred render plan. There are no per-point allocations in the audio callback.

The internal binary render-plan format is version 17 with external sample descriptors, per-node playback regions and Wave banks. Rebuild the worker and renderer together. Document and JSON protocol versions remain 1. Render plans are local execution artifacts and are never the replication format.

Current boundaries: no nested instruments, zero-delay feedback, SysEx/UMP, third-party plugin hosting, automatic clock synchronization, automatic physical-device rebinding, remote audio streaming, or asset transfer protocol. The web editor and native HTTP/WebSocket server are included. Physical MIDI is Windows-only in the CLI host adapter. Broader DSP coverage, tighter CPU budgets, and more optimizer passes remain extensions.

Third-party licenses and pinned header versions are in `third_party/README.md`.

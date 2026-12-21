# Engine reference

## Native host

The `sqrctl` CLI uses miniaudio for 48 kHz stereo device I/O. Offline rendering supports
8–192 kHz and up to 32 channels. Use `--devices` to enumerate audio and MIDI devices.
Physical MIDI uses WinMM on Windows. The CLI registers selected endpoints under
`native-hardware`. Query `snapshot` for their node IDs.

By default, `sqrctl` reads one JSON request per line on stdin, writes responses and events
to stdout, and logs to stderr. Closing stdin stops the host. Use `--live` for audio
playback or `--run-seconds N` for a timed session without stdin. `--render` and `--dump`
bypass the interactive session.

Files containing `operations` are construction batches. A saved snapshot has `format: 1`
and is loaded as a document. Loading resets physical-device availability and assigns fresh
node incarnations to reject stale performance events. Offline WAV output is interleaved
IEEE float32.

## Control protocol

A request contains `v: 1`, `kind: "request"`, a string `requestId`, a `method` and
optional `params`. The host assigns the session identity. Responses include the same
request ID, `ok` and either `result` or a structured `error`. Send this line to
the CLI to set the master tempo to 137 BPM.

```json
{"v":1,"kind":"request","requestId":"edit-1","method":"transaction","params":{"operations":[{"op":"parameter.set","nodeId":"master","portId":"bpm","values":[137]}]}}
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
| `parameter.schedule` | `nodeId`, `portId`, full-width `values`, decimal-string local `frame` (transient) |
| `transport` | Local `action: play/stop/panic/seek`. Seeking uses `beat` |
| `sequencer.launch` | Local `actions: [{nodeId, action: launch/stop/return, patternId?, loop?}]`, `quantization` in beats (0 = now) |
| `sequencer.record` | Local `action: start/stop` with optional `nodeId` for MIDI capture. Start quantization defaults to four beats. |
| `sequencer.take` | Latest local take, including ready-to-apply transaction `operations` when finished |
| `device.register` | `deviceKey`, `direction: input/output`, optional `name`, `parent`, `nodeId` for rebinding. `takeOver: true` explicitly replaces an existing endpoint's active owner |
| `device.unregister` | `nodeId`. The owning session releases the endpoint and its notes, retaining the node and wiring |
| `midi.note` | `nodeId`, decimal-string `incarnation`, integer `note` and `velocity` (0–127). Virtual notes belong to the session. Velocity zero releases the note. |
| `midi.send` | `nodeId`, decimal-string producer `sequence`, `events: [{data, frame?}]` |
| `midi.control` | Send packed MIDI to a sequencer or MIDI input without registering a device. |
| `monitor.read` | Read signal levels or capture audio and MIDI on selected connections. |
| `asset.put` | Immutable host-assigned `id` and mono float32 `samples` at the engine sample rate |
| `preset.capture` | `nodeId` of a group/instrument, `presetId`, `title`, optional `description`, `tags`. Returns `preset`, port `summary`, and `warnings` |
| `preset.validate` | `preset` package. Returns derived requirements and public ports without editing the document |
| `preset.instantiate` | `preset`, optional `parent` (default root), `position: [x,y]`, `expectedRevision`. Returns `rootId`, `idMap`, document `revision` |

See [sequencing](sequencing.md#protocol) for launch and recording options and
[samples](samples.md) for WAV import and storage.

### Presets

`hello.presetFormats` advertises supported package versions. Presets use
`format: "sqrctl.preset", version: 1` with `id`, immutable revision label, title,
description, tags, an empty `assets` array, derived `requirements`, and
`graph: {root, nodes, connections}`. Package nodes have local IDs, no incarnations,
and a root group/instrument whose parent is empty. Insertion copies the definition
with fresh IDs and incarnations in one authoritative commit. The library is no longer
needed to load the resulting patch. Version 1 supports synthesis presets up to
900 KB (900,000 bytes of compact JSON). Hardware endpoints and sample nodes
must remain outside these presets.

### Device ownership and MIDI

Unregistering or disconnecting clears device ownership and marks the endpoint offline.
The node ID and connections remain intact. Register an existing `nodeId` to claim it
again. Taking over an available endpoint requires `takeOver: true`, cancels the
previous input owner's held and scheduled notes, and emits `device.released` to
that owner. Later MIDI sends from the old session are rejected. Registration
returns `nodeId`, `source`, and the host-assigned `owner`. Omitting `name` preserves
the existing node name.

Pack a MIDI short message as an integer with status in bits 0–7, data1 in bits 8–15 and
data2 in bits 16–23. A note-on for middle C at velocity 100 is
`0x90 | (60 << 8) | (100 << 16)`. Use the resulting integer in JSON. Map timestamps to the
receiving renderer’s frame clock. Late events and events without a frame execute at the
next opportunity.

Disconnecting or unregistering clears the source’s held and scheduled notes. Queue
overflow has a reserved panic path. Output adapters must reset their endpoints on
`midi.panic` or `resync_required`.

### Transactions

Transactions support `node.create`, `node.delete`, `node.move`, `node.rename`,
`node.data`, `node.metadata.set`, `node.metadata.delete`, `parameter.set`,
`parameter.delete`, `connect`, `disconnect`, and `document.data`. Connected input defaults
remain stored but do not contribute to the connected signal. Moving connected nodes across
group boundaries requires rewiring in the same transaction.

Every document includes a permanent `master` node under `root`. It cannot be
created, deleted, reparented or included in a preset. Its `audio` input feeds the
audio output, and its mono `bpm` input defaults to 120 (stored range 1–1000).
Set tempo using `parameter.set` with `nodeId: "master"`, `portId: "bpm"`, and
`values: [137]`, or connect any signal, including automation, to that input.
The renderer samples the first signal channel after each render quantum, clamps
finite values to 1–1000, and retains the previous tempo for non-finite signals.
BPM changes are not sample accurate. Additional `audio.output` nodes remain additive
output sinks.

`parameter.delete` takes `nodeId` and `portId` and removes a stored override, restoring
the port's default. It rejects an absent override. When the effective channel width is
unchanged it uses the same parameter event path as `parameter.set`. When removing or
renaming a group input, remove its old parent override and update external connections in
the same atomic transaction.

Parameter edits that preserve channel width use a 3 ms smoothing interval and leave the
graph compiled. Smoothing continues while voices are inactive, so new voices inherit the
current value. `parameter.schedule` affects playback without changing the saved tree.
Structural edits prepare before commit and activate at a render boundary. Parameter events
wait for the corresponding topology.

### Node metadata

Each node, including groups and device endpoints, can store arbitrary JSON in `metadata`.
Supply it on `node.create` or update individual keys in a transaction.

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

`node.metadata.set` replaces one key’s entire value. Setting `null` stores a JSON null.
`node.metadata.delete` takes `id` and `key` and ignores missing keys. Keys occupy 1–256
UTF-8 bytes and the serialized object is limited to 64 KiB per node. Missing metadata
loads as `{}`. Namespacing keys does not restrict access.

The master orders conflicting edits. Use `expectedRevision` for optimistic concurrency.
Snapshots, filtered subscriptions, saved documents and followers include metadata.
Metadata-only transactions advance the document revision without rebuilding the render
plan or sending render events. Node `data` holds operator settings.

### Status and subscriptions

`status` includes the renderer's `beat` (zero-based musical position), `tempo` (current
BPM), and `playing` state alongside `frame`, revision and event counters. These values are
published at audio callback boundaries and are `null` on a control-only engine. The
browser's local/follower host supplies them from its AudioWorklet. Stopping holds the beat
position. Seeking updates it on the next render callback.

Subscriptions always begin with `state.snapshot`. Later `state.changed` events contain RFC
6902 JSON patches against that exact subscription's previous document. Whole-document
subscriptions receive the persisted document shape. Filtered subscriptions receive
`nodes`, `connections`, and external endpoint references. Group subscriptions include
their target and direct children, or all descendants when recursive. Removal of the
watched root emits `state.removed`.

Each subscription has a consecutive delivery `sequence`. Revisions can skip on filtered
views. A full outbox emits `resync_required` and removes the session’s subscriptions.
Resubscribe for a fresh snapshot. Each session caches up to 256 completed requests for
retry deduplication. Reconcile older requests against the current state.

Poll `monitor.read` with `{ "edges": ["connection-id"], "scope": "connection-id" }` to
inspect existing render buffers. Watches expire after two seconds without refresh. Live
native servers expose the data over WebSocket. The browser host reads it from the
AudioWorklet. See [connection monitoring](../web/README.md#connection-monitoring) for
capture limits.

## Embedding and replication

[engine.hpp](../include/sqrctl/engine.hpp) exposes `Engine`, `Document` and the compiler.
[render.hpp](../include/sqrctl/render.hpp) exposes the renderer without JSON or OS
dependencies. WebAssembly exports the [C API](../include/sqrctl/c_api.h).

Use exactly one control producer for an engine. Call `submit`/`poll`/`service` on that
control thread. Call `Renderer::process` on the audio thread with caller-owned planar
buffers. Allocate a renderer on the heap. Stop audio before destroying the engine.
`service()` reclaims retired plans and drains MIDI output. No host callback is invoked by
the renderer.

A master can have multiple clients and followers. A follower sends edits upstream and
updates its tree from accepted master events. For an in-memory connection, pump both
queues until idle.

```cpp
sqrctl::Engine master({48000, false, false});
sqrctl::Engine follower({48000, false, true});
follower.connect_upstream();
// Forward requests to the master and replies to the follower.
sqrctl::Json message;
while (follower.poll_upstream(message)) master.submit("peer", message);
while (master.poll("peer", message)) follower.receive_upstream(message);
```

Repeat the exchange after changes. On link loss, call `master.disconnect("peer")` to mark
the peer’s devices offline and `follower.disconnect_upstream()` to clear the connection.
Reconnection creates a fresh snapshot subscription.

The internal `relay` envelope scopes each follower client to its connection. Graph edits,
document loads, preset insertions and device registrations go upstream. Transport,
performance events, monitoring and status stay local. Each follower handles physical MIDI
for endpoints registered through that follower. Virtual notes can play any MIDI input
locally.

Set `EngineConfig::render` to `true` for local rendering or `false` to prepare plans and
events for an external renderer such as the browser AudioWorklet. Each instance keeps its
own render plan, DSP state and clock. The document replicates asset references. Supply the
audio locally to each renderer. Adding a missing asset retries local preparation.

## Browser host

[SqrctlHost](../hosts/wasm/host.mjs) connects the control worker to the AudioWorklet. To
load a patch, pass a transaction containing an `operations` array.

```js
import { SqrctlHost } from './hosts/wasm/host.mjs';
const synth = await SqrctlHost.create();
await synth.request('transaction', patch); // { operations: [...] }
await synth.start({ audible: true });       // call from a user gesture
synth.addEventListener('message', event => console.log(event.detail));
// await synth.close() when finished
```

Serve the WebAssembly module with `application/wasm`. Shared memory and cross-origin
isolation are optional. The host starts silently. If you pass an existing `AudioContext`
to `create`, the adapter manages suspension and closes that context on `close`.

JSON handling/compilation happens in the worker. The worklet receives a validated binary
plan with kernel IDs and offsets. A structural edit briefly suspends the AudioContext for
allocation/preparation, installs the plan, then resumes it. Note-pattern edits compile
only sequence data in the worker and transfer it without rebuilding the DSP graph or
suspending audio, including on WebSocket followers. Unchanged held notes and Live launch
timing survive these updates. Parameter/MIDI events continue through a bounded runtime
path while playing. Worklet buffer views are preallocated for quanta of 1–1024 frames.

## DSP and sequencing

The `types` request lists the nodes available in the running engine. See the
[audio toolkit](audio-toolkit.md), [MIDI guide](midi.md) and [mixer guide](mixer.md) for
node settings and routing.

| Function | Types |
| --- | --- |
| Structure | `master`, `group`, `instrument`, `group.input`, `group.output` |
| Sources | `constant`, `oscillator` (sine/PolyBLEP saw), `pulse` (PolyBLEP), `noise`, `sample` |
| Math and effects | `frac`, `add`, `multiply`, `gain`, `clip`, `filter` (one-pole lowpass), `filter.crossover` (24 dB/octave), `filter.svf` (resonant lowpass/highpass/bandpass/notch), `delay`, `feedback` |
| Voice control | `note` (pitch/gate/velocity), `envelope` (exponential AR), `adsr` (linear stages) |
| Channels and I/O | `channel.map`, `channel.merge`, `channel.sum`, `audio.input`, `audio.output` |
| External control | `osc.output` ([native UDP](osc.md), continuous or triggered, 1–32 arguments) |
| MIDI and sequencing | `midi.input`, `midi.output`, `midi.merge`, `midi.transpose`, `midi.filter`, `sequencer`, [`sequencer.speech`](sequencing.md#speech-bank-format), `sequencer.wave`, `automation`, `transport.beats` |

### Frequency crossover

`filter.crossover` splits `in` into `low` and `high` with a fourth-order Linkwitz–Riley
filter. The `frequency` input sets the split in Hz (default 1000) and accepts modulation.
Each band is down 6 dB at the split. At a fixed frequency, adding the two bands at unity
gain gives a flat magnitude response with a phase shift.

For a three-band EQ, split at 250 Hz, then split the high band at 2500 Hz. To match phase
before mixing, pass the low band through another 2500 Hz crossover and add both of its
outputs. Apply separate gains to the resulting low, mid and high bands.

### Feedback delay

In the **Feedback delay** preset, `seconds` sets the left and right delay times, `repeats`
sets the return gain and `wet` sets the echo level. Use a return gain of 0 for a single
echo or 0.5 to halve the level on each repeat.

```text
dry ──► add ──► delay ──┬──► wet gain ──► output (plus dry)
         ▲             │
         └─ feedback ◄─ repeat gain
```

`feedback` is a **32-sample memory**, about 0.67 ms at 48 kHz. It makes the cyclic wiring
valid by returning earlier samples. The `delay` node supplies the audible echo time (up to
two seconds). Repeats are separated by the delay time plus 32 samples. Set the channel
count on `feedback` to match the loop.

### Beat-synced modulation

`transport.beats` outputs the playback position in beats on `out`. It follows tempo
changes and seeks sample by sample and holds its position while stopped. Its `phase`
output wraps from 0 to 1 each beat, calculated before rounding the position to a float for
better precision on long timelines.

For a sine LFO, connect `phase` to the `phase` input of `oscillator.phase` and set its
frequency to 0 Hz. For one cycle every four beats, send `out` through `multiply` by 0.25
and then `frac` into that same phase input. The `frac` node computes `x - floor(x)` per
channel.

### Automation signals

Create an `automation` node with the following `data`, then wire its `out` signal to an
input such as a filter's `cutoff`. One output can drive multiple inputs, pass through
groups, or be combined with other signals using ordinary math nodes. No target node or
parameter is configured on the automation node.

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

Start at beat zero and use strictly increasing beat positions up to `length`. Every
`values` array must have the same width (1–32 channels). `linear` interpolates each
channel. `hold` keeps a point’s value until the next point. A non-looping lane holds its
last value. A looping lane returns to beat zero at its length, so the final point can
serve as a ramp endpoint. `loop` defaults to false, `enabled` to true and interpolation to
`linear`.

During playback, the curve produces sample-accurate values without parameter smoothing.
All voices read the same curve. Editing a curve preserves held notes and leaves the stored
parameters unchanged. See [sequencing](sequencing.md#musical-data) for the pattern bank
format, Live launches and playback when stopped.

## Compilation and limits

The compiler follows output dependencies, eliminates group/routing wrappers, expands
channels, inserts adds and MIDI fan-in routes, and folds immutable constant math. Mutable
parameters remain runtime bindings. Ordinary signal inputs expand cyclically to the widest
input. Merge or reduce channels explicitly. The renderer executes operators in blocks of
up to 32 samples, splitting at MIDI, parameter and sequencer event boundaries. Signals
still support per-sample modulation and irregular host callbacks. Feedback retains a fixed
32-sample delay.

The renderer shares parameter buffers between voices. Timed manual updates identify each
parameter by a stable key. The `plan` response reports `sharedParameters`,
`expandedOperators`, `renderCalls` and `automationLanes`.

Documents, presets and transactions have no independent node, wire or edit counts.
A request must fit in 1 MiB, including its envelope. This applies to loading a saved
document and replaying edits for undo or redo. The engine submits parameter changes
above 128 values through an atomic plan swap. Smaller batches use the event queue
when the graph and parameter widths are unchanged.

The root and all instruments share a budget of 65,536 instructions. Each instrument
instruction counts once per configured voice. Check `plan.expandedOperators` for the
total. The `hello.limits` response reports `operators`, `channels`, `probes`,
`requestBytes` and `presetBytes`. Older engines may report `nodes` and `connections`.

Other limits include 32 channels, 32 instrument instances, 32 voices per instrument,
65,536 monitor probes, 512 MIDI routes, 4096 scheduled live events, and 32 MiB of
prepared DSP state and legacy inline samples. Imported WAVs use a separate budget of 16
MiB in WASM or 256 MiB on native, with up to 128 distinct assets per plan.

Each of up to 64 sequencers permits 1024 source notes/steps, 256 placements and 16,384
expanded note events. The plan permits 65,536 sequence events in total. Compiled note
events do not consume the live-event queue. Runtime ingestion is capped per callback.
Compiler/resource failures preserve the prior master document and plan. A follower with an
unsupported local plan still advances its shared tree and reports local execution failure.

Automation is bounded to 128 lanes, 4096 points per lane, 16,384 points and 262,144 scalar
values in total. These limits also apply when decoding and preparing a transferred render
plan. There are no per-point allocations in the audio callback.

The internal binary render-plan format is version 17 with external sample descriptors,
per-node playback regions and Wave banks. Rebuild the worker and renderer together.
Document and JSON protocol versions remain 1. Render plans are local execution artifacts
and are never the replication format.

See [DSP performance](dsp-performance.md) for the benchmark procedure and measurements.

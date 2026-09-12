# SQRCTL core reimplementation plan

Status: initial implementation delivered in this workspace. The model, JSON bus, engine-owned compiler, renderer, replication, native host, and worker/AudioWorklet host are implemented. See [README.md](README.md) for the actual API, builds, validation, and current limits. The sections below retain the architectural plan; they are not a claim that every hardening or optimization item is complete.

Implementation choices and remaining work:

- C++20, CMake, nlohmann JSON 3.12.0, and miniaudio 0.11.23. Native physical MIDI currently uses WinMM; virtual MIDI is portable.
- Subscriptions use snapshots followed by RFC 6902 patches and per-subscription delivery sequences. Recovery uses resnapshots instead of a retained change journal.
- Native structural changes prepare on the control thread and activate at a render boundary. The baseline WASM host explicitly suspends audio during structural preparation; uninterrupted browser structural editing remains future work.
- The compiler performs dependency scheduling, channel expansion, implicit adds, MIDI fan-in, group elimination, and immutable constant folding. The renderer executes blocks of up to 32 samples and splits at timed events, using preallocated buffers. Manual and automated parameters use shared buffers and are removed from per-voice execution. General buffer liveness reuse, fusion, SIMD, and further CPU profiling remain future work.
- DSP now includes PolyBLEP saw/pulse, interpolated sine, resonant TPT state-variable filters, and linear ADSR, with numerical/spectral tests. A many-instrument benchmark and a synthesis-only eight-instrument arrangement exercise the engine beyond small patches. See [DSP_PERFORMANCE.md](DSP_PERFORMANCE.md).
- Sequencers support polyphonic note patterns, durations/velocities/channels, and repeated/transposed placements on a beat timeline. Note durations follow tempo changes. Persisted parameter automation supports linear/hold interpolation, looping, channel vectors, seek/tempo handling and manual-value restoration on stop. Recording, automation clip placements, curved interpolation, note chasing, and seamless note-pattern replacement remain work.
- Voice-invariant stateless expressions and eligible one-pole/SVF coefficients are shared during local preparation. Stateful DSP remains per voice; a reference preparation mode supports numerical and paired performance comparisons.
- Nodes have arbitrary persisted `metadata`, with per-key transaction updates, subscription delivery and master/slave replication. Metadata-only edits leave audio plans unchanged; frontend namespaces are a convention, not an authorization mechanism.
- User priority: DSP quality and performance sufficient for complete tracks with many instruments, together with sequencing. Sample support is secondary; frontends and WebSockets remain deferred.
- The small sample provider uses immutable host-assigned asset IDs with separate per-instance uploads. Content hashing, file decoding, and transfer protocols remain future work.
- Automated tests cover the principal graph, rendering, control, and replication contracts. Native device recovery, physical MIDI, long-running stress/sanitizer coverage, and representative hardware latency measurements remain validation work. See the recorded local results in README.md.

Build a new, headless synth engine in this workspace. Native and WebAssembly use the same graph semantics, compiler, DSP kernels, and control protocol. The existing `C:/code/sqrctl` repository is a reference for useful behavior. There is **no compatibility requirement** for old patches, APIs, or exact DSP output, as confirmed by the user.

Frontends, WebSockets, network discovery, plugin hosting, and legacy import are outside this implementation. A minimal browser test harness is included only to verify AudioWorklet integration.

The shared object is one patch/track document: its node tree, connections, parameters, and associated musical data such as patterns. A master owns this document; slave instances relay edit requests to it and apply its accepted changes. Every rendering engine builds its own call list and inserts the operators required to execute its local copy. Compiled operators, buffers, and DSP state are never part of document replication.

Long-term use cases include a native server with access to its connected audio/MIDI hardware and a tablet browser acting as a remote editor, control surface, or virtual input device. These examples guide the host and session boundaries; implementing those frontends or their network transport remains out of scope.

## 1. What to retain and what to separate

The existing implementation provides concrete starting points:

| Existing code | Useful behavior | New boundary |
| --- | --- | --- |
| `synth/synthnodegroup.*`, `groupnode.*` | Hierarchical groups and connections | Serializable graph model with explicit group interfaces |
| `synth/operatorchain.*` | Compiled operator calls, dead operator removal, pass-through elimination, constant folding, state retention across rebuilds | Independent compiler, prepared render plans, renderer-owned state |
| `synth/synthnodes.cpp` | Channel expansion, cyclic channel selection, summed fan-in | Documented signal rules without node-specific casts |
| `synth/instnode.*`, `midinodes.*`, `midiopbasic.cpp` | Instrument subgraphs, voices, MIDI processing | Timestamped event graph and host-owned device adapters |
| `sqrctlws/wssyntheditor.*`, `synth/responsebridge.h` | Commands, group watches, change broadcasts | Transport-independent JSON sessions and subscriptions |
| `player/emtest.cpp`, `player/buildwasm` | A WASM player experiment | A supported build of the editable engine and render runtime |

Today, `SynthEditor::process()` takes locks and invokes graph rebuilding, while nodes contain UI geometry and frontend callbacks. The new renderer will have no editor, JSON, filesystem, OS MIDI, or device-management dependencies. Display names and parameter units remain useful engine metadata; canvas positions, widgets, selection, and navigation belong to future clients.

Proposed implementation language: **C++20**, with CMake, native builds initially verified on Windows, and Emscripten for WASM. This lets us inspect and selectively reuse sound-generation ideas from the C++ implementation while replacing its ownership and platform assumptions. Use a small C ABI for host bindings; C++ internals are not an ABI contract. Pin dependency/toolchain versions when bootstrapping. No global singleton engine state.

## 2. Architecture

```mermaid
flowchart TD
    Client[Host, future UI, or listener engine] <-->|JSON commands and events| Control[Control engine: sessions, graph, subscriptions]
    Control --> Compiler[Graph compiler]
    Compiler --> Plan[Prepared render plan]
    Control --> Events[Typed parameter and MIDI events]
    Plan --> Render[Render runtime]
    Events --> Render
    Render --> Audio[Native buffers or AudioWorklet buffers]
    Render --> Results[Bounded status and MIDI output queues]
    Results --> Control
```

The engine has four independently testable parts:

1. **Model:** node types, graph document, stable identifiers, assets, and persisted musical state.
2. **Control:** typed commands, JSON codec, transactions, queries, subscriptions, session ownership, and replication.
3. **Compiler:** an internal part of the audio engine that validates the node tree, creates the required operators (including implicit adds), and builds/optimizes the call list; produces diagnostics and resource requirements.
4. **Renderer:** executes a prepared call list against preallocated buffers and DSP state. Hosts supply audio buffers, time, and events.

The model and renderer are separate objects even in a single native process. A listener may instantiate only the model/control side, or also compile and render locally. Host adapters own threads and scheduling; the core does not require a particular event loop.

This separation is internal to the engine. Clients edit the node tree; they do not construct or synchronize call lists. A single visible node may lower into several operators, and connections may introduce operators without introducing additional document nodes.

## 3. Graph and signal contract

- Each node belongs to exactly one group; containment is a tree. Signal and event connections form graphs inside that tree. Group ports explicitly bridge boundaries, so nested graph compilation does not depend on UI navigation or hidden global wiring.
- Node, group, port, and connection identities are stable opaque strings in documents and messages. Ports have identities independent of display order. Runtime handles are compact, generation-checked values resolved during preparation.
- Node descriptors declare versioned type IDs, ports, parameter defaults and units, channel rules, state requirements, and processing traits. Registry queries provide enough metadata for future frontends without defining widgets.
- Numeric signals share one abstraction for audio and modulation. A signal can be constant or varying per sample and can have any supported positive channel count. Configured resource limits bound channel expansion.
- Ordinary channel-independent kernels expand to the maximum connected/default input width. Narrower inputs repeat cyclically: mono broadcasts; two channels feeding four become `[L, R, L, R]`; two feeding three become `[L, R, L]`. This deliberate default preserves a useful existing behavior.
- An unconnected input uses its constant value vector. A connected input uses the connected signals; its default is not silently added. Multiple signal connections sum after channel expansion, in a stable connection order. The engine inserts the required add operators automatically; the client need only create the connections.
- Mixing, channel remapping, reduction, split, and merge have explicit nodes or declared port policies. Host speaker layouts are translated at the boundary. Audio channel count and MIDI channel number are independent concepts.
- MIDI/event ports carry timestamped event streams, not numeric sample buffers. MIDI-to-signal conversions are explicit nodes. Event merging preserves chronological order and deterministic tie ordering.
- Initial graphs reject zero-delay cycles and return a useful cycle path. Feedback is explicit. Start with a feedback primitive having a documented fixed engine quantum delay, independent of host callback size. Sample-delay feedback with sub-block scheduling is a separate later extension.
- Instrument groups compile a reusable voice plan with independent state per voice. Polyphony is configured within capacity limits, with deterministic note matching, voice stealing, sustain, release tails, and panic behavior.

Use `float32` planar audio buffers and an actual sample rate supplied by the host. The public render call accepts variable frame counts. Internal processing may use a small fixed maximum quantum, but partial blocks and event offsets must work correctly; neither 32 nor 128 frames is a public API assumption.

## 4. Compiler and real-time execution

Compilation proceeds through validation, group expansion, channel inference, dependency scheduling, lowering, optimization, buffer lifetime analysis, and preparation of state and parameter bindings. Preserve a mapping from instructions to node/port IDs for diagnostics.

Lowering synthesizes operators required by the document's semantics, including implicit adds for signal fan-in, event merges for MIDI fan-in, per-channel kernel instances, and group/input/output bridges. These operators have local compiler identities and source mappings, not replicated node identities. For example, connecting A and B to C's input leaves three nodes and two connections in the shared document; the engine may execute A, B, an implicit add, and C. Optimization may subsequently fuse or eliminate intermediate operators without changing the shared tree. Different native/WASM optimization choices are permitted as long as document behavior agrees.

The first compiler produces a correct unoptimized call list. Add optimization passes individually:

1. Reachability from audio outputs, MIDI outputs, and declared event/transport side effects.
2. Elimination of group bridges and pass-through operations.
3. Constant folding for nodes explicitly marked pure and compile-time constant.
4. Safe buffer aliasing and reuse based on live ranges.
5. Measured arithmetic simplification; instruction fusion and SIMD follow only if profiling justifies them.

Editable parameters are runtime values, even if unchanged for a while. Folding them away would break fast parameter updates. Stateful, random, time-dependent, and externally observable nodes cannot be treated as pure math. Floating-point reassociation is not a default optimization. Opt-in diagnostics must not accidentally change musical behavior or keep every unused node running.

Real-time invariants:

- No JSON parsing/serialization, graph traversal or compilation, allocation/free, blocking locks, device I/O, file I/O, logging, or arbitrary client callbacks in rendering.
- One serialized control executor prepares changes. The audio consumer receives bounded typed queues and prepared plan handles. Multiple producers are merged before the audio boundary; an SPSC queue is not exposed as if it were multi-producer.
- Instruction/layout data is immutable while active; mutable DSP state belongs to the renderer. Parameter changes normally use stable bindings and smoothing without rebuilding topology.
- Structural changes validate, compile, and reserve resources before commit. Failure leaves the previous document and render plan intact. A committed change is published to subscribers; a distinct execution-status event reports when a renderer activates it at a block boundary.
- Mixed structural/parameter transactions activate together. Pending plans, later parameter events, and generation changes have explicit ordering so a delayed rebuild cannot restore an old parameter value or address a deleted node.
- Preserve compatible state using node/type/channel/voice identity and precomputed migration rules. The compiler never reads live mutable DSP state. Reuse renderer-owned state slots where possible; any boundary migration has a measured, bounded cost. Large incompatible state changes require a defined reset or preparation while stopped.
- Retired plans and resources are reclaimed after renderer acknowledgement, outside rendering. Avoid reference-counted destruction on the audio thread.
- Plan, event, asset, and retirement capacities are explicit. Capacity failures reject or defer work with a diagnostic; they do not trigger memory growth or unbounded work while rendering. A reserved panic path prevents a full MIDI queue from leaving notes stuck.

Track desired document revision separately from each renderer's active revision. Offline hosts apply pending changes at explicit render boundaries. Rendering can continue on the last valid plan while control prepares another.

## 5. JSON message bus

The public bus is an in-process session interface accepting and emitting JSON messages. It has no socket assumptions. Typed commands and results sit behind the JSON codec; native callers may use those directly through the same validation/dispatch path. JSON is the control protocol, not an audio-sample transport or a format the render callback consumes.

Define a versioned envelope with protocol version, message kind, request ID, session identity, method, and payload. Authority-assigned origin/session metadata must not be trusted just because a client included it in JSON. Use decimal strings for revision counters and absolute sample positions to avoid JavaScript integer precision limits.

Initial methods:

| Area | Commands and queries |
| --- | --- |
| Discovery | Hello/capability negotiation, node-type listing, descriptor query |
| State | Snapshot, load/save document, node/group query |
| Edits | Create/delete/move node, connect/disconnect, change parameter, edit group ports, rename |
| Transactions | Atomic ordered edit batch with optional expected revision |
| Subscriptions | Subscribe, unsubscribe, resume or resnapshot |
| Transport | Play, stop, seek, tempo, panic |
| Devices/events | Register/update/unregister MIDI endpoint, submit MIDI batch, receive MIDI output |
| Diagnostics | Compile failures, execution status, capacity errors, optional rate-limited meters |

Example recursive group subscription:

```json
{
  "v": 1,
  "kind": "request",
  "requestId": "r1",
  "method": "subscribe",
  "params": {
    "target": { "kind": "group", "id": "g-instrument" },
    "recursive": true,
    "snapshot": true,
    "topics": ["state"]
  }
}
```

Example edit batch:

```json
{
  "v": 1,
  "kind": "request",
  "requestId": "r2",
  "method": "transaction",
  "params": {
    "expectedRevision": "41",
    "operations": [
      { "op": "parameter.set", "nodeId": "n-filter", "portId": "cutoff", "values": [1200] }
    ]
  }
}
```

Commands express intent; accepted changes produce canonical events containing resolved identities and normalized values. Consumers apply these events rather than guessing the result from their original request. Structural batches are all-or-nothing. Unknown methods/types, invalid values, ownership failures, conflicts, and capacity errors return structured errors with affected IDs.

Multiple collaborators can submit edits concurrently through the master. It serializes requests against the current tree and broadcasts accepted changes to all relevant subscribers, including the sender. Ordinary parameter edits need not specify a whole-document expected revision: the last edit accepted by the master determines the stored value. Explicit revision/operation preconditions are available for edits that require them; stale references to deleted nodes are rejected. This supports collaboration with one authoritative writer and does not require distributed multi-writer merging. The first slave implementation waits for canonical changes before mutating its replica; speculative UI previews can be added by later frontends.

Subscriptions support one node, one group's direct children, a recursive subtree, or the whole document. A subscribe operation captures a snapshot at revision R and orders subsequent changes after that snapshot without a gap. Group movement and deletion use both old and new ancestry to produce projection additions/removals; deleting a watched root emits a terminal removal. External references in a filtered view are represented explicitly without copying an unrelated subtree.

Use an authority epoch and global document revision, plus a separate consecutive delivery sequence per subscription. Filtered subscriptions legitimately skip global revisions, so global revision gaps alone must not be treated as lost messages. A delta carries its covered revision interval and subscription sequence. State events have bounded retention; a slow client receives `resync_required` instead of silently losing edits. Retry deduplication is bounded and scoped to a documented session/epoch; expired ambiguous retries require reconciliation, not a promise of perpetual exactly-once delivery.

Keep three streams distinct: durable document changes; transient scheduled MIDI/parameter performance events; and disposable telemetry such as meters. Telemetry may coalesce. Note events are not replayed as persisted document edits. Queue limits and recovery behavior are specified for each stream.

## 6. Listener engines and MIDI devices

Use **one master (authority) per shared patch/track document**, with multiple slaves (followers) or direct clients. Any engine can run as the master or follow one upstream master. Multiple people/devices may edit the document; the master remains the sole component committing authoritative changes. Distributed multi-writer merging, automatic leader election, and authority cycles are deferred.

A follower negotiates capabilities, subscribes to a full snapshot, and applies canonical events in order. It preserves authoritative IDs and revisions. Its default edit behavior is to relay local change requests upstream, then apply the master's accepted changes. It does not independently commit changes to the mirrored document or rebroadcast applied events as fresh edits. Request correlation is preserved so the originating client receives acceptance or rejection through the relay. Epoch changes, duplicates, gaps, and reconnects trigger deduplication or resynchronization. If disconnected, retain a visibly stale snapshot, reject new authoritative edits, and clear held live notes; there is no automatic promotion.

Offer two listener modes:

- **State listener:** maintains the graph and subscriptions without an audio device or renderer.
- **Rendering follower:** builds and optimizes its own call list from the mirrored tree. Its sample rate, block size, active render revision, and audio device remain local. Forwarding live performance events to it is optional and separate from state replication.

Root subscriptions are required for a complete rendering mirror in the first version. Subtree subscriptions provide views; they are not implicitly executable replicas with missing dependencies. Unsupported node versions or missing assets are reported; a state listener may retain opaque versioned node data, while a renderer refuses to activate an unsupported plan. A slave's local compilation or device failure does not reject a master-accepted tree change: its replica advances and its local execution status reports the problem.

State mirroring is complete when the node tree and its associated patch/track data agree: connections, parameters, patterns, musical transport configuration, and asset references. It does **not** synchronize call lists, implicit operators, audio buffers, delay history, oscillator phases, current voices, or PRNG runtime state. Runtime execution status and optional live event delivery are separate services. A follower joining with rendering enabled starts from reset DSP state and does not synthesize historical note-ons. Frame offsets are precise after admission to a local audio timeline; asynchronous message delivery and independent clocks do not guarantee synchronized sound. Clock alignment and deterministic runtime checkpointing are outside the required mirroring behavior.

The collaborative workflow is: a tablet/client changes a parameter or connection; its slave engine (if present) relays that request; the master validates and commits it; subscribed clients/slaves update their trees; each active rendering engine updates its own execution plan as needed. A simple control client needs neither a full engine replica nor an AudioWorklet. A browser-generated keyboard or controller can submit MIDI or parameter events without a physical MIDI device.

MIDI devices are logical endpoints provided by sessions.

The native host enumerates and exposes audio/MIDI hardware available to it through host adapters. Native hardware and listener-provided virtual MIDI endpoints participate in the same node/port model. Device bindings are owned locally; sharing a node descriptor does not require another instance to open the same hardware. Remote audio capture/streaming and synchronization across multiple physical audio devices are not implied by endpoint registration.

1. A host or listener registers an endpoint descriptor with a stable provider/device key, input/output direction, name, supported formats, and availability. Session ownership is assigned by the authority.
2. The authority materializes a routable MIDI endpoint node, initially under a Devices group. It can participate in normal graph connections. Native handles and browser objects remain inside the registering adapter.
3. Device input is submitted by its owner, tagged with endpoint ID, producer sequence, and timing information. The authority validates it and admits a canonical live event. The first version uses MIDI 1.0 channel/system short messages; SysEx and MIDI 2.0/UMP require separately bounded payload support later.
4. MIDI output returns only to the registered owner. Only the authority's output routing produces external device side effects; rendering followers suppress their mirrored external outputs. Incoming remote MIDI is not injected locally a second time when echoed back canonically.
5. On disconnect/unregister, clear held notes/controllers for that source and mark the endpoint unavailable. Preserve the node and routes for reconnection; explicit deletion removes them. Reclaiming a stable endpoint requires a valid provider binding, not just a matching display name. Restoring a saved document starts device endpoints offline until rebound.

MIDI batches use absolute frame positions within a declared local clock epoch or an explicit `next_block` policy. Translate producer clocks in host/control adapters; never interpret a browser timestamp as an engine sample position without mapping. Late events use a documented clamp/drop policy with diagnostics, and note ordering must survive same-frame on/off pairs. Validate this initially with fake devices and an in-memory duplex link, with delay, duplicate, loss, and reconnect injection.

Sample/wavetable references are content-addressed assets. The bus carries descriptors and readiness state; a host asset provider supplies bytes outside rendering. Initial fixtures preload shared assets on both peers. Unknown assets prevent activation with a clear status. Large binary asset transfer over JSON is not part of the initial bus.

## 7. Native and WASM packaging

Proposed targets:

```text
include/sqrctl/       Public host and control interfaces
src/model/           Graph, descriptors, documents
src/control/         Commands, subscriptions, JSON codec
src/compiler/        Validation, lowering, optimization
src/render/          Call-list execution and state pools
src/nodes/           DSP and MIDI kernels
src/replication/     Authority/follower session behavior
hosts/native/        CLI, offline rendering, audio/MIDI adapters
hosts/wasm/          Bindings, loader, minimal AudioWorklet adapter
tests/               Protocol, graph, DSP, replication, host checks
examples/            Small versioned JSON patches
```

The native deliverable is an embeddable library plus a headless command-line host: JSON lines on stdin/stdout, file-based patch loading, offline WAV rendering, and live audio/MIDI through isolated backend adapters. Diagnostics go to stderr so stdout remains a usable message stream. Backend selection and version pinning happen during bootstrap; the existing PortAudio integration is a reference, not a core dependency.

The browser deliverable includes control/compiler WASM on a worker and render WASM inside one AudioWorklet per engine. The entire SQRCTL graph is compiled inside the engine; it is not translated into one Web Audio node per synth node. Thin JavaScript handles loading, message delivery, and audio buffer binding; it does not reimplement graph semantics or DSP.

Prepared plans crossing separate WASM memories inside one engine contain versioned kernel IDs and validated offsets, never native pointers or assumed function-table indices. This worker-to-worklet handoff is an internal execution boundary; plans never cross the master/slave replication bus. Bind them against the destination kernel registry. Start with a message-based, non-shared-memory baseline; shared-memory queues can be added behind the same boundary later. Emscripten documents a custom worklet-loading path without shared memory, distinct from its Wasm Workers-based AudioWorklet helper. [Emscripten AudioWorklet documentation](https://emscripten.org/docs/api_reference/wasm_audio_worklets.html).

JSON decoding and graph compilation stay on the control worker. Worklet message handlers share the audio execution environment, so moving expensive work from `process()` into `onmessage` does not solve real-time interference. Prepare capacity at startup, keep ingestion bounded, and stage large plan/asset copies incrementally into inactive storage. If a live transition cannot meet the budget, reject it or require stopped preparation. Measure message allocation/GC overhead in the early spike before making latency claims. Shared-memory browser builds would add deployment requirements such as cross-origin isolation. [Emscripten threading documentation](https://emscripten.org/docs/porting/pthreads.html).

## 8. Delivery milestones and completion checks

| Stage | Deliverable | Completion check |
| --- | --- | --- |
| 0. Contracts and portability spike | Record graph/protocol decisions; bootstrap CMake, native and WASM toolchains; verify a tiny render kernel and worker-to-worklet prepared-data path | Same kernel renders natively and in WASM; an actual AudioWorklet processes it; measure bounded update ingestion and record unresolved constraints |
| 1. Model and control bus | Registry, nested groups, ports, transactions, JSON codec, snapshots, basic subscriptions, document persistence | Commands work without audio or UI; invalid batches leave state unchanged; subscribe during edits has no missed changes; deletion/movement projection tests pass |
| 2. Graph compiler and renderer | Engine-generated call list and implicit operators, state/buffer preparation, numeric signals, group bridges, basic kernels and audio I/O | JSON oscillator-to-gain-to-output patch renders offline in native and WASM; fan-in inserts implicit adds without altering the shared tree; channel expansion and invalid cycles have defined results; two engines remain isolated |
| 3. Playable synth and live edits | Safe plan changes, parameter events/smoothing, MIDI routes, instrument voices, envelopes, basic filter/delay, transport and one simple sequencer | Timestamped notes and automation render at expected offsets; held voices survive compatible graph changes; seek/stop/panic, sustain, stealing, and feedback semantics pass |
| 4. Mirroring and contributed devices | Master/slave tree replication, relayed collaborative edits, state-only and rendering followers, session-owned virtual MIDI endpoints | Multiple clients' edits are ordered by the master; trees converge after edits/reconnect without exchanging call lists; one listener registers a virtual keyboard and MIDI output node; input is admitted once, output is sent once, disconnect clears notes and preserves routes |
| 5. Native and browser hosts | Native live audio/MIDI adapters, JSON-lines CLI, supported WASM loader/worklet lifecycle, asset provider and a basic sample node | Same example patches run natively and in the browser; browser suspend/resume and native device restart recover; preloaded sample assets behave consistently |
| 6. Optimization and hardening | Verified compiler passes, limits/diagnostics, benchmark fixtures, API/protocol documentation and build automation | Optimized/reference renders agree within defined per-kernel tolerances; state/protocol results match exactly; stress, capacity, leak and real-time checks pass |

Each stage is a reviewable increment. Both targets build throughout; the browser integration is not postponed until after the native engine is complete. The initial node set proves the architecture and makes a useful synth; porting every legacy effect/sequencer is not required. Additional nodes are added through the registry/kernel contract.

Testing focuses on behavior and failure boundaries: deterministic protocol replay, graph/channel semantics, sample-offset event ordering, voice lifecycle, optimizer correctness, render state retention, queue saturation, subscriber backpressure, replication recovery, device ownership, and actual host lifecycle. Use seeded randomness for comparison, test several sample rates and irregular block sizes, and define DSP tolerances per fixture rather than promising bit-identical platform math. Use allocation instrumentation and appropriate native sanitizers; verify audio callback timing under graph-edit and MIDI load on recorded reference hardware.

The first end-to-end acceptance scenario is: create an instrument group through JSON, connect MIDI input to a polyphonic oscillator/envelope/filter chain, connect multiple signals to an input and let the engine insert implicit adds, render multichannel output, subscribe to the group, mirror its document into a second engine, relay edits from multiple clients through the master, register a virtual MIDI device from a listener, and recover from its disconnection without divergent graph state or stuck notes. Replication must succeed with rendering disabled; rendering instances independently compile their local trees. Run the same document/protocol scenario against native and WASM using in-memory sessions, with no frontend or WebSocket requirement.

The working baseline is C++20/CMake, cyclic channel expansion, one authoritative document, and the initial fixed-quantum feedback rule. The user has explicitly confirmed a fresh start without compatibility requirements, engine-owned call-list generation including implicit operators, sufficient replication of the node tree, and master/slave relaying for collaborative editing. Exact bus field names, limits, backend choices, and supported dependency versions are stage-0 contracts, not accidental commitments from these examples.

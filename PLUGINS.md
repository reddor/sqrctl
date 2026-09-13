# Native audio plugin hosting proposal

Status: proposed architecture and implementation sequence, 2026-09-13. This
document does not add plugin hosting. Initial targets are Windows and Linux,
CLAP first and VST3 second, with plugins matching the host's architecture.

## Scope and execution location

Native plugins execute on the machine running the native renderer. The browser
editor can still discover and control those instances through WebSocket. Their
audio follows the native host's existing output path; remote audio streaming is
a separate feature. Browser/WASM execution of native plugin binaries is outside
this proposal.

| Engine target | Plugin execution | Editor controls | Vendor editor window |
| --- | --- | --- | --- |
| Native desktop host | Local installed binaries | Generic controls over the existing protocol | Local OS window, when supported |
| Native server with audio | Binaries installed on the server | Generic controls over WebSocket | On the server's desktop, if enabled and available |
| Native control-only host | None until a renderer is attached | Preserve graph and inspect capabilities | Unavailable by default |
| Browser/WASM engine | Unsupported | Preserve descriptions and show missing capability | Unavailable |

Build a format-independent host interface with explicit optional capabilities.
Start with CLAP's C ABI and extension model, which fit the current small native
host and LLVM MinGW toolchain. Its interfaces are MIT licensed. VST3 is a second
adapter, with processor/controller separation kept in mind from the beginning.
The current VST3 SDK is also MIT licensed; VST2 is a separate legacy target and
is outside this plan. Sources: [CLAP](https://github.com/free-audio/clap),
[VST3 SDK](https://github.com/steinbergmedia/vst3sdk),
[Steinberg licensing](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST%2B3%2BLicensing/Which%2Bfiles%2Bfall%2Bunder%2Bwhich%2Blicense.html).

Use the format SDKs directly initially. A full application framework is not
needed merely to load plugins. Pin SDK revisions, retain their notices and make
the adapters optional CMake targets. Verify Windows ABI compatibility early:
Steinberg documents MSVC toolchains, whereas our portable Windows build uses
LLVM MinGW. Use an MSVC build for VST3 if the compatibility spike requires it;
do not assume success with CLAP proves VST3 compatibility.

## Boundaries in this repository

The shared model should understand a `plugin` node and a serializable contract:
format/product identity, selected bus layout, parameter bindings, state reference
and bypass policy. Its subtype/role describes an effect or an instrument.
Installed binaries, OS paths and runtime pointers remain host-local.

Proposed modules:

| Area | Responsibility |
| --- | --- |
| `include/sqrctl/engine.hpp`, `src/model.cpp` | Plugin node schema, cached ports, document validation and capability diagnostics |
| `src/compiler.cpp`, `src/plan_codec.cpp` | One multichannel plugin call per processing segment, dependencies and latency; versioned portable plan descriptions |
| `include/sqrctl/render.hpp`, `src/render.cpp` | SDK-free prepared processor bindings and bounded audio/event buffers |
| `hosts/plugins/` | Inventory, module loading, instance lifetimes, CLAP/VST3 adapters, main-thread tasks and state storage |
| `hosts/native/`, `hosts/server/` | Shared plugin service integration and optional native window/event pump |
| `web/src/` | Catalog, generic parameter editor, automation mappings and runtime diagnostics |

Do not reuse `Kernel::external` as a plugin hook: it currently means an input to
an instrument voice program. Add a distinct processor-call representation that
can address multiple buses and outputs without the eight-input limit of `Op`.
Process a plugin once per segment even when several outputs are connected.
Never serialize pointers into the portable render plan. Increment the plan
version when its schema changes; old decoders must reject it explicitly.

## Discovery and stable identity

Run scanning in a separate `sqrctl_plugin_scan` process with bounded output,
timeouts and a persistent failed-scan list. Discovery loads third-party code;
a bad module must not take down a playing engine. Scan incrementally, recording
binary identity/fingerprint, OS/architecture, product IDs, name/vendor/version,
roles, supported buses and available extensions. A module can contain several
products. A changed binary invalidates its previous scan result. Scanning is
process-isolated, not a security sandbox.

Use `(format, product ID)` for the portable reference: CLAP descriptor ID or
VST3 processor class ID. Store version/fingerprint as resolution information,
not as the node's identity. Keep paths in the host inventory. Ambiguous duplicate
installations require an explicit host-local selection; a matching display name
is insufficient. Remote requests select a catalog entry, not an arbitrary path
or uploaded executable.

Saved nodes retain a bounded port/bus descriptor so an absent plugin does not
destroy the graph. Parameter inventories can be large and should be queried
separately rather than copied into every node's 64 KiB editor metadata.

## Live instances survive graph edits

Existing built-in DSP state is transferred in `Renderer::activate()` using
stable identities and bounded swaps. Plugin state serialization must not be
inserted into that audio-thread migration path.

Instead, a native instance pool owns each live plugin independently of a
`PreparedPlan`. An instance is associated with node ID/incarnation and plugin
identity, plus a local generation for replacement/restart. Ordinary graph
recompiles bind the same instance. Names, positions, downstream wiring and
unrelated node edits must preserve held notes, delay/reverb tails and vendor GUI
state. A stereo plugin is one instance with channel buses, not one instance per
channel.

Prepared plans hold pre-resolved bindings. The control owner retains instances
while any active, pending or retired plan can reference them. Audio-boundary
activation swaps bindings; destruction/unloading happens after retirement on
the required non-audio thread. Avoid a final smart-pointer release in the audio
callback. Deletion/replacement closes editor windows before unloading modules.

Duplicate/preset insertion creates a fresh instance from a captured state.
Delete/undo creates a fresh runtime lifetime from that checkpoint. Neither
operation shares a mutable instance with its source. Do not expect an opaque
saved state to reproduce every detail of a running DSP instance; preserving the
actual instance is what keeps normal graph edits uninterrupted.

## Processing and threading

The renderer currently splits work into segments of **1 to 32 samples**, including
event boundaries. Model plugins as block processors with explicit frame count,
audio buses, ordered input/output events, transport context and latency.

For the initial vertical slice, negotiate the existing 1..32 range and test both
fixtures and real plugins. This introduces no additional buffering latency.
Measure the cost before promising practical plugin counts. If larger blocks are
needed, batch native graph stages around the built-in 32-sample kernels; any
buffering delay becomes declared graph latency. Increasing the global constant
or assuming every call has exactly 32 samples would miss existing event splits.
The formats provide block-processing contracts:
[CLAP lifecycle](https://github.com/free-audio/clap/blob/main/include/clap/plugin.h),
[VST3 processing](https://steinbergmedia.github.io/vst3_dev_portal/pages/Technical%2BDocumentation/API%2BDocumentation/Index.html).

Keep three execution roles explicit:

- The control producer validates edits, orders commands and prepares plan changes.
- The plugin main/UI thread runs lifecycle, descriptor/state and GUI operations
  according to each adapter's contract, including callbacks, timers and OS events.
- The audio thread performs only permitted processing/lifecycle transitions and
  bounded event exchange. It never scans, loads modules, saves state or waits for
  a main-thread job.

The current native main/control loop can initially own the first two roles, but
must service plugin callbacks even without a visible editor. File work and scan
jobs can use workers; moving plugin initialization to an arbitrary worker is not
a substitute for honoring its thread contract. Slow loads can stall control
responsiveness in the first in-process host, while audio continues on the active
plan. A future split must preserve a single engine control producer.

`Engine::commit()` currently prepares synchronously. Add staged host preparation:
resolve/load/restore/activate new instances first, then validate the resulting
port contract and recheck the expected document revision before publishing.
Discard stale/failed preparations without disturbing the current plan. Full
state replacement should prepare a replacement instance when possible, rather
than partially mutate the live instance before a transaction can fail.

Use preallocated bus buffers and bounded queues for notes, parameter events,
gestures and notifications. Carry timestamps relative to the processing segment;
reject stale instance generations. Queue saturation must report a diagnostic and
preserve a panic/recovery route rather than silently losing note-offs. Our host
can enforce its own allocation/locking rules; an in-process vendor plugin can
still violate them, crash or hang. Exceptions do not provide crash isolation.

Start with in-process audio and out-of-process scanning. Keep the processor
interface suitable for a later bridged backend, but defer audio IPC/isolation:
it needs its own latency, deadline and recovery policy.

## Audio, notes and graph behavior

The first supported profile is fixed mono/stereo effects and MIDI-input synths,
32-bit planar audio, at root or inside ordinary groups. A synth plugin manages
its own voices. Reject placement inside SQRCTL's per-voice `instrument` scope
initially, including through nested groups; otherwise one synth could silently
be instantiated once per SQRCTL voice. Multibus/sidechain/surround layouts and
explicit per-voice plugin effects follow later.

Extend MIDI routing with plugin destinations and sample-offset event batches.
Handle note on/off, sustain, pitch bend, controllers, panic, source disconnect
and transport. Translate to the plugin's advertised CLAP note dialect or VST3's
event/parameter interfaces rather than assuming both accept raw MIDI bytes.
Reserve support for emitted events and reject unsupported required routing.
Per-note modulation, MPE and MIDI 2.0 are later capabilities, not implicitly
supported by the first MIDI implementation.

Latency and tails are part of the processor contract from the start. Before
general effect hosting is considered complete, add delay compensation across
parallel audio paths and at output merges, including compatible dry bypass.
Respond to latency/I/O restart requests through safe re-preparation. Continue
processing releases/tails after note input stops and distinguish silence, sleep,
stop and panic. Reject plugins in feedback cycles initially; compensation must
not change the meaning of an intentional feedback delay. Sources:
[CLAP latency](https://github.com/free-audio/clap/blob/main/include/clap/ext/latency.h),
[tails](https://github.com/free-audio/clap/blob/main/include/clap/ext/tail.h),
[VST3 processor](https://github.com/steinbergmedia/vst3_pluginterfaces/blob/master/vst/ivstaudioprocessor.h).

## Parameters and editing

Use stable plugin parameter IDs, never list positions or display names. The
generic inspector needs searchable controls with defaults, text conversion,
stepped/enumerated values and automation/read-only flags. Expose selected
parameters as node inputs/macros; thousands of parameters should not become
thousands of graph sockets.

Preserve the format's value domain explicitly: CLAP automation uses plain values;
VST3 uses normalized values with controller conversions. Use double precision in
the plugin parameter/event path instead of silently reusing the current float
audio-parameter representation. Slider min/max/step customize the editor within
the parameter's valid domain. They cannot redefine the vendor's parameter range.
Continuous audio-rate modulation is a separate supported capability, not an
automatic consequence of drawing a signal cable to a parameter.

Handle edits from both the browser and vendor GUI, grouping begin/end gestures
into undo entries and avoiding notification echo. Route plugin changes through
the control owner, mark private state dirty and refresh value/descriptor caches
on the appropriate callbacks. State restore plus current authored overrides and
automation must have a defined order; do not replay stale cached values after
loading a new plugin preset. Sources:
[CLAP parameters](https://github.com/free-audio/clap/blob/main/include/clap/ext/params.h),
[VST3 controller](https://github.com/steinbergmedia/vst3_pluginterfaces/blob/master/vst/ivsteditcontroller.h).

## State, presets and missing plugins

Treat plugin state as opaque, versioned binary content. CLAP's state extension
covers parameter and private state; VST3 can have both component and controller
state, which the adapter must capture/restore in its specified sequence. A
parameter list alone is not a complete preset. In particular, CLAP advises
against synthesizing state recall for plugins that omit its state extension.

Store immutable state blobs by content hash. Document nodes reference them;
portable project/preset packages must include them, with size limits and
integrity checks. Do not place large base64 state in each JSON patch: preset v1
currently caps packages at 900 KB and the server caps WebSocket messages at 1 MiB.
Add a versioned package/dependency extension and bounded chunk transfer before
claiming portable plugin presets. Copy/undo records retain referenced blobs.
The shared blob service can later cover samples as well, but a plugin's private
external sample paths are not automatically made portable.

Saving, copying or capturing a group containing plugins obtains fresh state
checkpoints from the authoritative native host. Associate captures with document
revision and state-dirty generation; retry/report concurrent changes instead of
silently saving an older snapshot. Follow main-thread/state access requirements,
using a block-boundary quiescence handshake when necessary. A general JSON
snapshot remains useful for inspection but is not by itself a complete plugin
project backup. Sources:
[CLAP state](https://github.com/free-audio/clap/blob/main/include/clap/ext/state.h),
[VST3 component](https://github.com/steinbergmedia/vst3_pluginterfaces/blob/master/vst/ivstcomponent.h).

Missing binaries, incompatible layouts or failed state restore leave a visible
placeholder retaining identity, ports, wiring, automation and blobs. Its outputs
are silent; the user can explicitly select compatible effect bypass. Offline
rendering fails with a dependency diagnostic unless that fallback is explicitly
selected. Never substitute another product or reset state silently. Browser/WASM
can preserve these documents without linking a plugin SDK; its compatibility
checks disable native-plugin insertion/playback as appropriate. Separate document
structural validity from target renderability to make this possible.

## UI and protocol

Advertise native plugin formats and rendering/editor capabilities in `hello`.
Catalogs are specific to the connected engine host; they are not part of the
replicated document. Illustrative host methods are `plugin.list`, `plugin.info`,
`plugin.scan`, `plugin.state.capture` and `plugin.editor.open/close`. Model edits
retain existing transaction/revision semantics; slow host jobs return progress
and completion separately. Disconnecting an editor does not destroy document
plugin instances.

Start with generic browser controls, which work locally and remotely. Add vendor
GUIs as native windows afterwards, using a host-owned top-level window when the
plugin requires embedding. The browser cannot embed arbitrary HWND/X11 plugin
views. Label an open-editor action with the target host; a remote/headless host
can report it unavailable. A network session must not infer permission to open
windows on somebody else's desktop. Native GUI hosting needs a functioning event
pump, resize/scaling and close/reopen handling even though the graph UI is web
based. See [CLAP GUI](https://github.com/free-audio/clap/blob/main/include/clap/ext/gui.h).

## Delivery sequence and exit criteria

1. **Foundation and compatibility spike.** Define the processor binding/lifetime,
   descriptors, capability and state-reference contracts. Add a fake processor
   and tiny test plugins. Prove multichannel single execution, 1..32 processing,
   state continuity across recompiles, thread contracts and native/WASM separation.
   Test the VST3 Windows compiler/ABI route now, before making it a later surprise.
2. **Usable CLAP slice.** Isolated scanner/catalog; one fixed-layout effect and
   one MIDI synth; generic parameter controls; save/load/duplicate/undo with opaque
   state; missing-plugin placeholders. Integration runs through both the CLI and
   the native WebSocket host on Windows and Linux. Known nonzero-latency plugins
   remain unsupported until step 3 rather than silently misaligning a mix.
3. **CLAP release readiness.** Automation/gesture round trips, graph latency
   compensation, restart requests, tails/bypass, portable state bundles and
   group-preset integration. Profile real plugins; implement larger processing
   stages if the 32-sample path is too expensive. Unsupported configurations must
   produce useful diagnostics.
4. **Native vendor editors.** Main-thread OS event integration and host windows,
   tested alongside remote generic controls. Keep headless operation supported.
5. **VST3 adapter.** Reuse the graph/state/runtime services; implement its factory,
   component/controller lifecycle, bus negotiation, parameter queues, note/CC
   mapping, state sequence and editor integration. Run the same host-level suite.
6. **Broader support.** Sidechains/multiple buses, more note dialects, optional
   process-isolated audio, additional platforms/formats and explicit per-voice use.

Every release gate includes two independent instances, deletion while playing,
held notes/tails surviving unrelated edits, event offsets across irregular blocks,
save/reload equivalence, missing modules, failed load/scan/restart, dynamic latency,
and reconnect without losing plugin state. Measure host allocations and timing
with deterministic fixtures; validate real third-party plugins separately.
Use fixtures for crashes/hangs only in the scanner or an explicit isolated runner.
Real plugin compatibility is established by tested product/version/OS combinations.

There are no user-selected compatibility targets yet. Start with in-repository
gain, known-latency delay and MIDI synth fixtures, including state and lifecycle
instrumentation. These give deterministic expectations for routing, compensation,
event timing and instance continuity. Use the delay fixture to verify rejection
in step 2 and compensation in step 3.

Default real-world targets are [Surge XT](https://surge-synthesizer.github.io/downloads/)
for instruments and [BYOD](https://chowdsp.com/products.html) for effects. Both
offer CLAP and VST3 on Windows and Linux, allowing the adapters to be compared
with the same products. Record the tested versions and configurations when
implementation begins; availability is not a claim of host compatibility.
Install these separately for integration tests rather than bundling them.

Recommended first implementation: step 1 followed by the minimal CLAP effect
and synth in step 2. No commercial plugin selection is needed to begin.

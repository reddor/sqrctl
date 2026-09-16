# Track and instrument export feasibility

Implementation update: the size-focused track exporter now exists, with only
`song_init` and `song_render`, embedded compact data, fixed storage, and a
freestanding WASM target. Code size takes priority over render speed. See
[the build and API guide](docs/tiny-export.md) for the supported profile,
measurements, and validation. Instrument/plugin export remains future work.

The remainder records the initial architectural assessment and its earlier
general-renderer baseline, before this implementation.

Assessment: 2026-09-16, against `sqrctl-core` commit `162ef2f` and legacy
`sqrctl` commit `97f9d91`. A local, disposable export/player experiment is
described below.

Both exports are feasible. A frozen player is already close to the current
architecture. A dedicated instrument plugin needs an export interface and a
host adapter. A competitive 64k intro player needs more substantial runtime
specialization and measurements of the final packed executable. These should
share the graph compiler and DSP implementations, with different export
policies and runtime capabilities.

## What already exists

The old exporter did more than serialize the graph:

- `sqrctl/synth/operatorchain.cpp:762` exported the lowered root, instrument and
  MIDI chains, their connections, and sequencer data.
- `sqrctl/synth/synthexport.cpp` pooled constants, assigned compact operator
  indices, reused signal buffers by reference count, and generated a function
  table containing the used operator implementations.
- `sqrctl/player/synthplayer.cpp:371` decoded the construction bytecode at
  initialization. Rendering then called the reconstructed operator chain; it
  did not repeatedly interpret the construction bytecode for every sample.
- The player build enabled function-level linking and reference elimination.
  Together with the generated table, this allowed unused DSP code to disappear.

The new core already supplies a useful equivalent boundary:

- [`PlanSpec`](include/sqrctl/render.hpp) contains lowered root and per-instrument
  programs, routing, sequences, automation, and sample data. Groups, channel
  expansion, implicit additions, mixer routes and feedback are handled upstream.
- [`sqrctl_render`](CMakeLists.txt) is a separate library without the document,
  JSON parser, graph compiler, server or editor. `Renderer` accepts a prepared
  plan and typed events.
- [`encode_plan` / `decode_plan`](src/plan_codec.cpp) already serialize this
  boundary. The current format is version 9. The C API exposes plan export and
  independent renderer creation/installation, although both sets of C entry
  points currently live in the same `src/c_api.cpp` translation unit.
- [`analyze_program`](src/layout.cpp) already shares parameters, hoists eligible
  voice-independent expressions, and identifies shared filter coefficients.

The export compiler should consume this lowered representation rather than
reimplement graph traversal. It should serialize descriptions and offsets, never
dump `PreparedPlan`, its containers, or its runtime pointers.

## Measured baseline

Built a fresh Windows x64 experiment with the repository's LLVM MinGW Clang
23.1.1, CMake/Ninja, `-Oz`, LTO, function/data sections, linker garbage collection,
stripped symbols, and static toolchain runtime linkage. The player links only
`sqrctl_render`; it loads a binary plan and renders into memory without audio
device code. Its file loader and checksum output are included in the size.

For each fixture, compared the original compiled plan with an encoded/decoded
copy whose probes were removed. Both rendered from initial state for 32 seconds
at 48 kHz stereo with 128-frame callbacks. All five produced nonzero finite
audio, zero dropped events, and an exact sample match within the comparison
executable.

| Fixture | Current plan bytes | Without probes | DSP operations, before voice expansion |
| --- | ---: | ---: | ---: |
| `basic.json` | 1,320 | 956 | 17 |
| `instrument.json` | 2,360 | 1,604 | 21 |
| `track.json` | 43,092 | 36,652 | 240 |
| `feedback-delay.json` | 4,424 | 2,512 | 42 |
| `factory-showcase.json` | 29,768 | 17,044 | 226 |

The independent player also rendered the exported track successfully with zero
dropped events. The executable is **317,952 bytes (310.5 KiB)**, excluding the
external plan. An empty executable built with the same configuration is 10,240
bytes. These are unpacked PE file sizes, not a prediction of demoscene packed
size or the lower bound of a specialized implementation. No intro packer or
legacy-player size comparison was run.

For the track, the current codec spends 12,480 bytes on its 240 operations
(`52 bytes/op`) and 22,960 bytes on 1,148 sequence events (`20 bytes/event`).
Together those account for about 97% of the plan after removing probes. Compact
instructions and musical event encoding therefore both matter. Existing
repeated fields may already compress well, so raw byte reductions must be
checked against final packed size.

`sizeof(Renderer)` is 885,248 bytes on this build before its separately allocated
monitor, performance queue, prepared plan and DSP state. This mainly reflects
general-purpose event capacity. It is a RAM measurement, not executable payload.
Each current `State` is 120 bytes before any delay/sample storage. Static export
can specialize these layouts, but saving RAM does not automatically save packed
code or data.

The disposable sources and outputs remain under the ignored
`build/export-feasibility-src/` and `build/export-feasibility/`. Reproduction:

```powershell
. ./scripts/env.ps1
cmake -S build/export-feasibility-src -B build/export-feasibility -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++
cmake --build build/export-feasibility --target plan_probe frozen_probe empty_probe --parallel 4
./build/export-feasibility/plan_probe.exe examples/track.json build/export-feasibility/track.bin
./build/export-feasibility/frozen_probe.exe build/export-feasibility/track.bin
```

This experiment validates the existing frozen-plan boundary and probe removal
for these fixtures. It does not validate an optimizer, plugin wrapper, packed
size target, sample-rate adaptation, or all callback/event combinations.

## Two export contracts

| Decision | Optimized track | Instrument/effect plugin |
| --- | --- | --- |
| Export root | Chosen final audio outputs and complete song behavior | Selected group/instrument with explicit public interface |
| Inputs | Usually none; performance fixed at export | Declared MIDI, audio buses and exposed controls |
| Time | Fixed arrangement, loop/end/tail policy; optional demo sync output | Host transport when required; instrument must also play while transport is stopped |
| Controls | Freeze values that cannot change during the exported performance | Keep exposed controls and everything dependent on their allowed values |
| Polyphony | Preserve authored behavior; reduce only with a proven bound | Support declared maximum and voice-stealing behavior for arbitrary playing |
| Sample rate | Fix one supported export rate initially | Prepare for host rate and maximum block size |
| Runtime | Startup reconstruction, fixed storage, used kernels only | Independent instances, lifecycle, event processing, state save/restore |
| Primary metric | Total packed contribution to the intro, plus CPU/RAM/startup cost | Sound, host compatibility, automation and predictable CPU; size secondary |

The differentiator is what is known at export time. A synth's topology can be
fixed just as completely as a track's; its future notes and public controls
cannot be assumed fixed. A track can retain selected controls or live inputs,
but then loses the optimizations those assumptions would have enabled.

## Optimized track export

The intended deliverable is generated source or an object library linked into
the intro, with just initialization and a render procedure writing to the
caller's audio buffer. For example, with stereo float output and sample rate
fixed at export time:

```c
void song_init(void);
void song_render(float *interleaved_stereo, unsigned frames);
```

`song_init` initializes the exported song's storage, seeds, voices and sequence
cursors, and reconstructs any compact call/buffer descriptions. Each prepared
operator binds a render procedure to its input/output buffers and DSP state.
`song_render` advances the embedded sequence and automation, executes that fixed
schedule, writes `2 * frames` floats, and retains state for the next call. The
host can call it repeatedly for streaming or render the song into RAM at startup.

For the smallest profile, use one static instance and generated storage sizes,
with zero-initialized working memory and embedded read-only song data. No public
engine object, runtime graph loader, event queue, file access, device handling,
or destruction routine is needed. Initialization must also define repeat-call
behavior; resetting all state to the song's start is the proposed contract.
Rendering performs no allocation. The generated header documents the sample
rate, output layout, song/tail length and loop/end behavior. The default contract
accepts arbitrary frame counts and fills the entire output, including silence
after a finite song's exported tail. A fixed-block entry point is an optional
size tradeoff if the intro host can meet that constraint.

The existing renderer and binary plan remain useful as the reference for audio
comparison and as a quick general embedding option. The tiny export uses the
same DSP semantics through its specialized schedule and storage. Wrapping the
current `Renderer` in two functions alone would retain its general-purpose code
and memory costs.

The tiny target needs the following work:

1. **Export-specific reachability and constant propagation.** The current
   compiler starts from audio sinks but deliberately compiles all mixer
   processors for observability, collects sequencers and enabled automation,
   and includes monitoring descriptions. Strip these according to the export
   contract. Freeze unexposed, unautomated parameters, fold pure expressions,
   remove dead operations and unused assets, and repeat until stable. Existing
   folding only handles limited constant arithmetic; most authored defaults
   compile as mutable parameters today.
2. **A compact construction format.** Use kernel-specific operand counts,
   pooled exact constants, compact indices, and explicit sections for programs,
   instruments, events, curves and assets. Remap internal routing identifiers
   where safe. For sequence data, compare pattern reuse against flattened,
   delta-coded events under the actual packer. Do not silently quantize beat
   positions or float values; lossy options need a separate quality setting.
3. **Build-time feature selection.** `Renderer::run_program` currently contains
   the DSP switch, including `effects.inc`. Loading a small plan at runtime does
   not make its unused switch cases disappear. Split/share kernel bodies and
   generate a used-kernel function table or specialized dispatcher. Gate
   sequencing, automation, MIDI transforms, samples and other subsystems by
   actual requirements. Remove monitoring, hot plan replacement, migration,
   recording, live launching, replication identities and unused event paths.
4. **Prepared storage.** Compute state sizes and buffer lifetimes offline;
   allocate one arena or static storage during initialization. Reuse temporary
   buffers, respecting feedback and instrument boundaries. Avoid general
   containers, strings and exceptions in the tiny runtime. Preserve the
   editor's efficient block DSP unless size measurements justify another path.

The two-function interface does not require a particular internal encoding.
Start with bytecode that reconstructs a call schedule once inside `song_init`,
as the legacy player did. Generated C/C++ calls can be an alternative backend.
They can
improve specialization and speed but may increase code through inlining and
duplication; neither representation is inherently smaller after packing.

Several semantic traps require deliberate handling:

- Feedback writes are live side effects even when nothing consumes their output.
  Audio reachability alone cannot identify them correctly.
- The BPM signal is also an execution root. Current tempo updates happen after
  processing a segment; replacing that with an idealized tempo map can shift
  events. Baked frame positions require a fixed rate and validated timing.
- A muted path can contain state that becomes audible later. LFOs, envelopes,
  feedback, delays and filters cannot be treated like pure arithmetic.
- `Op::key` seeds random generators, and note initialization also uses a global
  note-age counter. Keys are not entirely disposable bookkeeping. Removing
  otherwise inaudible notes can change later audible noise. Preserve these
  effects or explicitly separate musical random seeds from runtime identity.
- Reducing voices based only on simultaneously held notes ignores release
  tails, sustain, voice stealing and summation order. Retain the existing count
  initially; measured bounds are an optional later optimization.
- Delay capacities, resonator/reverb layouts and limiter lookahead are compiled
  for the sample rate. Samples are currently raw float data at engine rate and
  can dominate the payload. Asset compression or preprocessing is its own work.

Support rendering the complete song into RAM during intro loading as an optional
host strategy. That moves synthesis CPU out of the visual performance without
shipping PCM, at the cost of startup time and substantially more RAM.

An actual 64k suitability decision must measure the packed code plus song data,
decompressor/startup/host contribution, and remaining visual budget. The current
baseline establishes feasibility, not that every patch can fit.

## Dedicated synth or effect export

Use the existing preset/group boundary for selection, then compile it in a
small wrapper graph that binds its public MIDI, audio and control ports. A group
can include several instruments and post-voice effects. Explicitly decide
whether external mixer sends/effects are included; exporting an instrument
alone should not silently imply that its original master chain is included.
Preset capture is useful authoring infrastructure, but version 1 currently
rejects sample nodes and hardware endpoints, and plugin parameter semantics
require more than the current port summary.

Define an export manifest containing product identity/version, selected buses,
stable public parameter IDs, names, units, ranges, defaults, value mappings,
stereo linking, smoothing policy, maximum voices, required assets, and transport
behavior. Only those public controls stay externally mutable; internal
constants and dead graph portions remain eligible for optimization.

Keep the engine behind a small instance-oriented API: prepare, reset, process
with timestamped events, get/set parameter state, and report latency/tail.
Generate a standalone library first and put plugin adapters around it. My
recommended first adapter is CLAP with host-provided controls, followed by VST3
if distribution needs it; a custom graphical editor is a separate feature.
CLAP exposes the needed [activation/process/reset lifecycle](https://github.com/free-audio/clap/blob/main/include/clap/plugin.h),
[parameter contract](https://github.com/free-audio/clap/blob/main/include/clap/ext/params.h),
and [state persistence](https://github.com/free-audio/clap/blob/main/include/clap/ext/state.h).

Specific gaps to resolve before calling this a reliable plugin export:

- **Stable IDs:** `parameter_key()` incorporates document node IDs and
  incarnations. Use persistent public export IDs with a mapping to runtime
  slots, so re-exporting does not invalidate a DAW's automation or saved state.
- **Sample-rate preparation:** merely replacing `PlanSpec::sample_rate` is
  insufficient because several operation arguments encode sample counts.
  Export rate-independent recipes or relocation records and prepare storage
  during activation, outside the audio callback.
- **Event delivery:** the current queue admits at most 256 incoming events per
  callback and assumes one producer. A wrapper must preserve all supported
  host sample offsets and deterministic same-frame order, including dense
  automation. Prefer a direct bounded event-span processing interface instead
  of blindly pushing each host event through the editor queue. Define the
  supported MIDI/note dialect; current voices implement note on/off, sustain,
  all-notes/sound-off and pitch bend, not the full range of expressive note APIs.
- **Parameter behavior:** manual parameters currently use 3 ms smoothing.
  Specify whether each exported control uses that behavior, stepped changes,
  or host ramps. Persist authoritative public values, rather than querying
  mutable audio-thread state from a host UI thread.
- **Host time:** compiled plans normally read tempo back from the master signal.
  That would overwrite an injected host tempo event. Select host-owned tempo
  explicitly, and map host position, loops and discontinuities where internal
  sequencing/automation needs them. A basic playable synth need not retain the
  song sequencer at all.
- **Reset:** panic/seek kill voices but do not fully reset root oscillators,
  filters and delay history. Add a preallocated reset path that meets the host
  contract while retaining parameter values. Also support multiple independent
  instances and state restoration outside real-time allocation paths.
- **Latency and tails:** export an explicit policy, especially for lookahead,
  feedback and reverb; the render quantum is not automatically output latency.
  Do not infer intentional musical delays should all be compensated away.
  CLAP has separate [latency](https://github.com/free-audio/clap/blob/main/include/clap/ext/latency.h)
  and [tail](https://github.com/free-audio/clap/blob/main/include/clap/ext/tail.h) interfaces.

Exporting our graph as a plugin is independent of the plugin-hosting proposal
in `PLUGINS.md`, which loads other developers' plugins into SQRCTL. It does not
require building that host first. An initial self-contained export should cover
supported SQRCTL nodes/assets and report unresolved dependencies explicitly.

## Recommended architecture and sequence

```text
Document or selected preset/group
    -> existing validation and graph compiler
    -> lowered plan + public interface + export assumptions
    -> shared export analysis and optimization
       -> frozen embedding package (existing renderer)
       -> embedded compact track + song_init/song_render
       -> fixed instrument/effect + CLAP/VST3 adapter
```

Keep the export format separately versioned from the browser/control render-plan
wire format. Retain one implementation of each DSP kernel; avoid maintaining a
second synth whose sound drifts from the editor.

| Milestone | Relative scope | Completion evidence |
| --- | --- | --- |
| Frozen-plan reference harness / optional general embedding package | Small | Render without JSON/model/compiler dependencies; reproducible package and parity checks; local harness already demonstrated |
| Explicit public interface and initial plugin adapter | Medium | Host activation at multiple rates, MIDI/automation timing, repeated reset, project save/reload, independent instances |
| Shared export optimizer and selectively linked kernels | Substantial | Correct liveness/feedback/seeds, audio parity, kernel inclusion report, per-fixture code/data/RAM/CPU measurements |
| Tiny construction format and specialized storage/runtime | Substantial, iterative | Two-function init/render artifact links directly into an intro; representative full intros meet their packed sound budget and playback deadlines |

Use the reference harness to validate either backend. A general frozen-player
product and a plugin adapter are not prerequisites for the tiny init/render
artifact. Prioritize the plugin or tiny backend according to which product is
wanted first; neither needs to block the other. Preserve the export boundary
now, but defer size-driven rewrites until measurements identify their benefit.

Future validation should compare full arrangements and tails, feedback patches,
randomized instruments, automation and tempo changes, multiple sample rates and
irregular callback sizes. Plugin validation additionally needs dense host
events, state compatibility, reset/restart and real host testing. Lossless export
should first reproduce the reference within a defined numerical tolerance;
quantization or alternative math implementations should be opt-in modes with
separate audible/error measurements.

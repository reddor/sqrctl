# Tiny track export

The offline exporter generates `song.cpp`, `song.h`, and size
metadata. The generated player exposes exactly two functions:

```c
void song_init(void);
void song_render(float* interleaved_stereo, unsigned frames);
```

It contains one static instance, embedded song data, and statically sized work
buffers. It imports the math functions used by the patch and, for songs that
use samples, a host callback. It has no allocator, C++ runtime, filesystem, threads, audio device
code, graph editor, runtime patch loader, or dependency on `sqrctl_core`.
Compilation requires Clang/GCC and the compiler's integer/size headers; these
are build requirements, not linked runtime dependencies. Windows x64 Clang and
wasm32 Clang have been validated locally.

Code size takes priority over CPU optimizations. The player executes one sample
at a time through a switch containing only selected kernel families. It omits
block/SIMD paths, shared voice expressions, coefficient caches, and live editing
infrastructure. DSP bodies are shared with the normal renderer in
`src/dsp_cases.inc` and `src/dsp_support.inc`.

## Export and native embedding

Build the native export tool with the existing native toolchain:

```sh
cmake --build build/native --target sqrctl_export
build/native/sqrctl_export --patch examples/track.json --out build/song --seconds 32 --sample-rate 48000
```

On Windows use `build/native/sqrctl_export.exe` (or the configuration subdirectory
with a multi-configuration generator). A new build can disable the native audio
host and server with `SQRCTL_BUILD_NATIVE_HOST=OFF` and `SQRCTL_BUILD_SERVER=OFF`.
`SQRCTL_BUILD_EXPORTER=OFF` disables the export tool.

Compile `build/song/song.cpp` directly into the intro. For example, with Clang:

```sh
clang++ -std=c++17 -Oz -g0 -ffreestanding -fno-builtin -fno-exceptions -fno-rtti -fno-stack-protector -fno-unwind-tables -fno-asynchronous-unwind-tables -ffp-contract=off -c build/song/song.cpp -o build/song/song.o
```

GCC can use `-Os` instead of `-Oz`. Supply the referenced math operations from
the intro's math implementation or system math library. There is no entry point
or initialization shim to link. Inspect the object with `nm` to check that the
only externally defined symbols are the two API functions and that unresolved
symbols are math operations or the optional `getSamplePtr` callback. The native
integration tests automate this check.

Alternatively, the `sqrctl_tiny` CMake object target generates and compiles an
export without linking a player executable. Configure its patch, horizon and
rate using `SQRCTL_TINY_PATCH`, `SQRCTL_TINY_SECONDS`, and
`SQRCTL_TINY_SAMPLE_RATE`. Defaults are `examples/track.json`, 32 seconds and
48 kHz. Generated files are placed in `<build-directory>/tiny/`.

Call `song_init()` before rendering. Calling it again resets oscillators,
voices, random seeds, automation, feedback, and delay history to the beginning.
Provide space for `2 * frames` float32 samples. Every call advances playback;
arbitrary frame counts are supported and do not change the result. A zero-frame
call is a no-op, including with a null pointer. Calls on the single instance
must not overlap. The host may stream blocks or render the whole song into RAM
during loading.

The rate and duration are fixed during export. `SONG_SAMPLE_RATE` and
`SONG_FRAMES` are published in `song.h`. The duration is an explicit rendering
horizon, including whatever tail the caller wants: the tool does not infer or
fade tails. Playback follows the arrangement and its authored loops until that
frame, then every subsequent output sample is zero. No seek, runtime controls,
MIDI input, or destruction function is exposed.

## External samples

The editor supplies descriptors automatically for **Source export**. The CLI
accepts the same data with `--samples descriptors.json` or the CMake setting
`SQRCTL_TINY_SAMPLES`. Provide a JSON array with one record per project sample
ID, including unplaced Wave patterns. Use the original sample rate and the
frame count per channel. The optional name is a filename without a path.

```json
[
  {
    "id": "sha256:e4e8e75bedc3108f8c2f1b461043fe7597fa37ae174d191254abd5032926a085",
    "name": "Kick 01.wav",
    "sampleRate": 24000,
    "channels": 2,
    "frames": 2
  }
]
```

For songs that need audio buffers, the converter emits `samples.json` with
zero-based indices and `samples.h` with matching constants and float counts.
Unplaced Wave patterns and clips beyond the export duration need no buffers.
Indices are local to this export. Match files to the manifest by content ID.
No PCM is embedded. The callback has C linkage and is called once per unique
index during each `song_init()`, never during rendering.

```cpp
#include "samples.h"

// Two stereo frames matching the example descriptor.
static const float kick[] = {0.5f, -1.0f, 0.0f, 0.25f};
extern "C" const float* getSamplePtr(uint32_t index) {
    return index == SAMPLE_KICK_01 ? kick : nullptr;
}
```

Return immutable, interleaved float32 PCM, with left then right for stereo.
Check the buffer length against `song_sample_float_counts[index]` before
returning a pointer. The player cannot check its size. Keep it alive until
the next initialization or the end of playback. A null pointer silences that
sound. With `SONG_SAMPLE_COUNT == 0` no callback is needed.

Sampler voices retain tuning, gate, loop and region settings. Wave playback
uses the fixed-tempo arrangement, including clip offsets, trim, loops and cut
fades. A MIDI generator driven by sample audio cannot be baked from descriptors.

## Minimal WebAssembly

The same generated source builds as a freestanding WebAssembly module, with no
Emscripten glue, WASI or standard libraries:

```sh
node scripts/build-tiny-wasm.mjs --clang /path/to/clang++ --source build/song/song.cpp --out build/song/song.wasm
```

The Clang installation must include the `wasm32` backend and `wasm-ld`. The
LLVM supplied with an Emscripten installation can be used directly; invoking
`em++` is unnecessary. `SQRCTL_WASM_CLANG` is also accepted as an environment
variable by the script. Set the CMake cache variable of the same name to enable
the `sqrctl_tiny_wasm` target and the optional WASM integration tests:

```sh
cmake -S . -B build/native -DSQRCTL_WASM_CLANG=/path/to/clang++
cmake --build build/native --target sqrctl_tiny_wasm
```

There are exactly two function exports, `song_init` and `song_render`, plus the
module's linear `memory` for exchanging audio. Imports are restricted to math
functions and optional `getSamplePtr` in `env`. The build script
uses size optimization, LTO, section collection, stripped symbols, and compact
relocations. The relevant linker options are documented by
[LLVM's WebAssembly linker](https://lld.llvm.org/WebAssembly.html).

`scripts/tiny-wasm.mjs` provides an optional test/embedding helper:

```js
import { instantiate } from './scripts/tiny-wasm.mjs';
const song = instantiate(wasmBytes, 1024);
song.song_init();
song.song_render(song.pointer, 1024);
// song.buffer contains 1024 interleaved stereo frames.
```

For sample songs, pass a third argument to `instantiate`, an array of
interleaved `Float32Array` buffers indexed by the manifest. Use `null` for a
silent sound. The helper copies the buffers into WASM memory and supplies the
pointer callback. A custom host can return its own byte offsets in that memory.

The helper supplies JavaScript `Math` operations and reserves output space by
growing memory at its previous end. This avoids an exported allocator or buffer
query function. The player itself never grows memory. A host can provide its
own equivalent memory and math bindings instead. In particular, C-style round
rounds halfway away from zero, which differs from JavaScript `Math.round` for
negative values.

`wasm-report.json` records the actual imports, exports, raw module size, gzip
size and Brotli size. Compressed figures exclude a decompressor and the math
implementation; they are convenient comparisons, not final intro packer sizes.

## Supported profile

- Fixed tempo and sample rate, with mono output duplicated to stereo or authored
  stereo output. The master BPM must reduce to the authored initial constant.
- Synthesized instruments, authored polyphony/voice stealing, note identity,
  MIDI transpose/filter routes, arrangements, and finite expansion of loops.
- MIDI group ports, note generators, chordizers, arpeggiators, and MIDI-to-float
  converters, including signal modulation of generator and arpeggiator inputs.
- Wired automation, stereo curves, hold/linear interpolation, pattern banks,
  clip offsets, repetitions, and idle values between clips.
- The existing synthesized DSP kernels, effects, mixer and 32-sample feedback
  semantics. Mathematical formulas and stochastic seeds are retained.
- Unexposed manual parameters are frozen. Constant add/multiply expressions are
  folded; exact float constants are pooled and operand indices are compact.

Live audio/MIDI dependencies, changing tempo, and more than two
root output channels are rejected with an explanation. For example,
`examples/instrument.json` includes both a sequencer and a live keyboard input:
remove the live input connection for this export profile. The exporter does not
silently record a live performance or substitute silence for required inputs.
Recording/launch commands and editor state are not part of the arrangement
export. Extremely long or heavily routed arrangements are bounded to one million
expanded sequence events and one million routed note/converter changes to keep
offline generation predictable.
Exports also reject arrangements exceeding the core's held-note or controller
capacity, instead of playing notes that the normal engine would have dropped.

For patches with MIDI processors, export simulates the full arrangement with
the core's scalar renderer over the chosen horizon, preserving event order,
next-sample generator timing, note ownership, and converters used inside voices.
It stores delta-timed note events and exact float changes; `controlEvents` in
`report.json` counts the latter. Export therefore takes longer for these patches,
and rapidly changing converter values increase the embedded data size. The
generated player still synthesizes audio; no audio recording or core runtime is
embedded. External MIDI destinations are omitted. CC, pressure and pitchbend
converters retain their initial value when no authored source produces those
messages; live MIDI routes into processors are rejected, just like live routes
into instruments. Instruments retain their pitch bend range setting, but the
current authored note sources do not emit pitch wheel messages.

## Compressed size

The exporter preserves the compiled topology and authored voice counts. Each
DSP input uses a backward distance within its program, so copies of a subgraph
can share the same byte sequence. The player decodes the indices once at startup.

Note IDs are local to an instrument. Overlapping uses of the same identity keep
one ID until the last matching release, even if a voice was stolen. The encoder
then reuses the lowest free ID. Short arrangements combine the ID, instrument
and gate in one integer and store frame deltas in playback order.

For at least 2,048 routed events across a plan with multiple instruments, each
instrument gets separate streams for frame deltas, ID/gate pairs, pitches and
velocities. A global stream of instrument indices preserves the original
same-frame ordering and random seeds. These streams can take more bytes before
compression. Compare the compressed **whole player** including the decoder.

For curves with at least 64 points, the exporter stores one beat interval when
multiplying it by each point index reproduces every timestamp bit for bit.
Other curves retain their original double-precision timestamps. The player
omits unused modes such as automation banks and delay storage initialization.
The source download also omits unused individually guarded DSP cases.

### Whole-module comparison, 2026-12-13

Both builds used 48 kHz, Clang 22 wasm32, `-Oz -flto` and
`scripts/build-tiny-wasm.mjs` with Node 26.4.0. The baseline was `d9fcf1e`.
The first two examples use 32 seconds. The others use their authored
`data.durationSeconds`. Sizes are bytes after compression. Each pair of
modules produced identical stereo float32 output for the full duration.

| Example | Brotli before | Brotli after | gzip before | gzip after |
|---|---:|---:|---:|---:|
| Basic | 1,449 | 1,130 | 1,555 | 1,181 |
| Eight instruments (`track.json`) | 6,575 | 4,590 | 8,571 | 5,005 |
| Amber Hour | 16,502 | 9,369 | 21,559 | 10,373 |
| Mezzanine | 16,725 | 7,681 | 23,860 | 8,499 |
| Afterimage | 19,485 | 9,442 | 26,330 | 10,488 |
| Blackwater Array | 26,381 | 11,397 | 35,781 | 12,924 |

## Validation and measurements

Run the native exporter/fixture targets as part of the normal build, then:

```sh
ctest --test-dir build/native -R '^(tiny_|behavior)' --output-on-failure
```

With `SQRCTL_WASM_CLANG` configured, this also builds the minimal modules, audits
their imports/exports, and compares their output. Fixtures cover the basic
patch, full eight-instrument track, feedback delay, factory showcase, automation
banks with gaps/offsets, overlapping notes and voice stealing, and a broader
effects/mixer graph. The packed fixture exercises multi-byte note tags,
same-frame events across two instruments, and regular and irregular curves
in the same player. A MIDI fixture adds all four processor types, all arpeggiator
directions, group ports, signal modulation, converter-driven generators and
conversion inside an instrument. They exercise 48 and 44.1 kHz, irregular callback sizes,
whole-buffer rendering, repeated initialization, zero-frame calls, and silence
past the horizon. Invalid export contracts and deterministic generation are
checked separately. Output is compared against both the core's scalar renderer
with sharing disabled and its normal renderer with sharing enabled.

Local results, 2026-09-19: all eight native fixtures match that reference
exactly; the largest difference from the normal renderer is `5.22e-7`.
Maximum WASM sample error across them is `2.39e-7`, within the test
threshold of `1e-5`. The 132 behavior tests also pass with zero callback
allocations/frees. The source extraction did not introduce a second DSP formula
implementation.

| Fixture | Embedded data bytes | Raw WASM bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: | ---: |
| Basic, 32 s | 111 | 2,615 | 1,555 | 1,449 |
| Eight-instrument track, 32 s | 7,277 | 14,658 | 8,571 | 6,575 |
| Feedback delay, 32 s | 404 | 7,286 | 3,911 | 3,666 |
| Factory showcase, 32 s | 1,924 | 12,678 | 6,772 | 6,048 |
| MIDI processors, 4 s | 4,841 | 11,751 | 6,260 | 5,657 |

The track's six math imports are `sin`, `fmod`, `expf`, `roundf`, `tanf`, and
`exp2f`. Its Windows x64 native object contains 6,408 bytes of code and 7,703
bytes of initialized data (14,111 combined), excluding object-format metadata
and the math implementations. It reserves 1,712,512 bytes of zero-initialized
storage. This delay/state storage contributes to runtime
RAM, not embedded payload bytes. The complete intro still needs to account for
its chosen math code, playback host, executable format and packer. No final
demoscene executable size is claimed by these measurements.

### Generator expansion, 2026-10-02

Phase modulation with local feedback, triangle/saw/pulse morphing, filtered
noise bursts and modal resonators use the shared DSP implementation and remain
individually selectable. Burst seeds follow the same per-note initialization as
noise; modal/burst tails survive note-off. Modal storage is statically allocated
at five floats plus the existing stamp bookkeeping per mode per voice.

All 45 CTest checks pass, including nine native/WASM tiny fixtures and symbol
audits. The generator fixture covers overlapping notes, voice stealing,
modulation, burst retriggering and twelve-mode resonators at 44.1 kHz. Its native
output matches both core renderers exactly. The full engine passes 149 behavior
tests on native and WASM with zero callback allocations/frees.

| Fixture | Embedded data bytes | Raw WASM bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: | ---: |
| Existing eight-instrument track, 32 s | 7,275 | 14,658 | 8,571 | 6,575 |
| Generator regression, 4 s | 718 | 8,242 | 4,265 | 3,999 |
| Four-instrument generator showcase, 20 s | 970 | 8,875 | 4,739 | 4,458 |

The existing track's module and compressed sizes are unchanged. The exporter
omits new kernel-specific initialization branches when those kernels are absent
and truncates unused trailing arity entries. Figures still exclude imported
math implementations, host glue and any decompressor.

To audition/export the new voices:

```sh
build/native/sqrctl --patch examples/generator-showcase.json --render build/generator-showcase.wav --seconds 20
build/native/sqrctl_export --patch examples/generator-showcase.json --out build/generator-showcase --seconds 20 --sample-rate 48000
```

### Wavetables and curved envelopes, 2026-10-02

`oscillator.wavetable` and `adsr.curved` are exported only when used. Wavetable
banks use 1–8 frames × 32 signed 16-bit harmonic amplitudes; an eight-frame bank
ships **512 coefficient bytes plus one framing byte**. Only referenced banks are
packaged, identical banks deduplicate, and the player generates six pitch-filtered
levels per frame in `song_init`. Generated float tables never enter the payload.
The full bank needs 393,408 bytes of shared zero-initialized table storage, plus
the common 16,388-byte sine table. Neither allocation nor table generation runs
in `song_render`. Existing songs without these kernels retain their prior sizes.

Measured with the same Clang `-Oz -flto` WASM pipeline as above:

| Same minimal voice, 4 s | Raw WASM bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: |
| Sine + linear ADSR | 3,124 | 1,792 | 1,698 |
| Sine + curved ADSR | 3,299 | 1,855 | 1,763 |
| Eight-frame wavetable + linear ADSR | 4,296 | 2,458 | 2,334 |
| Eight-frame wavetable + curved ADSR | 4,452 | 2,539 | 2,399 |

Curved ADSR costs 65 additional Brotli bytes in this comparison. Wavetable and
curved ADSR together cost 701 additional Brotli bytes, including all eight
harmonic descriptions. These are fixture-dependent compressed deltas, not fixed
per-operator costs. Reproduce with
`node scripts/measure-wavetable-size.mjs /path/to/clang++` after building the
exporter; the script also saves the four sources and reports under `build/`.

| Fixture | Embedded data bytes | Raw WASM bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: | ---: |
| Existing eight-instrument track, 32 s | 7,275 | 14,658 | 8,571 | 6,575 |
| Wavetable regression, 4 s | 1,189 | 7,267 | 3,935 | 3,693 |
| Four-instrument wavetable showcase, 20 s | 1,617 | 7,864 | 4,416 | 4,110 |

All four showcase instruments share one 512-byte bank, despite stereo detuning
and eight voices each. The track, basic and previous generator fixture sizes
remain unchanged. Gzip/Brotli figures cover the WASM module and embedded song
data; imported math implementations, audio host, executable packaging and any
decompressor remain excluded. No final executable packer result is claimed.

Validation: 156 behavior cases on native and WASM with zero callback
allocations/frees; 49 CTest checks, including ten tiny native/WASM fixtures and
symbol audits; 124 frontend tests plus repository/worklet checks; 523 finite,
bounded factory renders. The 960,000-frame native/browser showcase comparison
has maximum absolute error 2.24e-8. Browser checks cover draft editing, apply,
undo/redo, concurrent-edit rejection, frame duplication/removal and save/load.

```sh
build/native/sqrctl --patch examples/wavetable-showcase.json --render build/wavetable-showcase.wav --seconds 20
build/native/sqrctl_export --patch examples/wavetable-showcase.json --out build/wavetable-showcase --seconds 20 --sample-rate 48000
```

### Percussion, noise and strings, 2026-10-02

Four optional kernels add colored noise, sparse bipolar impulses, latched
one-shot envelopes and a dispersive string with pickup filtering. They share the
core/tiny DSP bodies. No sample assets or extra initialization tables are shipped.
The original string, noise and envelope kernels retain their existing sounds.

Isolated four-second, 48 kHz fixtures, compiled with the same `-Oz -flto` pipeline:

| Operator | Raw WASM bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: |
| Original white noise | 2,142 | 1,261 | 1,192 |
| Colored noise (pink selected) | 2,572 | 1,500 | 1,406 |
| Dust impulses | 2,282 | 1,329 | 1,257 |
| Curved ADSR | 2,725 | 1,542 | 1,445 |
| One-shot percussion envelope | 2,688 | 1,521 | 1,432 |
| Original string | 2,913 | 1,697 | 1,605 |
| Dispersive string with pickup | 3,256 | 1,890 | 1,782 |

Colored noise adds 214 Brotli bytes over white noise, dust 65 bytes, and the
richer string 177 bytes over the original string. The one-shot envelope is 13
bytes smaller than curved ADSR here. Compression deltas depend on the surrounding
song; they are not fixed per-node charges. All four noise colors share one kernel.
Reproduce these comparisons with
`node scripts/measure-percussion-size.mjs /path/to/clang++`.

| Fixture | Embedded data bytes | Raw WASM bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: | ---: |
| Percussion/string regression, 4 s | 719 | 7,195 | 3,966 | 3,717 |
| Six-instrument showcase, 30 s | 1,446 | 10,964 | 5,959 | 5,510 |

Existing track, basic, generator and wavetable regression sizes remain unchanged.
The showcase's 153,976 history samples require 1,231,808 bytes of runtime float
and reset-stamp storage; these zero-initialized buffers add no embedded payload.
A single richer string at 48 kHz uses 4,808 floats and 4,808 stamps per voice and
channel (38,464 bytes total). Noise and envelopes only use existing scalar state.
The generated player allocates nothing while rendering. As above, compressed
WASM sizes exclude math implementations, the audio host and decompressor.

Checks cover noise bounds/statistics, deterministic seeds, irregular callbacks,
short-gate one-shots, latched timing, retriggering, voice tails, string tuning at
8/44.1/48/96 kHz, stretched upper modes, pickup cancellation and state migration.
All 163 behavior cases pass on native and WASM with zero audio callback
allocations/frees, as does the new tiny native/WASM regression;
there are 53 CTest checks and 600 finite, bounded preset renders in total.
All 51 presets insert/undo in both browser backends; seven examples play and
round-trip, and all noise colors apply/undo through the editor. The complete
1,440,000-frame showcase agrees between native and WASM within 1.03e-6 maximum
absolute sample error; serialized documents match.

```sh
build/native/sqrctl --patch examples/percussion-strings-showcase.json --render build/percussion-strings-showcase.wav --seconds 30
build/native/sqrctl_export --patch examples/percussion-strings-showcase.json --out build/percussion-strings-showcase --seconds 30 --sample-rate 48000
```

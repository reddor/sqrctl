# Tiny track export

The offline exporter generates a self-contained `song.cpp`, `song.h`, and size
metadata. The generated player exposes exactly two functions:

```c
void song_init(void);
void song_render(float* interleaved_stereo, unsigned frames);
```

It contains one static instance, embedded song data, and statically sized work
buffers. Its only permitted unresolved symbols are math functions actually used
by the patch. It has no allocator, C++ runtime, filesystem, threads, audio device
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
symbols are math operations. The native integration tests automate this check.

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
functions in `env`; the build script rejects every other import or export. It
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

Live audio/MIDI dependencies, sample assets, changing tempo, and more than two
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

The initial pass conservatively keeps the compiled DSP topology and authored
voice counts. It does not yet perform full dead-code elimination, per-kernel
state layout packing, delay-capacity reduction or repeated-note-pattern
compression. This preserves state and random note-age behavior while providing
a small runtime. Those are follow-up size opportunities, rather than reasons
to add more CPU-oriented runtime machinery.

## Validation and measurements

Run the native exporter/fixture targets as part of the normal build, then:

```sh
ctest --test-dir build/native -R '^(tiny_|behavior)' --output-on-failure
```

With `SQRCTL_WASM_CLANG` configured, this also builds the minimal modules, audits
their imports/exports, and compares their output. Fixtures cover the basic
patch, full eight-instrument track, feedback delay, factory showcase, automation
banks with gaps/offsets, overlapping notes and voice stealing, and a broader
effects/mixer graph. A MIDI fixture adds all four processor types, all arpeggiator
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

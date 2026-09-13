# DSP, sequencing and performance

The priority is complete-track synthesis with many instruments on native and WASM targets. Sample handling is secondary. The old engine's 32-sample operator execution and separate note/parameter sequencing informed this direction; the measurements below compare two versions of the **new** core, not the old engine.

## Render execution

Operators run over blocks of up to 32 samples in preallocated planar buffers. The dispatcher splits a block at admitted MIDI events, scheduled parameter changes, and compiled note events. Audio-rate modulation remains sample based inside a kernel. A quantum of one provides a scheduling reference in tests; ordinary hosts use the default of 32. Feedback always delays by 32 samples, including with irregular host callbacks.

Parameters now have one shared buffer per stable parameter/channel identity. Preparation binds every reader directly to that buffer and excludes parameter instructions from per-voice dispatch. Manual smoothing advances even when voices are idle, so a newly started voice inherits the current value. Timed manual changes use a sorted binding lookup instead of scanning every voice. Automation overwrites the shared output buffer while preserving the underlying manual state. Ordinary intermediate buffers are allocated only for instructions that still execute.

Preparation also classifies voice dependencies. Constants, shared parameters, incoming group/audio signals and stateless arithmetic derived entirely from them are computed once per instrument block. Each voice points directly to those buffers. Oscillators, noise, envelopes, samples, delays, feedback and filter integrators retain per-voice history, even with constant inputs.

One-pole and SVF coefficient sets are shared when their cutoff/Q references are common to every voice, or when multiple root filters use the same references. Different SVF output modes can share coefficients while keeping separate integrators. Modulated coefficients are calculated per sample once per set; settled sets use the cached coefficients. Note-dependent cutoff/Q uses the private filter path. Shared caches are prepared locally and do not change the node document or binary plan ABI. Sample-rate changes invalidate retained private coefficient caches.

`PreparedPlan(spec, false)` disables this expression/coefficient sharing for numerical and performance comparisons; existing shared parameter buffers remain enabled. `describe_plan` reports `sharedVoiceOperators`, `sharedCoefficientSets` and the resulting `renderCalls`. These are derived locally on both targets.

Constant and settled manual parameter blocks use fills. MIDI pitch conversion runs once per block. Both filter kernels cache their coefficients while their input settings remain unchanged; genuinely moving cutoff/Q signals still update per sample. Sine uses a 4096-interval table with linear interpolation, prepared away from the callback. Programs, voice buffers, lookup tables and delay storage are allocated before activation.

Voice state migration uses separate operator, instrument/voice, and kernel identities. This fixes an XOR-combination collision exposed by the many-instrument fixture. Noise is seeded per note activation so different amounts of silent release padding cannot change the next note's sound. Root noise remains a continuous stream. Compatible graph replacement preserves active state.

## Sound generation

| Kernel | Current behavior and limits |
| --- | --- |
| `oscillator`, sine | Double phase accumulator, float frequency increment, linear table interpolation. The tested peak interpolation error is below 4e-7 at unit amplitude. |
| `oscillator`, saw | Second-order PolyBLEP correction at the wrap discontinuity. Frequency is limited to ±0.49 times the sample rate. |
| `pulse` | PolyBLEP corrections at both edges; audio-rate width input clamped to 0.01–0.99. Same frequency limit as saw. |
| `filter` | One-pole lowpass, retained for simple and inexpensive filtering. |
| `filter.svf` | Linear topology-preserving state-variable filter, lowpass/highpass/bandpass/notch. Cutoff 0–0.49 times sample rate; Q 0.5–20; denormal-scale integrator values flushed to zero. |
| `adsr` | Linear attack/decay/release segments with durations rounded to samples, 0–10 seconds, sustain 0–1. Retrigger starts from the current level. Zero-length segments advance immediately. |
| `envelope` | Existing exponential AR; its duration inputs are time constants, unlike ADSR's segment lengths. |
| `noise` | Deterministic xorshift source, independent per-note initialization and per-operator state. |

The SVF equations follow the trapezoidal-integrator derivation in [Andrew Simper's linear SVF notes](https://cytomic.com/files/dsp/SvfLinearTrapOptimised2.pdf). It is a linear filter; nonlinear saturation and oversampling are not implemented.

PolyBLEP reduces aliasing; it does not eliminate it. In the 4096-frame coherent spectral fixture (4558.59375 Hz at 48 kHz), energy outside legal harmonics is 0.01777 of a naive saw and 0.00776 of a naive pulse. These are fixture results, not universal rejection specifications. Fast PWM/FM, hard sync and nonlinear processing need further spectral tests and algorithms. The existing hard clip can introduce aliasing.

Filter tests check DC and cutoff-frequency gain at 44.1, 48 and 96 kHz, plus a resonant cutoff sweep. ADSR tests check exact stage endpoints, retrigger and zero durations. Render tests compare one-sample scheduling with 32-sample scheduling, including timed parameters, MIDI and noise retriggers. The full arrangement parity check uses different native/WASM callback sizes and a 2e-6 absolute sample tolerance.

## Sequencing

Polyphonic patterns and clip placements compile on the control side into sorted note-on/off events with beat positions and note identities. The audio side advances cursors; it does not parse JSON, expand patterns, or allocate per note. Internal identities let overlapping identical pitches release the right voice. Durations remain in beats through tempo changes. Compensated beat-clock accumulation prevents callback subdivision from accumulating timing drift; a three-minute regression checks exact sample positions at 128 BPM. Stop/seek clear held notes; seek does not reconstruct notes already in progress.

See [README.md](README.md#dsp-and-sequencing) for the JSON format and [examples/track.json](examples/track.json) for eight instruments arranged over 64 beats. Run `node scripts/generate-track.mjs` to regenerate that fixture. The fixture includes synthesis, polyphony, velocity, repeated patterns, shared modulation, implicit summing, stereo expansion and shared delay.

Persisted `automation` nodes now add linear or held-step curves to the beat timeline, including multichannel values and looping. Each enabled lane owns one mutable, unconnected parameter while transport plays. Stop restores the manual value; seeking evaluates the curve at the new position on playback. Changing a lane preserves held voices. Lanes compile into bounded curve data and parameter bindings, and evaluate without per-point callback allocation or MIDI/live-event queue traffic. See [the automation contract](README.md#parameter-automation) for ownership, validation and deletion rules.

The track fixture includes four lanes: a master fade, looping bass-filter cutoff, looping pulse width, and stepped echo levels. Regression coverage includes exact ramp/step endpoints, tempo changes, seek/stop/resume, channel widths, late voices, manual edits during automation, plan replacement, replication, dependent-lane deletion and malformed binary plans. A load-then-play regression also exposed and fixed panic queue draining that discarded a newly submitted play command.

## Benchmark procedure

```powershell
.\build\native\sqrctl_benchmark.exe 16 8 2
node build/wasm/sqrctl_benchmark.js 16 8 2
.\build\native\sqrctl_benchmark.exe --patch examples/track.json 32
node build/wasm/sqrctl_benchmark.js --patch examples/track.json 32
```

Arguments are instrument count, held voices per instrument, and measured seconds of audio. Each voice has two stereo sine oscillators with detuning, a summed input, a one-pole lowpass, AR envelope and gain. The fixture warms up for 64 callbacks, then measures 128-frame callbacks at 48 kHz. Compilation/preparation is measured separately. It validates nonzero finite output and event admission. The capacity test uses 32 instruments × eight voices; it deliberately has no timing pass/fail threshold.

`--patch` measures a complete arrangement after the same warmup, starting transport at beat zero. That warmup runs with transport stopped. File access happens only in the benchmark host; the WASM/Node benchmark enables Node filesystem access for loading the fixture. Its `activeVoices` field is null because polyphony varies through the arrangement. The current example has eight instruments and four automation lanes; it is a lighter workload than 256 continuously held voices.

`realtimePercent` is elapsed rendering time divided by audio duration, expressed as a percentage. It is not operating-system CPU utilization. At 48 kHz, a 128-frame callback has 2666.7 microseconds available. Mean, p99 and maximum durations are reported because a mean below that deadline does not prove reliable live playback. These runs exclude device-driver overhead and concurrent graph edits.

Reference environment: Windows, Intel Core Ultra 7 258V; native LLVM MinGW 23.1.1 `RelWithDebInfo` (`-O2`), WASM Unity Emscripten 4.0.20-git (`-O2`) under Node 26.4.0. All measurements below were taken locally on 2026-09-11. Background load and processor power state were not controlled; compare paired runs when judging a code change.

### Voice sharing pass

Run `node scripts/benchmark-pairs.mjs 3` after building both targets. It alternates reference/shared order within each pair, checks identical checksums and records the raw runs in `out/benchmark-sharing-paired.jsonl`. Both modes use the same compiled executable and kernel code. `--reference` disables only the new sharing; `--modulated` adds a common LFO, per-instrument depth/offset arithmetic and stereo SVFs to the dense fixture. Use these flags directly on either benchmark executable, including `--reference --patch examples/track.json 32`.

Five pairs per workload/target after the settled-coefficient fast path was added. Percentages are medians of elapsed render time divided by audio duration; the reduction column is the median of the five within-pair reductions.

| Target / workload | Reference, % realtime | Shared, % realtime | Paired render-time reduction |
| --- | --- | --- | --- |
| Native / 256 steady voices | 32.11% | 32.55% | -1.38% |
| Native / 256 modulated voices | 46.02% | 40.75% | 11.98% |
| Native / complete 32-second track | 1.31% | 1.26% | 4.24% |
| WASM / 256 steady voices | 38.50% | 36.99% | 4.29% |
| WASM / 256 modulated voices | 54.79% | 43.63% | 20.40% |
| WASM / complete 32-second track | 1.84% | 1.71% | 6.89% |

All paired checksums matched exactly. The native steady-filter fixture has a small regression: 0.20-2.17% more render time across its five pairs. Sharing therefore benefits modulation and the track more than inexpensive settled one-pole filters; it is not a universal speedup. Modulated-filter reductions ranged from 11.32-12.49% natively and 16.55-20.77% in WASM. Absolute results differ substantially from previous sessions, so the paired comparisons carry more weight than comparisons with historical totals.

The full track took a median 402 ms native / 549 ms WASM, excluding preparation. Modulated-voice callback p99 medians were 1402/1575 microseconds, with observed maxima of 1889/2261 microseconds across these runs. These offline runs exclude device and live-edit load. Their observed deadlines do not establish a live-device guarantee.

The modulated fixture executes 3807 calls versus 4479 in the reference, with 96 shared voice operators and 32 shared coefficient sets. It still has 7041 expanded operators in its local plan; the shared document is unchanged. Filter histories and note-dependent modulation remain per voice. No binary-plan format change is required.

All 64 behavior tests, both 32-instrument capacity checks and the full automated track passed on native and WASM. Callback allocation/free instrumentation remained zero. Numerical tests cover shared/private dependency changes during held notes, voice stealing, audio inputs, settled-to-moving coefficients, output modes and sample-rate cache invalidation. Headless Edge also verified metadata edits without suspending its real AudioWorklet. Native/WASM documents matched; sample error was zero for the basic patch and at most 4.47e-8 over the complete 1,536,000-frame stereo track.

The raw final measurements are in `out/benchmark-sharing-paired.jsonl`; `out/benchmark-sharing-summary.jsonl` contains the six summaries. The earlier iteration is retained in `out/benchmark-sharing-before-constant.jsonl`. These files are ignored local outputs; the checked-in paired-run script reproduces the experiment.

### Previous automation pass

Three runs per fixture, reporting median percentage of real time:

| Workload | Native | WASM/Node |
| --- | --- | --- |
| 16 instruments / 128 held voices, 2 seconds | 27.68% | 34.14% |
| 32 instruments / 256 held voices, 2 seconds | 57.47% | 67.18% |
| Eight-instrument automated arrangement, 32 seconds | 2.29% | 2.86% |

The full arrangement took 733 ms natively and 914 ms in WASM/Node in the median runs, excluding preparation. Callback p99 was 238/308 microseconds, respectively. Dense voice runs showed deadline overruns, and an occasional native full-track callback exceeded its deadline too. These are offline CPU measurements and do not certify live-device reliability.

The absolute dense-run results were slower than the previous session's measurements below, despite less repeated work. To distinguish the code change from environmental variation, a temporary held-parameter reference was built from the current kernels. It executes per-voice parameter fills in the ordinary operator loop; it has no automation or manual-edit semantics and is only valid for the held-voice fixture. Five adjacent reference/shared pairs alternated execution order, rendering two seconds at 32 instruments × eight voices:

| Target | Reference median, % realtime | Shared-parameter median, % realtime | Median reduction within each pair |
| --- | --- | --- | --- |
| Native | 61.94% | 57.14% | 7.35% |
| WASM/Node | 71.62% | 68.47% | 5.22% |

All paired checksums matched exactly. Per-pair reductions ranged from 5.01–7.81% natively and 0.79–9.45% in WASM. This supports a modest gain for parameter sharing in this fixture, rather than attributing differences between separate sessions to the code. The temporary probe and raw pairs are in ignored `out/benchmark-reference-render.cpp` and `out/benchmark-parameter-paired.jsonl`; normal current measurements are in `out/benchmark-shared-native.jsonl` and `out/benchmark-shared-wasm.jsonl`.

The dense fixture previously dispatched 5758 expanded instructions per full block. It now dispatches 3710 instructions and prepares 256 shared parameters once: 35.6% fewer operator dispatches. Intermediate signal storage, including shared parameter buffers, falls from 184256 to 126912 floats, a 31.1% reduction for this fixture. Stateful DSP still dominates enough work that the CPU gain is much smaller than the dispatch reduction.

All 56 behavior tests, the 32-instrument capacity check, and the complete automated-track check passed on native and WASM with zero observed callback allocations/frees. Headless Edge verified parameter ownership during automation, manual-value restoration on stop and the automated track in a real AudioWorklet. Full 32-second native/WASM parity passed with maximum absolute sample error 4.47e-8.

### Previous block-rendering pass

The block-rendering columns below are medians of three independent two-second runs, captured before shared parameters and automation. The scalar column is the single earlier baseline run. These are historical checkpoints, not controlled comparisons with the current pass.

| Instruments | Held voices | Earlier native scalar, % realtime | Native block renderer, % realtime | WASM/Node block renderer, % realtime |
| --- | --- | --- | --- | --- |
| 4 | 32 | 11.55 | 4.81 | 5.34 |
| 8 | 64 | 26.57 | 9.62 | 10.87 |
| 16 | 128 | 50.07 | 19.27 | 21.67 |
| 32 | 256 | 104.76 | 38.87 | 43.55 |

Across those three 256-voice runs, native measured 38.76–39.28% realtime and WASM 43.50–43.79%. For the median runs, native callback p99/max were 1589/1712 microseconds and WASM 1809/2126 microseconds. Other runs showed larger scheduling spikes, including deadline overruns; these short measurements do not establish a worst-case device budget. Node timings are not AudioWorklet deadline measurements.

At that checkpoint, 46 behavior tests and the 32-instrument capacity check passed on native and WASM. The original arrangement, before automation was added, matched native/WASM audio within 5.96e-8 over 1,536,000 stereo frames.

Raw local runs are in the ignored `out/benchmark-before.jsonl`, `out/benchmark-native-final.jsonl` and `out/benchmark-wasm-final.jsonl`; the benchmark executable regenerates current measurements. The README records the build and integration commands.

## Next priorities

1. Measure buffer liveness reuse, SIMD/fusion and live plan activation costs. Shared parameters, voice-invariant arithmetic and eligible filter coefficients are implemented.
2. Automation clip placements, recording, reusable patterns and curved interpolation; improve note chasing and live pattern replacement.
3. Extend spectral and transient tests across pitch/PWM/FM sweeps, then add better modulation and nonlinear DSP where measured quality needs it. Voice stealing still resets a voice and can click.
4. Measure long-running device deadlines under MIDI and edit load, add sanitizer runs and broader host hardware coverage. WASM structural preparation still suspends the AudioContext.

Sample decoding/streaming, frontend work and WebSockets remain behind these priorities. This pass establishes measurable DSP and sequencing behavior; it does not claim feature or performance parity with the old engine.

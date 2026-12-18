# Samples, Sampler and Wave lanes

## Sample library

1. Open **Samples** in the toolbar. Choose **＋ Folder**, choose **Files…**,
   or drop a folder or WAVs into the panel. Scans include subfolders. Use the
   collection menu to select a folder, rescan it with **↻**, or remove it
   with **−**. Removing a collection leaves the originals and imports intact.
2. Search by name, folder or tag. **★** saves a favorite. The library suggests
   tags from file and folder names. For example, `Vox_Loop_125bpm_F#min.wav`
   suggests Vocal, Loop, 125 BPM and F# min. Edit the comma-separated tags
   under the waveform, or use **↺** to restore suggestions. Tags do not change
   pitch, tempo or playback mode.
3. Enable audio and click a sound to hear it. Use **↑** and **↓** to audition
   neighboring results, **Enter** to toggle playback and **Esc** to stop.
   The preview volume is independent of the mixer. A single Web Audio player
   previews up to 32 MiB of decoded audio outside the engine.
4. Drag a result to the Patch canvas to add a sampler, onto an existing sampler
   to replace its WAV, or onto a Wave track or Live slot to place it. You can
   also use the button beside the preview volume. **Imported** lists sounds
   available from this browser's WAV cache or the current session.

Scanning and auditioning leave the song and engine sample budget untouched.
The browser scans one WAV at a time in a worker and skips unchanged files on
rescan. Matching audio IDs share one result. In browsers with Web Crypto,
the scanner computes IDs for files up to 16 MiB decoded. Larger files and
scans without Web Crypto use location, size and modification time for the
catalog entry. Import always uses the engine's verified audio ID.

The browser saves the index, favorites and tag edits locally for this site.
Where supported, **＋ Folder** also saves a read-only directory handle. Rescan
to renew permission. After a reload, reselect dropped folders, individual
files or folders picked without handle support to reconnect their originals.
Only sounds used in the song are copied to the existing import cache.

To browse folders on the same machine as the native server, start it with
one or more explicit roots and choose **Scan server** on its loopback editor.

```powershell
./build/native/sqrctl_webserver.exe --webroot web/dist --sample-root "D:\Samples"
```

Server scanning is optional and works with or without `--live`. The server
keeps its index in memory until shutdown. Each scan verifies new or modified
WAVs on a background thread. Audition downloads the selected WAV to the
browser. Song files store sample IDs and edits. Keep the original WAVs
available when opening the song on another machine.

## Source export and snapshots

**Share snapshot** and **Save a cloud copy** are disabled for projects with
Sampler nodes or Wave lanes. **Source export** sends the song and referenced
sample descriptors, including filenames, to the converter. Audio stays local.
The [generated player](tiny-export.md#external-samples) reads your buffers via
`getSamplePtr`. See `samples.json` in the ZIP for the index, ID and format of
each required sound. The included WAV example accepts raw float32 files.

## Play a WAV in Patch

1. Drop a WAV on the canvas or add **Sampler** from Sources and choose a file.
   Dropping on an existing sampler replaces its sound, preserving connections,
   tuning, gain and mode. A different file ID resets the points to the full
   duration. Reimporting the same ID keeps your points.
2. Select the node to edit it in Properties. Click the file strip on its card
   or double-click the node for the larger editor. **Audition** plays the
   selected region directly in the browser at its root note with the stored
   rate, tuning and gain. This bypasses patch wiring, modulation and effects.
   You can preview before connecting the node or starting the transport.
3. Drag **S** and **E** to trim. In **Sustain loop**, use **L1** and **L2**
   to set the repeat interval. The fields below accept precise frame numbers.
   Arrow keys move a focused handle by one frame, Shift by 100. One drag makes
   one undo step. Double-click to zoom, scroll the view with the horizontal
   slider, or choose **Region** or **Fit**. Edits leave the WAV intact.
4. For an unwired sampler in Root, **Make instrument** moves it into an
   eight-voice instrument and adds a keyboard, velocity scaling and a mixer
   channel. **Pitched** follows MIDI notes and pitch bend. **Fixed pitch**
   uses the stored pitch. To build your own instrument, wire `note.gate` to
   `gate`, optionally `note.pitch` to `pitch`, and route `out` to your chain.

**Keep the WAVs.** A downloaded project contains IDs and settings only.
The editor caches the original WAVs in IndexedDB for the current browser
and origin. Local autosave, opening a project and undo can reload from this
cache. If storage is unavailable or cleared, import the original WAVs before
reopening. A missing file leaves the recovery draft intact. **Clear WAV**
removes the assignment and keeps the node. Before importing, the browser
releases unused audio from its renderer. A replacement must temporarily fit
alongside the current sound. If it cannot, clear the assignment first.

For the native server, open its own editor on localhost or 127.0.0.1. A
file pick or drop sends acknowledged WAV chunks to the local server. The
server keeps imports in memory until shutdown. Browser cache restoration
never uploads files. After a server restart, import dependencies again
before loading the project. Control-only servers also need the WAV in each
browser rendering the shared graph. A follower silences unresolved readers
until the matching file is loaded. Audition uses a temporary Web Audio
buffer for the open editor outside the renderer's WASM budget.

## Wave lanes

Drop one WAV at a time in **Arrange** or **Live**. The first drop creates a
stereo Wave lane and routes it through a new mixer channel. **Add Wave**
creates an empty lane with the same routing. In Patch, adding a Wave lane
from the palette lets you wire its stereo `out` yourself.

- **Arrange** — Drop on a Wave track at a snapped beat, or use the **＋ Wave**
  row to layer another track. Clips within one lane cannot overlap. An import
  also fills the first available Live slot. Use the library's **＋** to add a
  pattern without placing a clip.
- **Edit a clip** — Drag either edge. The left edge changes the offset into
  the pattern. With **Loop** on, the waveform repeats as you extend the right
  edge. With it off, the remaining time after the first pass is silent.
  **Split** uses the snapped playhead and preserves phase across the cut.
- **Edit the source** — Double-click a clip, library pattern or Live slot name.
  Drag **S** and **E** or enter frame numbers. **Audition** previews at the
  project tempo. The selected audio fills the pattern length in beats by
  changing playback speed and pitch together. **Use natural length** sets
  that duration to play at the original rate at the current tempo.
  For instance, a two-second WAV starts at four beats at 120 BPM. Changing
  the tempo to 90 BPM plays those four beats at 0.75× speed.
- **Linked edits** — Source changes affect all placements of that pattern.
  Changing its beat length scales offsets to preserve their relative position.
  Clip start and length stay fixed. Choose **Make unique** first to edit
  just one copy. All copies share the original PCM.
- **Live** — Drop on a slot to assign a pattern to a scene. Replacing a slot
  keeps the previous pattern in the bank. **Loop in Live** controls the next
  launch. One-shots stop the lane when finished. Scene launch, stop, return
  to arrangement and arrangement recording use the same clock as MIDI and
  automation. MIDI recording remains specific to note lanes.

The `sequencer.wave` node lives outside instruments. Each of up to 64 lanes
holds 64 patterns, 128 slots and 256 placements. Each pattern names its
`asset` by content ID, an inclusive `startFrame`, an exclusive `endFrame`,
a beat `length` and an optional `loop` flag. The placement has its own loop
flag and beat offset.
Mono sources feed both channels. A seek resumes at the corresponding source
frame. Short fades soften trimmed placement edges. Loop boundaries have no
crossfade, so choose matching endpoints to avoid clicks.

This bank repeats an eight-beat region for 32 beats starting at beat 16.
The asset ID is abbreviated.

```json
{
  "patterns": [{
    "id": "break", "name": "Break", "asset": "sha256:…",
    "startFrame": 0, "endFrame": 192000, "length": 8, "loop": true
  }],
  "slots": ["break", null],
  "clips": [{
    "id": "verse", "pattern": "break", "beat": 16,
    "length": 32, "offset": 0, "loop": true
  }]
}
```

Wave patterns share the sampler's WAV cache, ID-only project format and
memory limits. Patterns still reference their files after deleting their
last clip. Delete unused patterns to free those references. Thumbnail views
share up to 32 KiB of peaks per file outside the WASM heap. Opening the
editor decodes a temporary full-resolution buffer for trimming and audition.

## Sampler settings

The `sample` node accepts mono `gate`, `rate` and `pitch` signals and produces
mono or stereo `out` according to the source. Without `data.asset` it is silent.
Playback settings live in the node's `data` object.

| Field | Default | Meaning |
| --- | --- | --- |
| `asset` | absent | Content ID returned by import |
| `mode` | `oneShot` | `oneShot` plays through note-off. `gated` fades out over 3 ms on release. `loop` repeats while held and plays the remainder after release. |
| `startFrame`, `endFrame` | 0, source length | Source frames including start and excluding end |
| `loopStart`, `loopEnd` | start, end | Non-empty half-open range within the trim |
| `rootNote` | 60 | MIDI note 0–127 that plays at the original pitch |
| `tuneCents` | 0 | Fine tuning from −1200 to +1200 cents |
| `gain` | 1 | Linear multiplier from 0 to 4 |

A positive pitch in Hz multiplies speed by pitch divided by root frequency.
Zero or an unconnected pitch plays at the root. Tuning multiplies speed by
`2^(tuneCents / 1200)`. Loop interpolation wraps at the loop boundary while
held. There is no crossfade, so choose matching endpoints to avoid clicks.

## Try it on native

Import a sound into a directory of your choice. The CLI writes the sample
descriptor to stderr and the empty project to stdout.

```powershell
./build/native/sqrctl.exe --sample-dir ./out/sounds --sample kick.wav --dump > $null
```

Put the reported ID in `hit.json`. This simple patch starts a one-shot as
soon as its gate rises.

```json
{
  "operations": [
    { "op": "node.create", "id": "hit", "type": "sample",
      "parameters": { "gate": [1], "rate": [1] },
      "data": { "asset": "sha256:REPLACE_WITH_THE_REPORTED_DIGEST" } },
    { "op": "connect", "id": "audio", "from": "hit", "output": "out",
      "to": "master", "input": "audio" }
  ]
}
```

```powershell
./build/native/sqrctl.exe --sample-dir ./out/sounds --patch hit.json --render out/hit.wav --seconds 2
```

Repeat `--sample` for several files. With `--sample-dir`, imports produce
verified, metadata-free float WAVs named by digest. On startup the CLI looks
up the patch's IDs there and verifies the files before loading. The originals
can move. Without a directory, `--sample` preloads for this process only.
The CLI's managed directory is independent of the server's read-only
`--sample-root` folders.

## Use the browser engine

With an existing [SqrctlHost](../hosts/wasm/host.mjs), pass a WAV File or
Blob. The return value contains `id`, `rate`, `channels`, `frames` and `bytes`.

```js
const sound = await host.importSample(file);
await host.request('transaction', { operations: [
  { op: 'node.create', id: 'hit', type: 'sample',
    parameters: { gate: [1] }, data: { asset: sound.id } },
  { op: 'connect', id: 'audio', from: 'hit', output: 'out', to: 'master', input: 'audio' }
] });
console.log(await host.stats());
```

Direct host API imports are local to this host. Keep the WAV and import it again before
reloading the patch in a fresh session. Project JSON contains references only.
The worker decodes and hashes before suspending audio. The host then suspends
the context for upload and verification. Expect a short pause while importing
a new sound during playback. Repeated imports of an existing ID skip upload.
Each chunk is at most 256 KiB and only one is in flight. Once installed, a
graph change sends descriptors and reuses the worklet's PCM.

Use `host.releaseSample(sound.id)` to reclaim memory after removing references.
It returns false for an unknown or still referenced sound. Hosts implementing
undo should retain the source file for reimport. `host.stats()` reports
`sampleCount`, `sampleBytes` and `sampleBudget` for resident imported assets.
`plan` reports the number and bytes of distinct samples used by the compiled
graph, including legacy inline assets. These counts can differ.

## Playback and identity

- Accept mono or stereo little-endian RIFF WAV at 8–192 kHz, with signed
  PCM16, PCM24 or IEEE float32 data. Reject invalid frames, unsupported
  formats and non-finite floats. The CLI and browser host limit the input
  file to the decoded budget plus 1 MiB. Imports currently buffer one input
  file and its decoded audio temporarily.
- Hash the ASCII bytes `SQR1`, then sample rate, channel count and frame count
  as three little-endian unsigned 32-bit integers, then interleaved little-endian
  float32 PCM. Divide signed integers by 32768 or 8388608. Convert negative
  zero to positive zero. The ID is `sha256:` plus 64 lowercase hex digits.
  Tags, paths, engine rate and playback speed have no effect on identity.
- The sampler is monophonic per instance.
  A rising gate retriggers. Rate 1 follows source time at the engine rate.
  The current reader uses linear interpolation and clamps rate to 0–16.
  Stereo has one cursor. Inside an instrument, each voice has an independent
  cursor sharing the same immutable PCM, and note-off lets a one-shot finish.
- C++ hosts call `decode_wav` or `make_sample`, then `Engine::register_sample`.
  [The C API](../include/sqrctl/c_api.h) separates decode, transfer and
  registration. The external renderer checks the content ID before accepting
  the uploaded data. Binary plan ABI 17 adds Wave banks to ABI 16's per-node
  regions. The decoder reads ABIs 9–15 as full-length one-shots.
  Rebuild worker, worklet and module together. The
  original `asset.put` API retains inline mono PCM and its separate limits.
  The canonical SHA-256 ID namespace is reserved for verified imports.

## How much sample memory fits in WASM?

Start with **16 MiB of unique decoded PCM per browser engine** and 256 MiB
on native, with up to 128 distinct imported assets. These are admission
limits. Sample-free projects reserve no PCM pool. At 48 kHz, 16 MiB holds
about 43.7 seconds of stereo or 87.4 seconds of mono. A four-second stereo
loop takes 1.46 MiB even if eight voices play it.

The production WASM module has two independent fixed 128 MiB memory instances,
one per worker and worklet. The budget must fit in the renderer alongside an
active plan, its pending replacement and transfer scratch. The following
measurements used Emscripten 4.0.23 and Node 26 on Windows. Values are MiB.

| Fixture | Renderer, no PCM | Renderer, 8 MiB | Renderer, 16 MiB | Unused above break, 16 MiB | Control worker, 16 MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Race Condition | 45.41 | 53.44 | 61.44 | 66.56 | 43.77 |
| Night Ferry | 36.96 | 44.98 | 52.98 | 75.02 | 58.29 |
| 29 mono delays | 72.52 | 81.27 | 89.27 | 38.73 | 49.16 |
| Delays, 32 full wavetable banks, 32 eight-voice instruments | 97.47 | 105.59 | 113.59 | 14.41 | 46.61 |

[The memory test](../scripts/sample-memory.mjs) instantiates the production
module twice for each trial, loads a project, imports a stereo file, routes
four samplers and four Wave lanes to the master, then replaces the graph four times. It samples
the renderer's allocator break before retiring the previous plan and reports
the worker's final break. This includes reusable allocator blocks, static
data and stack. It excludes JS memory, browser overhead and file backing.
Measure process RSS separately to include those costs. The combined fixture
allocates voices without triggering MIDI and uses 31.86 MiB of delay state
per plan. Adding another 8 MiB of memory pressure left only 6.41 MiB above
the break. Keep that margin for real edits, fragmentation and larger graphs.
The figures are workload-specific. There is no guarantee every combination
of independently allowed DSP and sample capacities fits.

The headless Edge AudioWorklet test imports a full-budget WAV, reimports it,
rejects malformed and over-budget files, checks continued playback after
graph replacement, releases the asset and loads a new sound. The memory
test also prints the 99th percentile time for 128-frame calls as a local
diagnostic. Hardware audio deadlines and mobile browsers need separate checks.

Run these checks after building native and WASM. `SQRCTL_NATIVE` can select
a different native executable.

```sh
node scripts/sample-parity.mjs
node scripts/sample-memory.mjs
npm run test:browser
npm --prefix web run test:sampler
```

# The sample update

**Implementation status, 18 December 2026.** The shared infrastructure and
[sampler editor](docs/samples.md) support WAV drops, audition, trim and loop
points, pitched or fixed-pitch instruments, and browser caching. Native CLI
storage is opt-in via `--sample-dir`. Loopback server imports stay in memory.
[Wave lanes](docs/samples.md#wave-lanes) support WAV drops, repitched playback,
linked source edits, non-destructive clipping, looping, splitting, Live scenes
and arrangement capture. The [sample library](docs/samples.md#sample-library)
indexes browser folders and optional loopback server folders, with audition,
editable filename-based tags, favorites and drag and drop. The browser
remembers its catalog locally. The server index lasts for the process.
Managed server storage, loop crossfades and portable bundles remain planned.

Design proposal for SQRCTL. Ship one-shots, pitched instruments and loops on
**both native and WASM** in the first release. Use the same sample IDs,
nodes, timing, audio reader and song bundles. The browser engine runs a
smaller set of sounds at once and uses a different storage provider.

**Recommendation.** Keep a reusable library across songs. Native users can
index packs in place and preserve sounds on first use. Browser users can
drop files, reuse locally cached sounds and download a self-contained song
that reopens after clearing site data. Patches contain IDs and musical edits.

**The release test** is a song made from a drum hit and a stereo break. Play
the hit chromatically, launch the break in Live, capture a performance into
Arrange, and use a slice of the same break in a second instrument. Save, move
the source folder and reopen. Send one file to a musician with an empty
library. They should hear the same song, see the same waveforms and be able
to edit every clip. The file should contain exactly two audio assets. Run
this test in both directions between native and a fresh browser profile.

## What playing with samples feels like

Add a **Samples** browser beside the preset and pattern browsers. Search,
filter, use the arrow keys to audition, and drag the result to its destination.
Preview plays through the active engine at an adjustable level. Allow one
preview at a time. Stop it on dismissal, disconnect or panic, and
exclude it from saved state and offline renders.

| Drop target | Result |
| --- | --- |
| Patch or **Add instrument** | A playable sampler instrument with note input, velocity and mixer routing. Offer **One-shot** and **Pitched** starters. |
| An existing sampler | Replace its sound after preparation. Keep the wiring. Show the proposed region and tuning before resetting any incompatible settings. |
| Empty space in Arrange | A Wave lane routed to a mixer channel, with a waveform clip at the snapped beat. |
| A Wave lane or Live slot | A pattern in that lane's bank, placed in the timeline or assigned to the slot. |

Use the same actions for a file dropped from disk. Each drop is one undo
step. Double-click a waveform to zoom, audition a region, trim, set fades
and edit loop points. Destructive audio editing and recording can come later.
Show the audio used by the current song, its decoded memory cost and every
place each sound is referenced.

## Two ways to play the same sound

### Sampler in Patch

**The sampler node is monophonic.** Each instance has one playback cursor,
gate history and loop/release state. In Patch, a new trigger restarts that
reader. Inside an instrument, the engine creates one instance per voice.
The instrument handles note assignment, sustain and stealing.
An eight-voice instrument can play eight independent pitches from one shared
audio buffer. The node has no MIDI allocator or polyphony setting of its own.

Voice count and channel count are independent. One reader can output mono
or stereo. Both stereo channels use the same cursor, advancing once per frame
even when the compiler emits two channel operations. Keep the reader in
[per-voice execution](src/layout.cpp) even when its inputs are constant.

Extend the existing `sample` node. Keep `data.asset`, a rising-edge `gate`,
`rate` as a speed multiplier and `out`. A plain existing node still plays
once at its original speed. Add a source region, root MIDI note, fine tuning
in cents, optional pitch input in Hz, gain and selectable behavior.

- **One-shot** plays through note-off. Retrigger starts at the region start.
- **Gated** releases with a short de-click fade on note-off.
- **Sustain loop** plays the attack once, repeats a subregion while held
  and plays the remainder on release. Offer a short loop crossfade.

The pitched starter connects `note.pitch` (already in Hz) and
`note.gate`, and scales output by
`note.velocity`. Advance the source cursor in frames per output frame by
`sourceHz / engineHz × rate × pitchHz / rootHz × 2^(cents/1200)`, using a
pitch ratio of one for an unconnected pitch port. Use the same interpolation
and region boundary code for Wave lanes. Keep existing mono patches mono.

Track reader activity explicitly in instrument voice retirement. Today
[the renderer](src/render.cpp) can retire a voice immediately on gate-off
when it has no envelope or recognized tail. A short MIDI note must let a
long drum hit finish, including silence inside the hit. A new note in a
reused voice starts from the region start even if the previous gate was high.
Panic clears every reader. A shared buffer never carries voice state.

### Wave lane in Arrange and Live

The stereo source node `sequencer.wave` lives outside instrument
groups. It feeds ordinary effects, sends and mixer channels. It uses the
[pattern bank](docs/sequencing.md) shared with notes and automation, with the
same slot, clip, quantization and non-overlap rules. A pattern describes one
region of one asset. Multiple patterns can use different regions of that asset.

This example shows an eight-beat loop with a shortened ID for illustration.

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

Keep three different edits distinct.

| Edit | Audible effect |
| --- | --- |
| Change source start/end | Select a new range of the original recording. Use integer source frames, start inclusive and end exclusive. |
| Change pattern length | Fit that region to a number of beats by changing playback speed and pitch together. |
| Trim a placement | Reveal less or more of the pattern. Left trim advances the beat offset. Extending repeats only when loop is on. |

Wave lanes use **Repitch**. Default length comes from source duration at the insertion tempo, with
explicit beat choices for loops. At 48 kHz the example plays at original
pitch at 120 BPM. At 90 BPM it still lasts eight beats and plays at 0.75×
speed. For fixed-pitch hits use a sampler triggered by the note sequencer.
Independent pitch-preserving stretch is a separate DSP project.

Compute phase from the transport beat, clip start and offset, wrapping by
pattern length only for loops. Seeking to beat 19 in the example starts at
source frame 72000. Gaps, stopped playback and the remainder of an exhausted
one-shot are silent. Apply short fades at cuts. Cache waveform peaks across
zoom levels and draw the same phase, trims and repeats that the renderer plays.

Keep linked edits, **Make unique**, split, copy and undo lightweight. Splitting
creates two placements with continuous phase. Live launches, scene stops,
return to arrangement and arrangement recording should include Wave lanes.
Keep MIDI recording specific to note lanes. Reuse `ClipPlayer` and the
transport clock so all three lane kinds switch on the same rendered frame.

## One sample identity across libraries

Separate discovery, preservation and playback. A musician can scan a large
sample collection without copying the entire collection or loading it into RAM.

| Layer | Native | Browser engine |
| --- | --- | --- |
| Search index | Per-user SQLite catalog shared by the server and CLI | Per-origin IndexedDB catalog for imports, tags and favorites |
| Audio backing | Immutable files outside SQLite, copied on first use | Local file or bundle for the session, plus a reusable IndexedDB cache keyed by ID |
| Renderer cache | Configurable pool of decoded audio | Small, bounded pool inside the AudioWorklet WASM heap |

Use the same library operations to find, resolve, preview, import and collect
samples. Each provider reports its capabilities. A library is global across
projects in its scope. Moving between providers only requires the bundle or
matching audio files. No account or automatic upload is involved.

**Identity.** Use `sha256:<hex>` over a versioned canonical audio stream.
Specify a fixed header with sample rate, channel count and frame count, then
interleaved little-endian float32 frames in channel order. Normalize signed
zero, reject non-finite values and hash before resampling, gain or trimming.
Pin the conversion with test vectors. A rename or tag edit preserves identity.
Editing the audio creates a new ID. Identical audio across packs can have
several names and locations. Keep paths and private tags local.

**Ingest.** Start with mono/stereo WAV (16/24-bit PCM and float32). Use
metadata-free float WAV for the managed copy and bundle payload so reimport
preserves the ID. Evaluate FLAC next. Use one source-rate WAV decoder and
hashing implementation on native and in a browser worker. Web Audio's
[`decodeAudioData`](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData)
resamples to the context rate, which would change IDs and frame offsets.
Both native hosts currently compile miniaudio with decoding disabled. Keep
decoder, database and archive dependencies out of the render library.
Stream reads into bounded buffers.

**Native storage.** Stage, verify and atomically publish a managed copy
before committing its first reference. Removing a collection
from search must leave saved songs and undo history intact. Never automatically
prune managed files based on the open project alone.

**Find existing sounds.** On native, scan only folders configured on the
host. In the browser start with files and bundles chosen by the user. Index
names, pack, duration, channels and rate first. Use file size and modification
time to skip unchanged candidates, then hash in the background and verify on
use. Rescan incrementally, detect duplicates and moves, report missing or
unsupported files and allow cancellation. Keep the existing collection read-only.
Preview from the source with a small independent budget. Generate disposable
multiresolution peak data lazily.

**Classification.** Start with editable tags and filename/folder tokens for
kick, snare, hat, bass, vocal, FX, BPM and key. Later, use duration and onset
spacing to suggest one-shot vs loop and tempo, and estimate root notes for
stable pitched sounds. Store source, confidence and analysis version for each
suggestion. Allow unknowns, preserve user overrides on rescan and copy any
accepted musical settings into the patch. Reanalysis must never retune a song.
Try a local model only after measuring the gaps on a hand-labelled selection.

## Browser storage and recovery

Make a downloaded bundle the reliable way to keep a sample-based song.
The browser library is a convenience for reuse and offline recovery. A
musician should be able to open, edit and export a small bundle even with
site storage disabled.

1. **Import.** Keep access to the selected file or bundle for the session.
   Store one verified audio Blob per ID in
   [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
   alongside its metadata. Reuse matches across projects on the same origin.
   Drop regenerated waveforms before audio if space runs low. Keep source
   audio outside the WASM heaps until a reader needs it.
2. **Autosave.** Keep [the existing recovery slot](web/src/editor/recovery.ts)
   in localStorage small and preserve its cross-tab conflict checks. Wait for
   the audio writes to complete before publishing a new recovery document.
   If a write fails, preserve the previous recoverable draft, show
   **Session only — download song with samples** and keep export available
   from the session files. Keep the unsaved-changes warning active. A failed
   cache write should never block playback of an otherwise valid project.
3. **Reopen.** Resolve the draft's IDs before loading it into the engine.
   If some files are missing, accept a bundle or a batch of WAVs to supply
   matching IDs. Keep the newer draft's edits when relinking from an older
   bundle. When all site data is gone, opening the last downloaded bundle
   restores the revision it contains.
4. **Manage space.** Show separate indicators for browser storage and
   decoded playback RAM. Use `navigator.storage.estimate()` as a hint and
   offer a persistence request when available. Handle quota errors and
   eviction explicitly under the browser's
   [storage rules](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria).
   Show affected drafts before removing cached sounds. Protect current
   session and undo references. Never require free space for a second
   persistent copy just to play an imported bundle.

## Saving and sharing

- **Save project** keeps regular JSON for synthesis-only projects and for
  native projects backed by the managed library. With samples in the browser,
  default to **Download song with samples**. Keep **JSON only** available
  with a clear dependency warning. JSON alone cannot back up the audio.
- **Download song with samples** takes one settled document revision and writes a
  ZIP containing `song.json`, a versioned `manifest.json` and
  `samples/<hash>.wav`. Include ID, format, channels, rate, frames and byte
  size in each manifest entry. The manifest is derived from the song.
- **Open bundle** verifies and imports missing files, reuses local matches
  and opens the song normally. Support this in both the editor and CLI so
  the recipient can also render straight to WAV.

Give the engine one way to enumerate references, reporting the ID, node and
optional pattern for each use. Use it for load, diagnostics, collection and
export checks. Keep two sets distinct.

| Set | What belongs in it |
| --- | --- |
| Saved dependencies | Every sampler and Wave pattern in the document, including disconnected nodes and unplaced patterns. Include each ID once in a bundle. |
| Ready for playback | Sources reachable by the render plan, including muted channels that can be unmuted and patterns that can launch without another edit. An unused bank entry needs only metadata until placed, queued for preview or made launchable. |

Exclude undo history, unrelated library entries, caches and source paths
from the bundle. Show the sample list and size before export.
Clearly flag that trimming is non-destructive and **the full source audio**
of each dependency will be shared. Offer a rendered mix when sharing editable
sources is undesirable. Flag other host dependencies such as VST3 separately.

Import into staging with entry, byte and decoded-frame limits. Accept only the
expected members, reject duplicates and unsafe paths, and verify audio hashes,
descriptors and document references before activation. On a missing asset,
show all affected nodes and patterns together, search by ID and allow the
user to locate the file. A different hash requires an explicit, undoable
replacement and region validation. Cancellation or failure leaves the current
project playing. Never silently substitute by filename.

## Playback targets and memory

“Local” refers to the engine that owns playback. Advertise library, playback
and bundle capabilities separately in `hello`. A WebSocket connection alone
doesn't establish where audio runs.

| Target | First release |
| --- | --- |
| Native Windows/Linux server with `--live` | Full workflow from the existing browser editor. Enable library management on loopback by default. Keep scan roots host-configured and raw files private on LAN sessions. |
| Native CLI | Resolve JSON against the same library. Render a bundle offline even with an empty library. |
| Standalone WASM | Sampler, Wave lanes, file import, audition, local cache and bundle open/save within the browser playback budget. Works offline with local files. |
| Server without `--live` | Each [browser follower](web/src/core/serverEngine.ts) renders within its own budget. Replicate descriptors and IDs. Each browser resolves audio from its cache or a locally supplied bundle. |
| Hosted snapshots, cloud save, tiny/source export and sample-backed presets | Keep explicit compatibility checks for both node types until each consumer supports the dependencies. Offer local bundle export for sharing songs. |

Today [asset.put](src/engine.cpp) accepts mono float arrays at the engine rate,
with a limit of 1,048,576 values per asset. Control messages have a 1 MiB
limit. [The compiler](src/compiler.cpp) copies PCM into the plan per emitted
sample operator, [the codec](src/plan_codec.cpp) serializes it, and
[preparation](src/render.cpp) charges it to the same 32 MiB budget as DSP
state. The browser [build](CMakeLists.txt) fixes memory at 128 MiB **per WASM
instance**. The [worker](hosts/wasm/control-worker.mjs) and
[worklet](hosts/wasm/worklet.mjs) instantiate it separately.

At 48 kHz, stereo float32 costs 384,000 bytes per second. A four-second loop
takes 1.46 MiB, sixteen different loops take 23.44 MiB and a three-minute stem
takes 65.92 MiB. Sixteen placements of the **same** loop should still need
only 1.46 MiB of decoded audio.

1. **Keep the host in charge of files.** Use bounded binary uploads/downloads
   for audio and bundles, and small control messages for IDs, search results,
   peak requests and job status. Keep `asset.put` for existing callers.
   Scan, decode, hash and package on workers. Return results to the serialized
   control thread with a revision check before changing the song.
2. **Prepare once per ID.** Add a descriptor and immutable audio handle per
   unique asset. Compile readers against compact indices. Pin decoded data for
   the active, pending and retiring plans. Keep only the cursor and playback
   state per voice or lane. Native plans with external audio should skip
   eager PCM serialization, as native plugin plans already skip portable
   export. Keep the existing binary path for ordinary patches.
3. **Bound the working set.** Preflight all pinned and proposed audio,
   including launchable Live patterns. Budget preview and decode
   scratch separately. Start with a configurable native cache and measure
   high-water usage before choosing a default. Report required and available
   bytes on failure. Never evict active data or let a launch wait for disk.
   The callback only reads prepared buffers and updates playback state.
   Release retired resources off the audio thread after acknowledgement.
4. **Keep WASM within its existing heaps.** Compile the new sample readers
   against descriptors in the control worker. Version the binary plan to
   carry ID, rate, channel count, frame count and indices. Transfer only
   missing audio in bounded binary chunks outside the plan. Use the existing
   [suspended install](hosts/wasm/host.mjs) for final preparation. Reserve
   and fill one buffer per ID in the worklet. Activate only after the
   worklet acknowledges the complete candidate. Reuse resident audio across
   edits. No storage reads, growth or decoding during rendering.

**Initial browser budget.** The [fixed-heap trials](docs/samples.md#how-much-sample-memory-fits-in-wasm)
support 16 MiB of decoded PCM. At 48 kHz that fits about 44 seconds of
distinct stereo audio or 87 seconds of mono, regardless of how often the song
repeats it. The combined stress test with four Wave lanes and four samplers
left 14.41 MiB above the renderer's allocator break at that budget.
Waveform previews live outside the WASM heap. PCM is allocated on demand.

Show required and available RAM before committing an import. If it won't
fit, identify the largest sounds and offer to open the bundle on native.
Trimming a region still retains the complete source. A future **Make sample
from selection** action could save a shorter file under a fresh ID. Preserve
the current song on failure. In a shared session the document can advance
while a follower is missing samples or capacity. Report that follower's
inactive revision and keep its last valid plan until resolved. A control-only
authority must validate references from descriptors without needing local PCM.

## Delivery order

Each milestone ends in a playable test. The first release covers all five.

| Step | Work | Exit test |
| --- | --- | --- |
| 1. One sound on both engines | WAV import, shared reader, ID resolution, native storage and bounded worklet transfer. Measure the browser budget first. | Import a 44.1 kHz stereo WAV on both targets. Verify identical IDs and compare output at 48 kHz. Two nodes share one buffer. An oversized replacement leaves playback intact. |
| 2. Play the sampler | File drop, audition, waveform editor, instrument starters, loop and gate behavior. | Retrigger a single node. Then play eight instrument voices with independent cursors and one stereo buffer. Check pitch bend, one-shot tails, release, stealing, panic and state retention after unrelated edits. |
| 3. Sequence audio | Extend [bank validation](src/sequence_model.inc), [launch and capture](src/sequence_engine.inc), [playback](src/sequence_render.inc) and [editor lane handling](web/src/editor/sequencing.ts). | Compare irregular callbacks, mid-clip seek, split/trim, tempo change, mixed scenes, stop/resume and recorded arrangement playback. Edits to placements never reload PCM. |
| 4. Save and recover | Browser cache, autosave coordination, bundle import/export, relinking and capability checks in core, the editor and `sqrctl-de`. | Run the two-asset test both ways. Test offline reload, two tabs, failed writes, cleared storage and export with caching disabled. A missing follower asset can be supplied later. Corrupt archives leave the open song intact. |
| 5. Browse a collection | Native folder scan, browser import catalog, duplicate handling, filters, manual tags and filename suggestions. | Scan during playback, cancel and resume. Move and edit native files, restart and rescan. Reuse an ID across two browser projects. Verify songs and tags survive. |

Throughout, run the existing callback allocation/free checks and legacy
sample, follower and synthesis tests. Add a stress song with repeated clips,
polyphony and graph replacement. Verify memory scales with unique audio,
and verify a sample-free WASM project pays no new PCM allocation.

After the release, use real projects to choose between long-file streaming,
multisample zones, richer classification and portable
[sample-backed presets](PRESETS.md#samples-and-replication).

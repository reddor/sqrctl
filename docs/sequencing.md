# Sequencing: patterns, live performance, and arrangement

Design proposal, 2026-09-15. Based on the current working tree, including the ongoing mixer/frontend changes. This document proposes behavior; it does not describe implemented features unless explicitly stated.

## Direction

Build one pattern system with two views: **Live** for trying combinations and **Arrange** for refining a song. **Record arrangement** turns a performance in Live into editable clips in Arrange. Keep the node graph as the routing and synthesis model.

Extend the existing `sequencer` and `automation` nodes with versioned pattern data. A sequencer remains a MIDI source; an automation node remains a signal source. A project-level sequencing service owns timing, launch decisions, and performance recording. The global editor aggregates these nodes, including nodes inside groups.

The first complete workflow should be: create A/B variations, launch them in time, record the performance, stop, then play and edit the resulting arrangement. Recording belongs in that first workflow, not in a distant second system.

## What already exists

| Area | Current implementation | Consequence |
| --- | --- | --- |
| Engine | C++20 core, native and WASM renderers; React/Zustand web editor | Implement timing in the shared engine, expose it through the existing protocol. |
| Clock | Renderer has a compensated beat accumulator; `master.bpm` supplies tempo; play/stop/seek are runtime operations | There is already a global musical clock per renderer. Add song configuration and presentation rather than another competing clock. |
| Notes | One note/step pattern per sequencer; polyphony, duration, velocity, channel; repeated/transposed `clips` | Placements already exist, but all placements in one node reuse the same note array. There is no named pattern bank. |
| Compilation | Placements/repeats are expanded into a sorted event array | Fine for the current bounded arrangements; reusable runtime pattern references will scale better and support launching. |
| Automation | One multichannel curve per node, linear/hold, looping, signal `out` | Preserve graph routing and share clip timing concepts with notes. Curve evaluation stays distinct from MIDI event delivery. |
| Editing | Pattern previews and modal piano-roll/curve editors, draft/apply, undo and stale-data checks | Reuse editing logic in a docked editor; add a pattern identity to the edit context. |
| Frontend | Global mixer and transport; graph is the main workspace; status polled every 100 ms | Add Arrange/Live workspaces. Status can animate a display, but cannot schedule music. |
| Legacy project | `sqrctl` has global lanes and pattern objects for several sequencer types | Useful interaction precedent; do not transplant its runtime architecture into the newer core. |

Source map:

- `src/model.cpp`: `compile_sequence` and `compile_automation` define today's musical data and limits.
- `include/sqrctl/render.hpp`: `Sequence`, `SequenceRuntime`, `Automation`, and `AutomationRuntime`.
- `src/render.cpp`: plan adoption, event scheduling, parameter rendering, compensated beat advancement.
- `src/engine.cpp`: transport/status and the distinction between document edits and local performance operations.
- `web/src/ui/PatternEditor.tsx`, `SequencerEditor.tsx`, `AutomationEditor.tsx`; `web/src/editor/patterns.ts`.
- `web/src/App.tsx`, `web/src/ui/Toolbar.tsx`, `web/src/editor/store.ts`.
- `tests/dsp_cases.hpp`, `tests/automation_cases.hpp`: existing timing, polyphony, replacement, automation, and tempo cases.

Two implementation details are especially important:

1. Plan adoption compares the complete sequence set. A changed sequence makes `same_routes` false and calls `all_notes_off()`. Pattern changes currently cannot be treated as harmless graph edits during a performance; even unrelated held voices can be affected.
2. Automation produces its first point when stopped or disabled. Its output remains wired, so stopping it does **not** restore the receiving port's stored manual value. Some prose in the repository reflects older automation semantics; the compiler, renderer, and tests establish the current behavior.

## Musical model

Use four terms consistently:

- **Pattern:** reusable content, such as Bass A or a filter sweep. Has an ID, name, length, revision, and notes or curves.
- **Clip:** an instance of a pattern, with placement/launch settings, offset, duration, looping and optional transposition.
- **Lane:** an independently controlled player, normally one sequencer or automation node. A lane can be grouped visually with an instrument without changing graph ownership.
- **Scene:** a named batch of lane actions, for example launch Drums B, launch Bass A, stop Pad, and leave Delay unchanged.

The same pattern can appear in Live and several times in Arrange. Editing linked uses changes them together; **Make unique** creates a variation. Show the number of linked uses before editing. Recorded takes pin the pattern revision that actually played so subsequent edits do not silently rewrite a performance.

Do not make mixer channels define sequencing lanes. A sequencer can feed multiple instruments or MIDI hardware, and several sequencers can feed one instrument. The graph already supports this flexibility.

### Storage boundaries

- **Node data:** versioned pattern bank, arrangement clips and Live slots belonging to that source. These affect playback.
- **Document musical data:** meter, arrangement loop/end policy, launch quantization and scene/launch-bundle definitions. Validate this data in the engine; it is not arbitrary frontend metadata.
- **Node/editor metadata:** lane order, color, collapse state, and visual grouping. No launch behavior hidden in metadata.
- **Renderer runtime:** queued launch, playing pattern/revision, local phase, arrangement/live ownership, recording state. Do not persist every playhead update.

Illustrative shape, not a committed wire schema:

```text
sequencer.data v2
  patterns[]    { id, name, revision, lengthBeats, notes[] }
  arrangement[] { id, patternId, patternRevision, startBeat,
                  durationBeats, offsetBeats, loop, transpose }
  slots[]       { id, patternId, launchMode }

automation.data v2
  patterns[]    { id, name, revision, lengthBeats, points[], interpolation }
  arrangement[] / slots[] as above, without note transposition
  idleValues[]

document.data.sequencing v1
  meter, loopRegion, launchQuantization
  scenes[]      { id, name, actions[] }
  bundles[]     { id, actions[] }
```

Keep all patterns of an automation node at one output width initially. Changing stereo/mono width is a graph edit, not a launch. Add explicit duplication, deletion, preset-reference remapping, and dangling-reference validation for scenes/bundles. Keep standalone instrument presets independent of project song structure; decide which local patterns travel with them.

## Frontend concept

Use a central workspace switch: **Patch / Arrange / Live**. Keep the transport and existing mixer available across views. Selection opens a docked piano roll or automation editor; **Reveal in patch** locates the source node.

### Arrange

- One shared ruler in bars/beats, with clips on lanes discovered across the document.
- Explicit grouping for an instrument and its control lanes; collapsed groups summarize their contents.
- Move, duplicate, trim, repeat, transpose, mute and make clips unique.
- First version allows one active clip per v2 lane. Layer using additional nodes/lanes. Existing overlapping legacy placements must remain playable until explicitly converted.
- A clear indication on each lane when Live has taken over, with **Return to arrangement**.
- Loop region and song end are project concepts; individual patterns retain their own lengths.

### Live

- Columns are lanes; rows are scenes. This gives familiar scene launches and controller mapping.
- Launch controls are separate from selection/edit controls. Opening a pattern must not accidentally play it.
- Show queued versus playing states and current phase. Scene launch resolves to one common engine beat.
- Empty slots mean **leave unchanged** by default; **stop** is an explicit slot action.
- A 3-beat pattern can run against a 4-beat pattern; scene launches align starts, not lengths.
- Record arrangement is an app-wide transport control, visible in both views.

Choosing a view does not change playback. Live can override a few lanes while the others continue following Arrange.

## Automation in the Live grid

**Yes, support independently launchable automation, but show it independently only when it is useful to perform it independently.**

| Intent | Recommended presentation | Example |
| --- | --- | --- |
| Part of a phrase | Child automation lane launched in a bundle with the note clip | Bass A plus its filter articulation |
| Independent musical gesture | Dedicated visible Live lane | Delay throw, eight-bar filter rise, stereo motion |
| Song structure | Arrangement lane, optionally exposed in Live | Intro fade or a one-time transition |
| Continuous synthesis behavior | Existing graph modulation | LFO vibrato or a per-voice envelope |

A child lane and a visible automation lane use the same underlying player. Promoting it changes visibility/launch membership, not the curve representation. Each lane has one active playback owner; a scene/bundle cannot submit conflicting actions to the same lane. Explicit independent launch detaches that lane's runtime ownership from the phrase bundle until it is returned or relaunched by the bundle.

Initial rule: a live automation clip replaces that lane's arranged curve. A looping clip continues until replaced/stopped; a one-shot returns to the arranged value at the current song position, or to the lane's explicit idle value when no arranged clip is active. Provide an explicit hold-last mode later, rather than an ambiguous default that leaves an effect unexpectedly engaged.

This arbitration happens within the automation source. It does not resolve two separate signal wires connected to the same parameter: current graph fan-in combines signals. Warn about multiple automation drivers in the editor and require explicit graph composition when blending is intended. For true “return to the receiving knob” behavior, introduce an explicit base/override routing mechanism; never assume zero output or an idle curve disconnects a cable.

For the first automation release, use absolute curve values with a defined idle value. Expose short handoff smoothing for discontinuous effect changes; leave explicit hold/step curves exact during playback. Relative modulation, touch/latch/write recording, and automatic parameter-routing conveniences can follow.

## Playback and ownership contract

1. **One authority per renderer.** A live native server schedules for its clients; a WASM follower schedules its own local performance. Shared document state does not synchronize independent audio clocks.
2. **Engine quantization.** Launch/stop commands request the next eligible beat/bar; the renderer resolves the boundary. Tempo changes before that boundary must not invalidate a wall-time estimate made by the browser.
3. **Stable lane identity.** Match players by node ID/incarnation and pattern revision, not array position. A change to Bass must not silence Pad or a live keyboard.
4. **Per-lane ownership:** Arrangement, Live clip, or Live stopped. Stop in Live keeps that lane silent until Return to arrangement. A separate return command resumes Arrange at the current song position.
5. **Clean note lifetime.** Default replacement releases only notes owned by the replaced lane/clip; their instrument release tails can finish. Note identity includes launch generation so an old note-off cannot kill a newly launched note of the same pitch. Keep external MIDI note ownership/channel limits in scope too.
6. **Boundary ordering.** Release old notes, apply the selected clip state, then issue new notes. A scene/bundle is admitted atomically; if it cannot execute as a batch, report failure.
7. **Stateful commands.** Return command ID, accepted target beat and later actual application beat/frame, with epoch and active content revision. Last admitted command wins for the same lane/boundary; cancel/retry are idempotent.
8. **Seek/stop policy.** Initially stop/seek cancels queued launches and clears live overrides; play resumes Arrange. Stop preserves the cursor, return-to-start seeks explicitly. Note chasing on seek (recreating sustained notes whose onset was earlier) should be explicit; defer it with the current no-chase behavior documented.
9. **Loop policy.** Use one sample clock with two musical positions: monotonic performance beat for live phase/launch order, and song beat for arrangement loop/seek. Do not rewind independent live patterns when the arrangement loops. Implement recording initially on an unlooped song timeline; add loop takes only after their overwrite policy is designed.

Retain compensated timing and bounded, allocation-free audio processing. Prepare immutable pattern/event data on the control thread. Start/stop/switch actions must not recompile the entire audio graph. Pattern edits may prepare new data, but swap affected player data at an explicit boundary and retain unaffected voices.

## Recording a Live performance

Recording captures **what the engine executed**, not what the UI requested.

Example: a Bass B click arrives during bar 4. The renderer launches it at bar 5. Recording closes Bass A at bar 5 and starts a Bass B clip there. Six repetitions become one extended looping clip, and a stop becomes a clip end. The resulting song remains editable.

Implementation:

1. Arm recording with a renderer command. On activation, snapshot currently audible Live players and their phase, not just subsequent launches. If recording starts halfway through a pattern, save its offset.
2. Emit compact applied events into a bounded renderer-to-control queue: start/switch/stop/return, recording boundaries, content revision, exact musical position and frame. Group scene events with one batch ID.
3. The control service builds a take incrementally. Retain the source pattern revisions while they are used by the take. Persist checkpoints outside the audio callback so browser closure is not the recorder's lifetime.
4. Convert events to clip intervals, offsets, repetitions, transpositions and automation clips. Preserve retriggers as boundaries even when they reuse the same pattern. Record enabled automation launches together with notes.
5. Finish recording without stopping playback if requested. Expose one logical undo action for the take. In the MVP use an empty arrangement; subsequent takes should be stored separately with an explicit replace/merge choice.
6. Detect event-queue overflow, renderer restart and lost epochs. Mark an incomplete take visibly and retain captured data; never silently present it as a faithful recording.

Existing arrangement playback is not duplicated into the take. Record the live overrides and their returns; materialization against an existing arrangement must preserve the underlying material, including intentional silent intervals. Returning halfway through an arranged clip needs the correct source offset.

The first recording mode covers pattern launches/stops and automation clips. Recording arbitrary knob movements, incoming MIDI notes, live graph changes, or audio is separate work. Fix tempo during the initial take and reject unsupported tempo edits while recording, or record a complete tempo history before claiming exact replay. A connected tempo modulator cannot silently escape that restriction. Live edits to notes/curves also need an applied revision event or must be deferred while recording.

## Implementation path

### 1. Pattern foundations and isolated player updates

Add stable pattern/clip IDs, versioned readers, validation and capability reporting. Convert old note arrays to one named pattern in the editor's working model. Preserve legacy loop defaults, repeats, transposition, song length and overlaps; do not reinterpret old patches on load. Fix renderer adoption so unrelated sequencers/voices survive content changes. Introduce precompiled per-pattern data and bounded per-lane runtime state; update the binary plan codec and native/WASM boundary together.

**Proof:** changing Bass content leaves a held Pad and keyboard voice sounding; old fixtures retain event timing; save/load preserves new identities.

### 2. First end-to-end product slice: perform, record, replay

Two MIDI lanes, A/B patterns per lane, fixed 4/4 meter, configurable project BPM fixed during recording, one-bar launch quantization, atomic scene launch, per-lane stop/return, and an empty unlooped arrangement. Provide a minimal Live grid, Record arrangement, a readable/editable global timeline, and reuse the piano roll. Implement the renderer event log and take materializer here.

**Proof:** perform A/B switches and stops, finish the take, return to Arrange and replay the same MIDI event sequence at the same musical positions. Browser refresh must recover the committed take. This is the milestone to build first after the foundations.

### 3. Automation and arrangement editing

Give automation nodes pattern banks and the same launch/record envelope. Add explicit idle values and handoff rules, child-lane bundles, an independent effects lane, docked curve editing, trim/loop/duplicate/make-unique, arrangement bounds, and undoable take edits. Preserve signal routing and multichannel behavior.

**Proof:** a filter sweep can accompany Bass A or run independently; recording/replay preserves the curve, phase, stop and return behavior without changing graph wiring.

### 4. Performance depth

Different meters and quantization, global arrangement loops with live phase preserved, scene editing, MIDI controller mapping, follow actions, punch/loop takes, and live content revisions. Add knob/MIDI recording once the ownership and capture semantics are stable. Audio clips/time stretching are a separate larger project.

### Code work areas

| Change | Starting points |
| --- | --- |
| Data and migration | `src/model.cpp`, `include/sqrctl/engine.hpp`, `web/src/editor/types.ts`, `web/src/editor/patterns.ts` |
| Prepared players and scheduling | `include/sqrctl/render.hpp`, `src/compiler.cpp`, `src/render.cpp`, `src/plan_codec.cpp` |
| Launch/capture API and status | `src/engine.cpp`, `src/c_api.cpp`, `hosts/wasm/host.mjs`, `hosts/wasm/worklet.mjs`, server/follower routing |
| Global workspaces and editor | `web/src/App.tsx`, `web/src/ui/Toolbar.tsx`, `web/src/editor/store.ts`, current pattern editors |
| Take editing and reference integrity | editor history/actions, model operations, `src/preset.cpp`, preset/editor duplication |

Prefer granular pattern/clip/scene operations as the model grows; whole-node `node.data` edits collide when two clients edit different patterns. Preserve `expectedRevision`/draft checks and make conflicts recoverable. Musical document-data changes need a prepared-plan path; layout-only edits must remain cheap.

## Acceptance checks

- Native/WASM parity and exact event timing under irregular callback sizes, tempo changes, and long runs.
- Launch at/just before/just after a quantization boundary; scene atomicity, duplicate requests, stale epochs, queue pressure.
- Equal-pitch overlapping ownership, natural release tails, hardware MIDI output, pattern deletion/revision swap, and unaffected held voices.
- Record while already playing, mid-pattern record start, retrigger, early stop, return to arrangement, cancel queued launch, reconnect, incomplete take, save/load, and replay equivalence.
- Automation idle/loop/one-shot, multichannel width, discontinuous handoff, group wiring, and multiple-driver diagnostics.
- Migration of numeric steps/rests, explicit empty patterns, per-node song loops, transposed/repeated/overlapping placements, and older host capability failures.
- No audio-thread allocation/free or browser-driven timing. Show authoritative queued/applied state in both frontend transports.

Existing source and tests were inspected for this proposal; no new engine functionality or audio validation is claimed.

## External interaction references

[Ableton's Session View manual](https://www.ableton.com/en/manual/session-view/) documents per-track clip ownership, scene launches, and recording Session actions into an Arrangement. These are useful precedents for the perform-to-song workflow. [Bitwig's Clip Launcher manual](https://www.bitwig.com/userguide/latest/the_clip_launcher/) provides another example of launcher/arranger integration. SQRCTL should keep its own node-based routing and signal automation semantics rather than inherit either product's track/device assumptions.

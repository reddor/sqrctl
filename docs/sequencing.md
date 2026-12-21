# Sequencing: Live, Arrange, and MIDI recording

Implemented September 2026 in the shared C++ engine and React editor. The pattern bank is the common musical model for the two views; the patch graph remains responsible for routing and synthesis.

## Quick start

For audio tracks, drop a WAV onto **Arrange** or into a **Live** slot.
[Wave lanes](samples.md#wave-lanes) support waveform editing, source trims,
clip offsets, looping, splits and arrangement recording.

1. Open **Live**, then **Add instrument**. Each starter creates a numbered group in Root with a keyboard, sequencer, synth and mixer channel. Rename the group in Patch to change the lane and mixer labels together. An explicit name on either node overrides its inherited label.
2. New MIDI sequencers start without patterns or clips. Double-click an empty slot to create your first pattern, or click **●** to record one. Click the pattern's play button to launch it. Launch timing defaults to one bar and offers Now, one beat, one bar, or two bars. The shared ruler currently uses 4/4.
3. Double-click the pattern name to edit in the full-workspace piano roll. **Preview pattern** starts playback at the next bar boundary; **Stop preview** uses the same boundary. Edits sync live, including to linked clips, while keeping the current playback position.
4. Drag slots to move them. Within a lane, occupied slots swap. Ctrl/Cmd-drag creates an independent duplicate, including when copying to another lane. Editing or deleting the duplicate leaves the original intact. Moving a pattern to another compatible lane reuses matching contents there, or imports an independent pattern when needed. Moving back and forth avoids duplicates and keeps edited variants separate.
5. Click the red **Record arrangement** button beside Play/Stop to arm capture. It leaves stopped transport stopped; press Play or launch a scene to begin. Perform pattern or scene launches, then **Finish recording**. The take becomes editable clips in **Arrange**. The entire take is one undo/redo action.
6. In Arrange, drag patterns from the library onto a lane. Move or Ctrl/Cmd-copy clips; dragging preserves the point you grabbed and previews the snapped placement. Drag either edge to trim (the left edge preserves the pattern’s phase). Select a clip to change its beat, length, offset, transposition or loop setting, or make it unique. Double-click a note clip to open its pattern; double-click an automation clip to expand its curve editor beneath the lane.

Select a pattern name and choose **Move slot** or **Copy slot**, then pick a highlighted empty slot. Copies are independent. Select **＋** in an empty slot to create a pattern or reuse an existing one from that lane. Reusing links the slot to the original pattern. The grid fills the available width and height, with at least two empty rows beyond the last occupied scene (up to the 128-scene limit). Drop a pattern into an empty row to build a scene; Ctrl/Cmd-drag copies it. Selecting/editing a pattern is separate from launching it. Scenes launch populated slots and stop empty lanes together at the selected launch boundary. Launching an entirely empty scene stops all lanes. Choosing another view does not change playback. Each scene shows the numbers of channels that will play and stop. Use the channel picker to jump across a wide session. Lane headers distinguish playback modes and show the beats remaining before a queued launch, stop or return. Headers, scene labels and lane controls stay visible while scrolling.

**Stop all channels** submits one quantized stop for every note, Wave and automation lane. The transport keeps running, note and Wave lanes stay silent and automation holds its idle value until another launch or **Return all to arrangement**. Transport Stop pauses playback and preserves Live selections, stopped lanes and queued launches for resuming.

With a single pattern selected, choose **Delete pattern…** or press Delete/Backspace. Review how many slots and arrangement clips will be removed before choosing **Delete everywhere**. Escape cancels. The last pattern can also be deleted, leaving an empty bank. Automation retains its idle values and output width. **Clear slot** removes only that placement. All these edits support undo/redo.

Channels stay 120 pixels wide when the viewport changes. A faint grid extends across the unused horizontal space, with **Add channel** next to the last lane to create another instrument and sequencer. Scroll horizontally to reach additional channels.

### Speech patterns

Choose **Add speech** in Live or Arrange. On narrow screens, open **More** first if there are already lanes. The new group contains a speech sequencer, the eight-voice **Formant voice** instrument, a limiter for the combined voices and a mixer channel. Press **Preview pattern** to hear the starter phrase. [The speech example](../examples/speech.json) arranges two spoken phrases at 192 BPM.

Use **Open file…** and press **Play** to hear either arrangement of Harry Dacre’s *Daisy Bell*. Both use the same 51 syllables in 3/4 at 120 BPM.

- [Daisy Bell](../examples/daisy-bell.json) is a 32-bar vocal study. The syllable at beat 38 spans two pitches. At beat 72 a harmony voice starts holding notes across several syllables. Three voices share the last word.
- [Daisy Bell · Last Dance](../examples/daisy-bell-jazz.json) is a jazz waltz in E-flat. The electric piano plays a four-bar intro. The soloist enters at beat 12 over walking bass, brushes, kick and swung hi-hat. In Live, launch the second scene to start with the singer. In Arrange, open the first lane to edit lyrics and melody together. The other five lanes each have separate intro, chorus and ending patterns.

On **Warm singer**, turn **Air** up for breathier vowels or move **Pitch scoop** toward zero for a straighter attack. The singer uses the same six connections as **Formant voice**. On **Amber suitcase**, lower **Preamp drive** for cleaner chords or raise **Bark** for more bite on accented notes.

1. Draw or paste notes in the piano roll. Stack notes to make chords. Every sounding note follows the same lyric lane. For independent lyrics, use separate speech lanes and instruments.
2. Type a phrase such as `Daisy, Daisy` and press Enter. The editor splits familiar English words and ignores punctuation. Use hyphens for your own syllable boundaries. In an empty pattern the first phrase creates starting notes. After that, rewording only changes the lyrics. Equal syllable counts preserve timing. A new count lines up with note starts if the counts match, otherwise the syllables are evenly spaced.
3. Use **Align to notes** for one syllable per distinct note start. A chord counts once. **Space evenly** distributes lyrics over the entire pattern. Drag the right edge of a lyric to retime it and its adjoining syllable. **Split** divides the lyric, and **Remove** leaves a vocal rest. Both preserve the notes.
4. Choose **Speak** for pitch inflection or **Sing** for sustained pitches. Vibrato fades in on held syllables. **Stress** controls emphasis, and **Articulation** adjusts consonant time and intensity. **Follow** keeps the playing lyrics in view.
5. Select a syllable to edit its timing and pronunciation. Enter space-separated sounds in **Phonemes** or use the **Phoneme palette**. Try `D EY` and `Z IY`. **Auto** clears the override and uses English spelling rules. Changing the syllable text also clears its override.
6. Use **Done** to return. Launch the pattern in Live, or drag it from the Arrange library onto its lane. Clip transposition moves every pitch while keeping the vowel sounds. Double-click an empty Live slot for another phrase.

### Selecting multiple Live slots

Ctrl/Cmd-click pattern names to toggle individual slots. Drag from an empty slot, Shift-click or use Shift+arrow keys to select a rectangle of populated slots across channels and scenes. Ctrl/Cmd+Shift-click adds a range. Ctrl/Cmd+A selects all populated slots. On touchscreens, turn on **Multi-select** and tap the names. The ▶ buttons still launch individual slots. Press Escape or choose **Deselect** to clear the selection.

- **Launch selected**, **Stop selected** and **Return selected** use the current launch boundary and leave other channels alone. A channel can launch one distinct pattern at a time. Linked repeats of one pattern launch together as a single action.
- Drag any selected slot to move the group. Hold Ctrl/Cmd to copy. You can also choose **Move slots** or **Copy slots** and pick an empty destination for the highlighted slot. The group keeps its spacing. Moves can overlap the original selection. If a slot would overwrite another pattern, leave the grid or land on an incompatible channel, the entire edit is cancelled. Linked repeats in a copy share a new pattern independent of the original.
- **Clear slots** or Delete/Backspace in a group or in **Multi-select** mode clears only the selected placements. All patterns and arrangement clips remain available. Undo reverses the whole edit in one step.

### Editing and navigation

Mixer and Patch / Arrange / Live are on the left of the toolbar. Record and Finish recording are part of the transport.

Opening a pattern hides the workspace and collapses the mixer, giving the piano roll or automation curve the available space. The editor has an independent mixer toggle; returning restores the workspace’s mixer setting, selection and scroll position. The piano roll has one compact toolbar: open the pattern name for length/repeat settings, **Notes** for precise selection fields, **Quantize** for timing options, and **?** for navigation and shortcuts. Menus close on Escape or when focus moves back to the grid.

Pattern edits sync automatically through revision-checked `node.data` transactions. Updates are coalesced with one request in flight; editing stays responsive while acknowledgements arrive. **Undo edit / Redo edit** and Ctrl/Cmd Z / Shift Z preserve whole gestures, including velocity and loop-end drags. **Back** and workspace navigation flush pending edits before returning. The toolbar's **Live** indicator confirms synchronization. Conflicts or failed updates keep local edits visible with reload/retry controls.

The piano roll overview shows the whole pattern. Drag the highlighted window to pan in time, use the arrows to move by an octave, or use the plus and minus buttons to zoom. Choosing an offscreen note under **Notes** brings it into view.

While the edited pattern plays in Arrange or Live, a green playhead tracks the current beat in the piano roll, its overview and the automation editor. It follows clip offsets and repeats. The blue paste cursor stays where you placed it.

In the piano roll, wheel scrolling moves the pitch range. Shift-wheel or horizontal scrolling pans time. Scrolling over the ruler or velocity lane also pans time. Ctrl/Cmd-wheel zooms around the pointer. **Fit view** (F) includes the pattern and overflow notes without changing their timing. + / − zoom, Home returns to beat zero, Page Up / Down moves an octave, and Shift Page Up / Down pans time. Click or drag the ruler to place the edit/paste cursor without changing transport playback; Escape cancels the drag.

The piano roll includes a velocity lane aligned with the note grid. Drag a velocity bar to edit it; selected notes move together while keeping their relative dynamics. Chord notes have separate handles. Alt ↑ / ↓ changes selected velocities (Shift multiplies by ten). **Quantize selection / all** or **Q** snaps note starts to the chosen grid; **+ lengths** or **Shift Q** also quantizes durations. Quantize includes triplets and uses its own grid independently of drawing snap.

Drag the **END** handle in the ruler to change the active pattern range. **½ length**, **2× length**, **Fit notes**, and **Repeat 2×** provide quick length adjustments; Repeat copies active notes into the added cycle. Notes may be drawn, moved, resized or pasted beyond the current range, up to 65,536 beats. Shortening keeps those notes saved and dims the inactive region. Playback skips notes starting at or beyond the end and clips crossing durations at the boundary, in both Live and Arrange. Extending the range makes retained notes playable again.

In **Arrange**, search by pattern or lane name and press Enter to select the first match. Use **＋** next to a lane to create a pattern. **Place in next gap** finds the first snapped interval at or after the playhead that fits the full pattern and selects the new clip. **Place at playhead** uses the first bar boundary at or after the playhead. **Edit pattern** opens the selected clip’s source pattern. On small screens **Patterns** opens the library and **More** reveals additional tools.

In Arrange, Shift/Ctrl/Cmd-click toggles clips in the selection, dragging empty track space box-selects across lanes, and Ctrl/Cmd A selects all clips. Drag a selected clip to move the group; Ctrl/Cmd-drag copies it. Left/Right nudges the selection by the snap interval (Shift multiplies by four), Ctrl/Cmd D duplicates it after its complete span, and Delete removes it. Each group action is one undo step; a collision or incompatible lane rejects the whole action. Enter opens the focused note pattern or expands automation. Dragging an edge still trims one clip. Snap can be disabled. Note/curve thumbnails show clip offsets and repetitions.

Scroll through lanes anywhere on the timeline, including over clips and the ruler. Ctrl/Cmd-scroll over the grid or ruler to zoom around the pointer. Shift-scroll or horizontal scrolling pans time. Swipe to pan on touchscreens. **Locate** brings the playhead into view. **Fit track** keeps the entire arrangement visible when resizing the window until you change the zoom. Zoom limits scale with track length and viewport size, allowing further zoom out beyond the full-track view. Ruler labels thin out to stay readable.

Double-click an automation clip to expand the curve directly beneath it. The curve has the same start, width and grid as the clip. Zoom and scroll work across the timeline and curve together. Hover to see the song beat, source beat and value. Adding or dragging points snaps to the song grid, including in an offset or repeated clip. The **Point beat** field always shows the position in the source pattern.

Double-click the curve to add a point, drag to move it, or use the arrow keys to fine-tune it. Release to save the drag as one undoable edit or press Escape to cancel. Inline numeric point edits save on Enter or when you leave the field. Linked clips and repeats update together. Use **Make unique** first for an independent variation. Changing output width resizes every pattern and the idle values in that automation bank. Double-click the clip again or use **Collapse** to fold the editor away. **Edit pattern** and double-clicking a Live automation slot open the full source curve.

### Record live notes

Use the **MIDI keyboard** button in the top bar to connect your keyboard. With one available input it toggles the connection. With multiple inputs it opens a chooser.

In **Arrange** or **Live**, click a MIDI lane name to play that lane without leaving the workspace. A **♫** marks the current destination. Double-click the name to reveal its node in **Patch**.

You can also select a MIDI input or sequencer in Patch, open a sequencer pattern, or focus an onscreen piano to choose the destination. You can play while transport is stopped. The destination stays assigned when selecting other node types, clearing selection, entering groups, switching workspaces or editing automation, so you can adjust your instrument while playing. Its name appears beside the keyboard button, and its onscreen piano is marked **Master MIDI target**.

This control route is local to the browser session and does not add nodes, change wiring or affect undo history. Switching to another MIDI destination, disconnecting the keyboard or closing the session releases its notes and controllers. Deleting or replacing the destination clears the assignment; undoing a deletion does not automatically reassign it.

In the **pattern editor**, global **Record pattern** applies any pending draft and arms the current pattern. In Patch, selecting a sequencer targets its first pattern. Press Play to queue the pattern and capture at the next bar boundary; if already playing, Record queues the take directly. The pattern restarts from its beginning together with capture. Finish with Record again or Stop. Recorded notes are added to that pattern at their position within its loop, preserving existing notes and linked clips. Notes crossing the loop end are clipped there. The take is one undoable edit.

In **Live**, click **●** in an empty slot to record a new pattern. Transport starts immediately. The previous pattern plays until the next four-beat bar, when recording takes over. At beat zero, recording starts immediately. While the slot shows **Next bar…**, click it again to cancel.

Click the recording slot or **Finish recording** to save and loop the take. The renderer schedules replay for the next bar as soon as it receives Finish, even if the save is still underway or manual launches are set to **Now**. The saved pattern takes over without retriggering notes. Transport **Stop** saves and pauses playback. Global Record in Live still captures pattern launches into Arrange.

In **Arrange**, click **●** beside a MIDI lane to record at the next bar. You can also select the lane, arm **Record pattern** in the transport and press **Play**. That lane follows the timeline when capture starts. Click **■** on the lane or **Finish recording** to save a new pattern and select its clip. The clip starts on the recording bar. If it would overlap another clip, it moves to the first free bar with enough room. Live slots stay unchanged. Undo removes the clip and pattern together. To overdub an existing pattern, open it in the pattern editor first.

**Early notes.** Play up to 125 ms early (capped at a quarter of a beat) and the note lands on beat zero of the pattern. This includes short taps released before the bar. Held notes keep their actual release time. For a new pattern, the renderer also checks recent input to the same lane when recording starts immediately. Earlier practice notes stay out of the take. Monitoring plays each hit once.

New patterns round up to whole bars. Empty takes create nothing. Notes after the downbeat retain their timing, pitch, velocity, channel, overlaps and sustain-pedal duration. Notes still held when recording ends close there. Pitch bend and other controller messages pass through for auditioning. Record destinations stay fixed while armed or recording, even when another lane is selected.

For explicit patch routing, node-level browser/native device assignments and the on-screen keyboard remain available. Connect those sources to a sequencer's `in` port to monitor and record them. A browser input can be either the master keyboard or assigned to a MIDI node in that page. Hardware MIDI outputs continue to use `midi.output` node assignments.

Only the selected sequencer's incoming MIDI is captured. Its own playback is not recorded again. New pattern capture and arrangement recording are separate modes, with one active take per renderer.

## Musical data

Sequencer and automation descriptors report version 2. Banks are stored in node data, so ordinary project save/load, presets, document replication and undo include their contents. No project migration or legacy compatibility contract is introduced.

```json
{
  "patterns": [{
    "id": "bass-a",
    "name": "Bass A",
    "length": 4,
    "loop": true,
    "notes": [{"beat": 0, "duration": 0.75, "note": 48, "velocity": 100, "channel": 0}]
  }],
  "slots": ["bass-a", null, "bass-a"],
  "clips": [{
    "id": "intro",
    "pattern": "bass-a",
    "beat": 0,
    "length": 16,
    "offset": 0,
    "loop": true,
    "transpose": 0
  }]
}
```

- Pattern and clip IDs are local to the bank. Slots and placements must reference existing patterns.
- All timing is in beats. Notes outside the pattern length are retained but inactive; automation points must fit their pattern length. Clips in one lane cannot overlap; use another sequencer for layering.
- `offset` is a position within the pattern. A looping clip repeats from that phase. A non-looping note clip stops producing notes when its pattern ends. Notes are cut at clip boundaries.
- Editing linked content changes all its uses. **Make unique** clones the pattern for one clip. **Delete pattern** removes its slots and placements in the same undoable edit.
- Node ordering follows node names, then IDs. Lane names come from the patch.
- There is no automatic playback of a bank's first pattern: playback follows arranged clips or an explicit Live launch.

### Speech bank format

A `sequencer.speech` belongs outside an instrument and uses the same `patterns`, `slots` and `clips` as a MIDI bank. For example, the following node data plays one word at the start of the arrangement.

```json
{
  "patterns": [{
    "id": "call", "name": "Go", "length": 1, "loop": true,
    "mode": "sing", "vibrato": 0.35,
    "notes": [
      { "beat": 0, "duration": 1, "note": 48, "velocity": 106 },
      { "beat": 0, "duration": 1, "note": 55, "velocity": 72 }
    ],
    "syllables": [
      { "beat": 0, "duration": 0.9, "text": "Go", "phonemes": "G OW",
        "stress": 0.65, "articulation": 0.5 }
    ]
  }],
  "slots": ["call"],
  "clips": [{ "id": "intro", "pattern": "call", "beat": 0, "length": 1 }]
}
```

`notes` holds up to 1,024 piano roll note objects, including overlapping notes. Velocity and channel default to 100 and 0. An empty array plays no notes. For older patterns that omit the array, the engine derives a note from each syllable's timing, optional pitch (default 48) and velocity (default 106). The editor separates those notes on the first edit.

`syllables` supplies the shared lyrics in beat order. Each entry requires text, beat and positive duration. Keep syllables within the pattern and avoid overlap. Stress and articulation range from 0 to 1 and default to 0.65 and 0.5. Optional `join: true` displays a hyphen before a syllable within a word. Text and optional phonemes each allow 128 UTF-8 bytes. Spellings outside the English alphabet need explicit sounds. Each syllable can use 1–24 sounds.

- Vowels include `AA AE AH AO EH ER IH IY UH UW OW AY AW EY OY`.
- Consonants include `R L W Y M N NG H F V S Z SH ZH TH DH P B T D K G CH JH`.

Wire the six outputs to the matching instrument inputs. `midi` carries the polyphonic piano roll. `formants` carries three frequencies in Hz (F1, F2, F3). `voicing`, `breath` and `hiss` are shared gain envelopes. The factory instrument shapes saw and noise sources with three parallel band-pass filters and adds a quiet voiced fundamental.

The default `mode` is `"speak"`, with a stress envelope on `accent`. In `"sing"` mode this signal is centered on unison for the factory voice, which applies the pitch ratio `0.968 + 0.14 × accent`. Optional `vibrato` (0–1, default 0) adds up to about 36 cents at 2.5 cycles per beat after a 0.4-beat delay. At 120 BPM this is 5 Hz. Longer held notes extend the vowel and delay the final glide.

The compiler builds a note bank from the piano roll and five sparse automation banks from the lyrics. These share one launch and one recording state. A pattern allows up to 1,024 syllables, subject to the 4,096-point limit per generated control bank and the global automation budget. Vibrato uses about 15 points per beat of sustained singing. Reuse a pattern across clips to save space. The tiny exporter uses ordinary arranged MIDI and curve data. It includes no text parser, pronunciation table or speech samples in the player.

### Automation in Live

Automation uses the same bank/slot/clip structure. Each pattern has `points: [{beat, values}]` and `interpolation: "linear" | "hold"` instead of `notes`. Points start at zero. Every pattern in a lane has the same channel width. Bank `idle: [values...]` defines the output outside clips and after explicitly stopping the lane. While transport is stopped, automation evaluates the arrangement at the current playhead, including clip offsets, loops and interpolation. Seeking updates that value without playing; rendering more audio while stopped holds it unchanged. The idle value is a signal from the automation node; it does not restore a destination's manual setting.

Automation lanes appear in Live and can launch independently as gestures or alongside notes through a scene. A looping Live curve continues until replaced. A one-shot returns to the current arrangement curve on completion, or idle if there is no active arranged clip. An explicit lane Stop stays at idle until launch/return. Automation placements cannot transpose.

Phrase-specific launch bundles and collapsible child lanes are a follow-up. For now, placing related note and automation patterns in the same scene provides synchronized performance without special graph coupling.

## Playback and recording

The top-bar MIDI keyboard plays the selected sequencer or MIDI input. Focusing an onscreen piano targets its MIDI input without changing the graph selection. An input target takes precedence during recording and follows its existing wires, including MIDI transforms and sequencer capture connections. Otherwise the recording sequencer remains the target while a take is armed or running. Switching targets releases held master-keyboard notes without releasing onscreen-piano or bound-device notes.

The audio renderer owns quantization, playback and capture timing. UI polling only displays status. A launch batch stages each lane, then commits the batch to one common beat; staged lanes cannot start before the commit arrives, including across separate WASM messages. Launches queue to the selected boundary, including from a stopped mid-bar playhead. At an exact boundary they start immediately. Replacing a queued launch on a lane keeps only the newest request. Recording defaults to the next four-beat bar and applies its lane start/stop at the same sample as capture, including MIDI timestamped exactly at that boundary. Cancelling before the boundary produces an empty take and leaves the previous lane playback intact.

A lane either follows Arrange, plays a Live pattern, or is stopped in Live. Returning releases only that sequencer's held notes and resumes Arrange at the current song position. MIDI release tails remain instrument behavior. Transport Stop preserves Live overrides and queued launches; Seek clears them. Edits to patterns, nodes and routing preserve Live state on surviving lanes. Deleting an active or queued pattern stops that lane rather than falling back to Arrange. Stop and routing changes release held notes; resuming, seeking and clip offsets do not chase note-ons that precede the current position. Starting arrangement recording mid-pattern retains phase and captures subsequent note onsets; already sounding notes are not reconstructed.

Arrangement recording logs renderer-applied launches, stops and returns. It captures existing Live overrides when recording begins. At finish, it splits/trims existing clips only in performed intervals, creates clips for played spans, and preserves silence for stopped spans. Played pattern contents are copied into the bank to keep subsequent edits to the original Live patterns from rewriting the take. Unperformed lanes and intervals retain their arrangement.

The first implementation records at fixed tempo: patch/parameter edits are locked during a take, and recording rejects a wire driving master BPM. Launches and transport controls remain usable. Peer musical edits, panic, or capture overflow mark the take incomplete. An incomplete take is retained as raw data and is not automatically inserted over the arrangement. The engine retains the latest take until another starts; it is not a durable recording journal, so finish/save before closing the engine or browser. Stop/Seek ends capture; **Insert take** can finish insertion after a transport seek or an interrupted UI operation.

## Protocol

These are local performance operations, including on followers. The resulting transaction is a normal shared document edit.

| Method | Parameters/result |
| --- | --- |
| `sequencer.launch` | `{actions: [{nodeId, action: "launch", patternId, loop}], quantization}`. Action also accepts `"stop"` and `"return"`. Quantization is 0–64 beats, default 4. Loop defaults to the Wave pattern's setting or true. Up to 256 different lanes per batch. |
| `sequencer.record` | `{action: "start" or "stop", nodeId?, patternId?, stopLane?, returnLane?, quantization?, replay?}`. Start quantization is 0–64 beats, default 4. Omit nodeId for arrangement capture or provide a sequencer ID for MIDI. At the boundary, patternId starts an overdub, stopLane silences the lane for a new Live take, and returnLane resumes the timeline for Arrange. Stop finishes or cancels immediately. With replay enabled, a nonempty stopLane take queues on the next bar. The renderer can play the first pass before the editor commits the pattern under the take ID. |
| `midi.control` | `{nodeId, incarnation, events: [{data}]}` sends 1–128 packed MIDI channel messages through a sequencer or MIDI input node. No device registration or graph edit is required. `{nodeId, incarnation, release: true}` releases this session's controls. Notes, sustain and bend are isolated from other sessions, onscreen piano notes, device bindings and sequencer playback. |
| `sequencer.take` | Returns latest take: id, state, mode, start/end beats, spans/notes and incomplete flag. When ready, includes transaction `operations`. Apply those once to insert the take. |
| `status.sequencing` | `lanes` indexed by node ID, with mode, patternId, start, loop and optional queued state; concise `take` state. Modes: 0 Arrange, 1 Live, 2 stopped in Live. |

WASM transports fixed-size performance records from AudioWorklet to the control worker using a bounded queue with acknowledgement and explicit overflow reporting. The C ABI adds `sqr_render_performance`, `sqr_render_performance_overflow`, and `sqr_receive_performance`. Prepared-plan binary ABI is 9; hosts and WASM must be rebuilt together.

## Bounds and validation

Each bank permits 64 patterns, 128 Live slots and 256 non-overlapping arrangement clips. Note patterns allow 1024 notes, with 16,384 bank note events and 16,384 expanded arrangement events per lane. Whole-plan note-bank and arrangement capacities are separately bounded at 65,536 events each. Curve banks allow 4096 source points per lane and share the renderer's bounded curve memory. A take holds at most 2048 performed spans or 1024 recorded notes. Invalid edits reject atomically. The UI uses the existing error display for capacity/overlap errors and retains drafts.

## Validation and next steps

The shared native/WASM suite covers bank/reference validation, binary-plan round trips, atomic quantized scenes across callbacks, Live state and queued launches through stop/resume and graph edits, note ownership on replacement, automation one-shot/idle behavior, live-recording replay timing, fractional launch boundaries, panic, MIDI thru, velocity/channel/sustain and held-note endings. Rendering is checked for zero callback allocations/frees. Frontend unit tests cover independent Live duplicates, cross-lane dragging, empty scene stops, clipping, overlap rejection and automation width checks. `npm run test:live` exercises Ctrl-drag and deletion, Live persistence through transport/routing edits, and empty scene slots in the real browser engine. `npm run test:sequencing` covers compact rows, focused editing and draft undo, repeated cross-lane drag/drop with grab offsets, pointer trimming, keyboard clip edits, responsive layout, scene recording, whole-take undo and MIDI capture/save/load.

Useful next increments are project loop/meter settings, named scenes with explicit stop slots, phrase launch bundles with collapsible automation, MIDI controller mapping, count-in/input quantization, durable recording checkpoints, and automation gesture recording. These are not implemented in this change.

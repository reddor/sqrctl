# SQRCTL Node Editor

A web front-end for the [SQRCTL](../README.md) headless synth engine. It is a
node graph editor for building, wiring and controlling the SQRCTL patch/track
document, with transport controls, a node library, per-node parameter editing and
live status.

Drop a WAV onto Patch to create a [sampler](../docs/samples.md). The editor
can audition, trim and loop the sample, then wire a playable keyboard
instrument. Drop a WAV in Arrange or Live to create a [Wave lane](../docs/samples.md#wave-lanes).
Open [Samples](../docs/samples.md#sample-library) to index existing folders,
audition individual sounds and drag them to any of these targets.
Run `npm run test:sampler` after building WASM to check all three workflows.

The engine is never reimplemented in JavaScript: the same compiled SQRCTL
compiler, DSP and render runtime that ship as native and WebAssembly are used.
The editor only speaks the SQRCTL JSON control protocol, so the exact same UI
can talk to an engine running **locally in the page** or **across a network**.

## The key idea: one protocol, any transport

The editor is built around a transport-agnostic client. The `SqrctlClient`
correlates request/response messages and dispatches engine events; it does not
know how the bytes move. Two concrete transports implement the same interface:

| Transport | What it is | Audio | Use |
| --- | --- | --- | --- |
| `LocalEngineTransport` | Bundles the engine as a control worker + a WASM **AudioWorklet** in the page | yes | default, in-browser synth + editing |
| `ServerEngineTransport` | A WebSocket plus a WASM follower when `hello.audio.live` is false | browser for control-only servers; server for `--live` | shared editing with local or native playback |

Both speak identical JSON, so the editor, its model and its tests behave the
same. With no server configuration, the editor runs entirely locally and hides
the remote connection controls. Local startup errors never fall back to a
WebSocket connection. An explicitly configured remote session retains its
**Connect** dialog. The mixer starts hidden; use **Mixer** to open it.

A shared patch has one permanent **Master** node on the root canvas. Connect
audio to **audio out**, and set or wire **bpm** there. The toolbar tempo edits
the same parameter and is disabled when BPM is wired. Master cannot be copied,
deleted, grouped or added from the palette. BPM is evaluated after each render
quantum. Playback controls and MIDI stay local on a browser follower; BPM and
other document edits are shared with the server and other editors.

```
                        ┌──────────────┐
  browser UI  ────────▶│ SqrctlClient │
  (node graph)          │  (protocol)  │
                        └──────┬──────┘
                                 │ Transport
             ┌───────────────────┴───────────────────┐
             ▼                                         ▼
   LocalEngineTransport                   ServerEngineTransport
   (AudioWorklet + control worker)         (WebSocket + optional follower)
             │                                         │
             ▼                                         ▼
   compiled SQRCTL (WASM)                 native --live: server audio
                                         control-only: WASM browser audio
```

## MIDI devices and parameter controls

The arrow beside the toolbar keyboard button opens **MIDI controller settings**.
The AKAI MPK mini IV profile identifies performance and control ports; generic
controllers use the same MIDI Learn workflow for transport buttons and eight
knobs following the selected node. Mappings are saved in this browser. See
[hardware controller setup and extension points](../docs/midi.md#hardware-controllers-akai-mpk-mini-iv-and-generic-midi).

Select a `midi.input` or `midi.output` node to choose its device in Properties.
**Enable browser MIDI** requests Web MIDI access, then lists devices on the
browser computer. This works with the local WASM engine and a WebSocket engine.
Web MIDI requires a supporting browser and a secure context (HTTPS or localhost).
Plain HTTP on a LAN address can still use devices attached to the native server.

A live native server advertises its own device list separately. Choose a device
under **Native devices · engine server**, then **Connect device**. **Release
device** closes the binding; **Take over & connect** releases the previous
session's notes and claims the endpoint. Browser devices update on plug/unplug;
use **Refresh server devices** after attaching native hardware. Each physical
port is assigned to one node per page/native host; branch its MIDI connection
to feed several instruments. A device's input and output are separate ports.

Bindings are session-owned and released on disconnect/reload. Patches retain the
device description, but loading a patch does not automatically open hardware.
Native audio is played on the server; MIDI output from the local engine keeps
processing even with audio muted. This currently transports MIDI 1 short
messages, without SysEx. See [Web MIDI](https://webaudio.github.io/web-midi-api/).

Signal input sliders support the original stereo gestures:

- Ctrl-click/drag creates stereo if needed and edits the left channel.
- Alt-click/drag creates stereo if needed and edits the right channel.
- Dragging without modifiers moves both stereo values by the same amount,
  preserving their offset until either reaches its slider limit.
- Ctrl+Alt-click returns to mono, keeping the left value.

Properties also provides explicit Mono/Stereo buttons and separate numeric L/R
values. Expand **Slider range** for minimum, maximum, step and scale. **Linear**
uses equal value increments, **Logarithmic** gives finer frequency control at
the low end, and **Power** gives finer volume control near silence. Logarithmic
ranges allow zero but not negative values. Steps remain in parameter units.
New frequency/cutoff sliders default to logarithmic and amplitude/gain sliders
to power; existing saved ranges retain their linear behavior. Scale settings
travel with the patch, copied nodes, exposed group inputs and presets. Wider channel
vectors retain independent controls. Raw node data is under **Advanced settings**;
MIDI endpoint data is managed by the device selector.

While editing a pattern, click **Patch**, **Arrange** or **Live** to apply the
draft and return to that workspace. If applying fails, the editor keeps the
draft open and shows the reason. The **Nodes** and **Presets** libraries use
collapsible categories; searching presets reveals matching rows across groups.
Select a preset for its description, ports and library actions, or double-click,
drag it onto the canvas, or use **+** to insert it.
Drop a preset onto an existing node to replace its contents. Instruments and
playable groups can replace each other. A playable group exposes a MIDI input
named `midi` and a signal output named `audio` or `out`. The editor also recognizes
names generated by **Group selection**, such as `in-1-midi` and `out-1-audio`.
Other groups accept regular group presets. The replacement stays at the same
position. Wires follow matching port IDs, directions and signal/MIDI types.
When both instruments have a single main port in a direction, the editor can
also reconnect it across those naming variants. Drag-and-drop removes unmatched
wires. Undo restores the original subtree and all its connections.

### Editing sounds in Arrange and Live

Click a MIDI lane name to play it from the keyboard and open its signal chain
below the selection bar. The strip stays open when switching between Arrange
and Live. Selecting a clip or slot name follows its lane while the strip is
open. Launching a scene or pattern leaves the strip alone. Sound edits affect
every pattern using those nodes.

- Drag a vertical fader to edit a free signal input. The same range, curve,
  stereo gestures and undo behavior apply as in Patch. Linked controls are
  listed on the card and keep their incoming wires.
- Open **Presets** to browse by category or search by name, description, tag
  or library. Drag a sound onto a compatible card to replace it or onto a cable
  to insert an effect. You can also select a preset, then tap a highlighted
  destination or cancel with **×**. Replacement requires all external ports
  in use to match.
- Open **Presets → Audition** and choose the instrument or an effect in the
  target menu. Click a preset or use **↑ / ↓** while playing notes or running
  the arrangement. The picker stays open. The **‹ / ›** buttons on each card
  also preview compatible presets. Instruments and effects remember separate
  searches and categories.
- To try adding an effect, open **+ Effect** or click **+** on a cable and
  choose **Presets → Audition**. Hold **Original** to hear the chain without
  the new effect. Switching targets discards the previous preview.
- Hold **Original** to hear your starting sound, including any edits you made
  to it. Release to hear the selected preset again. With the button focused
  you can also hold **Space** or **Enter**. **Keep** makes one undoable edit.
  **Cancel**, **Esc**, closing the picker or changing lanes ends the preview.
  Editing the project during a preview also ends it.
- Audition uses browser audio, including when connected to a control-only
  server. Other editors, saved patches and autosaves keep the original until
  you choose **Keep**. Live servers that render audio for everyone keep the
  standard preset workflow. Shared cards are excluded from replacement.
- Click **+** on a cable to choose an effect node or preset. **+ Effect** uses
  the last cable before the output. Drag an effect header onto another effect
  or a cable to reorder. Open the card’s **⋯** popup to move an effect
  **Earlier** or **Later**. **Delete** removes it and reconnects its neighbors.
- Use **⋯ → Parallel instrument** on an instrument feeding a mixer channel to
  add a second sound with the same MIDI source and mixer destination. Choose
  between instruments or audio branches using the selectors that appear on
  those paths. The mixer selector changes the displayed feed's destination
  within its group.
- To remove a secondary instrument, select its path and choose **⋯ → Delete**.
  The popup shows how many effects will also be deleted and whether the mixer
  channel is included. Deletion stops at shared routing, including control
  wires and channels receiving another mixer channel’s output. The first
  instrument stays on the lane. Use **Undo** once to restore the deleted path.

The strip follows MIDI connections to instruments and playable groups, then
their main audio output through effects with signal **in** and **out** ports.
Shared nodes stay in place when reordering. Use **Show in Patch** to edit
custom connections, cross group boundaries or change a shared junction.

### Sequencing

In **Arrange**, search by pattern or lane name. Press Enter to select the first
match or use **＋** beside a lane to create a pattern. **Place in next gap**
finds the first snapped opening at or after the playhead that fits the entire
pattern. **Place at playhead** uses the next bar boundary, including the current
one if already on a bar. Select a clip and choose **Edit pattern** to edit its
source. On small screens, **Patterns** opens the library and **More** reveals
extra controls. Scroll through lanes, **Shift-scroll** to pan through time, or
**Ctrl/Cmd-scroll** to zoom around the pointer. Swipe the timeline to pan or
use **Locate** to show the playhead.
Open **?** beside the bar ruler for timeline shortcuts.

Double-click an automation clip or press **Enter** on it to expand the curve
directly underneath. It shares the timeline's zoom, snap and song grid. Hover
to see the song beat, source beat and value. Double-click to add a point,
drag to move it, or use the arrow keys to fine-tune it. **Escape** cancels a
drag. **Ctrl/Cmd+Z** undoes a completed edit. The **Point beat** field edits
the source pattern, so changing a point updates every repeat and linked clip.
Use **Make unique** first for an independent variation, or **Edit pattern**
to see the full curve when the clip shows only part of it.

Live fills the workspace with scrollable scene rows and sticky lane controls.
Channels stay 120 pixels wide; a faint grid continues across unused space, with
**Add channel** beside the last lane to create another instrument and sequencer.
Ctrl/Cmd-click names to toggle slots, or turn on **Multi-select** and tap names.
Drag from an empty slot, Shift-click or use Shift+arrow keys to select a rectangle.
Ctrl/Cmd+A selects all populated slots. Escape clears the selection.
[Group actions](../docs/sequencing.md#selecting-multiple-live-slots)
launch, stop or return just the selected channels. Move, copy or clear a group
in one undoable edit. Delete/Backspace on a group or in **Multi-select** mode
clears the slots and preserves all patterns and arrangement clips.

Select one pattern name and choose **Move slot** or **Copy slot**, then pick an
empty destination. Arrow keys move focus between slots. Press Enter to place
the pattern or Escape to cancel. You can also drag to move or Ctrl/Cmd-drag to make an
independent copy. Select **＋** in an empty slot to create or reuse a pattern.
The channel picker jumps to a lane. Each scene shows how many channels will
play or stop, and lane headers count down to queued changes. An empty scene
stops all lanes. **Clear slot** removes only that placement. **Delete pattern…**
or Delete/Backspace on a single selection outside **Multi-select** shows the affected slots and
clips before deletion. Undo restores either edit. **Stop all channels** stops all
note and automation lanes at the selected launch boundary while keeping the
transport running; **Return all to arrangement** resumes arrangement playback.
Transport Stop preserves Live selections and queued launches for resuming.
Pattern and routing edits also preserve Live state on surviving lanes.

In the piano roll, drag the highlighted window in the overview to scroll
through the full pattern. The arrows shift the pitch view by one octave and
the plus and minus buttons zoom in time. A green line in the piano roll,
overview and automation editor shows where the current pattern is playing
in Arrange or Live. The blue paste cursor stays in place. Choosing a note
in **Notes** brings it into view. The mouse wheel or trackpad scrolls the notes and piano keys
vertically through the full MIDI pitch range. **Shift-scroll** pans through
time; **Ctrl/Cmd-scroll** zooms the timeline around the pointer. These controls
only change the view.

- **Shift-click** toggles notes in the selection. Drag empty space to select a
  box, or Shift-drag to add a box to the selection. **Ctrl/Cmd+A** selects all.
- Drag selected notes to move them together, or drag a note's right edge to
  resize the selection. Bounds preserve the group's timing and pitch intervals.
- Hold **Ctrl/Cmd while dragging** to copy; the modifier can be pressed or
  released during the drag. **Escape** cancels the gesture.
- **Ctrl/Cmd+C/X/V** copies, cuts and pastes notes between patterns in the current
  editor session. Click empty space to position the blue paste marker.
  **Ctrl/Cmd+D** duplicates the selection immediately after its end.
- Arrow keys move selected notes by one snap step or semitone. **Shift+Up/Down**
  transposes by an octave; **Page Up/Down** scrolls the pitch view by an octave.
  **Delete** removes selected notes. Draft undo/redo treats a whole drag as one edit.

`npm run test:piano` checks these gestures against the WASM engine, including
selection, scrolling, copying, group boundaries and draft undo.

`npm run test:midi` exercises browser MIDI input/output through the actual
WASM/AudioWorklet graph using test ports, including transpose, note release,
unplug and stereo gestures. Run it after building WASM, with Playwright installed.

## Source layout

```
web/
  src/
    core/           transport-agnostic layer
      protocol.ts   JSON message types (request/response/event)
      transport.ts  Transport + AudioControl interfaces
      client.ts     SqrctlClient: correlation, events, convenience methods
      localEngine.ts LocalEngineTransport (wraps the project's host binding)
      wsTransport.ts WsTransport (WebSocket)
    editor/         document <-> graph model
      types.ts      engine document + node-type registry types
      model.ts      DocumentModel (applies RFC 6902 patches from subscriptions)
      layout.ts     deterministic layered layout with group containment
      graph.ts      document -> React Flow nodes/edges
      store.ts      zustand store tying client, model and UI together
    ui/             React components (React Flow graph, palette, properties…)
  test/            unit tests (client, editor model) + a WS smoke test
  scripts/         ws-bridge.cjs, browser-test.cjs
```

## Build the engine

For a complete native server plus production editor on Windows or Linux, use
the [root CMake build](../hosts/server/README.md):

```sh
cmake -S .. -B ../build/native -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_WEB=ON
cmake --build ../build/native --config Release --parallel 4
```

Run `../build/native/sqrctl_webserver --live` (add `.exe` on Windows; Visual
Studio uses `../build/native/Release`) and open `http://127.0.0.1:8080/`. The
server selects the remote engine automatically. The following workflow remains
useful for browser-local WASM and frontend development.

The editor needs the compiled engine. Build it (native for the WebSocket path,
WASM for the local path):

```sh
# native (used by the WebSocket bridge)
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native

# WASM (used by the local AudioWorklet) — needs an Emscripten SDK
emcmake cmake -S . -B build/wasm -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_NATIVE_HOST=OFF
cmake --build build/wasm
```

## Run

```sh
cd web
npm install
npm run dev          # http://127.0.0.1:5199 — auto-connects to the local engine
```

The dev server serves the app and, via `vite.engine-plugin.ts`, the compiled
engine under `/engine/*` so the project's existing host binding can be loaded
unchanged. For the WebSocket path, start the bridge first:

```sh
node scripts/ws-bridge.cjs --port 8787   # wraps build/native/sqrctl
```

then open `http://127.0.0.1:5199/?wsUrl=ws://127.0.0.1:8787`.
Remote hosting can also set `window.SQRCTL_CONFIG` or serve
`/sqrctl.config.json` containing `{ "wsUrl": "wss://your-host/sqrctl" }`.
Setting `localEngine: false` explicitly uses the same-origin `/sqrctl` endpoint
when no URL is supplied; `localEngine: true` selects local WASM.

The leftmost **SQRCTL** menu contains New project, Open file, Song info, Download project,
and About. Runtime configuration can hide file/engine actions or About and enable
hosted snapshot/cloud-copy endpoints, source export and site links. Source export
uploads the current arrangement to a configured converter and downloads a ZIP
of standalone C++ sources, with duration and sample-rate controls. See the
[hosting integration contract](../docs/web-hosting.md) and
[example configuration](sqrctl.config.example.json). Hosted storage, accounts,
and share URL routing belong to the separate `sqrctl.de` application.

Project downloads, cloud copies, shared snapshots and source exports wait for
the engine to finish edits already in progress. If one fails, check the error
and try again. A download only marks the exported version as saved.

**Song info…** edits the song title, artist and description. These details use
the project's `data.title`, `data.artist` and `data.description` fields, support
undo/redo, and persist in local recovery and downloaded files. Other project
metadata is preserved. **Share snapshot…** also lets you edit the title before
creating a link; that title is saved to the current project before upload.
Cancelling an unsubmitted dialog discards its draft. Existing shared snapshots
remain unchanged by later edits.

## Install and use offline

Run `npm run build` after building WASM, and serve the complete `web/dist/`
directory at the origin root over HTTPS (or localhost for development).
`npm run preview` serves a local production preview. The browser's **Install
app** / **Add to Home Screen** action installs SQRCTL as a standalone app.
See [MDN's installation guide](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
for browser-specific support.

The first online visit in local mode installs a service worker that caches the
app, icons, WASM binary, control worker and AudioWorklet together. Once that
installation completes, the app can reopen and play audio offline. If the browser blocks audio startup,
click **Enable audio**. The editor checks for updates on launch,
when you return to the tab or reconnect, and hourly while visible. Once a release
has downloaded, choose **Reload to update** to save the patch and reload the editor,
or **Later** to keep working. Close other editor tabs and installed app windows
before updating. Closing all windows also activates a waiting release automatically.
Activation removes only the previous release's cache.
Runtime server configuration, APIs and server preset libraries are never cached.
Remote sessions still require their server and do not install the offline cache.
Development mode deliberately does not register a service worker.

With sound enabled, SQRCTL requests a [playback audio session](https://developer.mozilla.org/en-US/docs/Web/API/AudioSession/type)
so music can continue when you switch apps or lock your iPhone. This may pause
music in other apps. Muting SQRCTL releases the request. iOS can still interrupt
audio. When you return, SQRCTL tries to resume the same audio engine without
changing the transport. If sound stays off, tap **Play**.

Local patches are saved to localStorage on the same browser/device and origin,
including imports and edits just before navigating away. Reload automatically
loads that patch before editing is enabled, using existing recovery copies too.
Without a saved patch or a configured project, the editor starts with an empty patch.
Clearing site data removes it; **SQRCTL → Download project…** downloads a JSON copy.

If another tab or app window has changed the same autosave, the editor pauses
autosave in this tab when you try to save a change. Download this tab's project
and reload to open the other version. To replace the other version instead,
choose **Use this tab** and confirm. Opening or closing an unchanged tab leaves
the existing autosave alone.

The editor requests a browser warning before you leave with a pending edit,
an unsynced pattern, an armed or unfinished recording, or unsaved changes after
an autosave failure. Wait for pattern edits to sync and finish or discard
recordings before closing the editor.

Run `npm run test:pwa` for production installation, offline playback, automatic
restoration, storage failure and update lifecycle coverage. App icons can be
regenerated from `public/icons/icon.svg` with `node scripts/generate-icons.cjs`.

## Test

```sh
npm test            # unit tests: client correlation + editor model
npm run test:ws     # WebSocket path: WsTransport -> bridge -> native engine
npm run test:browser  # local engine path: real AudioWorklet in Chromium
npm run test:menu     # menu, local files and configurable external services
npm run test:insertion # wire tracing, insertion, stable positions, arrange and undo/redo
npm run test:chain     # Arrange and Live signal chain editing with the WASM engine
```

- **Unit** — request/response correlation, event routing, document/patch model,
  graph conversion and layout.
- **`test:ws`** — the `WsTransport` reaches the *native* engine through the
  bridge and applies a transaction, proving the remote path.
- **`test:browser`** — a real Chromium loads the app, connects to the *local*
  WASM engine, renders the graph, adds a node from the palette and plays.

## Usage

- **Insert into a connection** by dragging a node or preset onto a round wire
  marker. Check the highlighted endpoints and the preview of the nearest free
  space for the new card. At low zoom, the closest marker wins. If two markers
  are equally close, choose the intended connection from the menu.
  The editor wires the new card between the endpoints, preferring matching port IDs and then
  the first compatible signal or MIDI input/output. If either direction has no
  compatible port, the patch stays unchanged. Creation and rewiring undo/redo
  together as one edit.
- **Presets**: select a group/instrument and choose **Save as preset…** in its
  properties or context menu. Review its interface, enter a title, description and
  tags, and save to **My presets**. The **Presets** palette tab supports search,
  library filtering, insertion and dragging a preset title onto the current canvas.
  Each drop creates an independent editable group with its own node identities;
  undo/redo works as one edit. Changing or deleting the library entry does not
  alter inserted groups. Choose **New revision of …** when saving to update a
  library entry for future drops. **Export** and **Import…** use portable
  `.sqrpreset.json` files. Importing or copying a newer revision updates the library
  entry with the same preset ID, subject to a concurrent-edit check. Personal
  presets persist in IndexedDB across reloads
  and engine switches, within the same browser profile and editor web origin.
  Voice utilities explain when they require an enclosing instrument; nested
  instruments, unsupported node versions and capacity limits are rejected before
  insertion. Capture includes authored values, slider ranges and internal
  automation; hardware endpoints and sample dependencies are outside version 1.
- **Server presets**: start the bridge with
  `node scripts/ws-bridge.cjs --port 8787 --preset-dir ./my-presets` to enable a
  persistent shared library. Use one bridge process per repository directory.
  The bridge's existing loopback-only connection grants access to that library;
  it does not introduce a user account/authentication service. The UI names the
  server in the library selector and save destination. Save from group properties
  or choose **Save to server** on a library item. A separate library connection
  remains available when switching the active engine to local WASM. Library
  changes use revision checks; refresh after a conflict. Presets remain fully
  embedded in patches, independent of server availability. Rebuild/restart the
  native engine and bridge when upgrading to preset support.
- **Undo / redo**: toolbar buttons, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y on the
  canvas. A slider drag or held arrow key is one edit. Grouping, deletion, port
  changes, wiring, positions and settings are restored through transactions;
  surviving nodes retain their identity. History is bounded to 60 edits / about
  8 MB, and clears on document replacement, engine reconnection, MIDI device
  binding, or a change from another editor. Failed edits do not enter history.
- **Autosave**: local-engine patches save automatically in browser localStorage
  and load automatically on reload. If a saved patch cannot be loaded, it is
  preserved and an error is shown; compatible recovery drafts can be retried or
  discarded. WebSocket mode
  uses the engine's current patch and does not read/write browser recovery copies
  or show recovery messages. The toolbar's amber dot indicates changes since the
  last export; unavailable browser storage is reported in local mode.
  **SQRCTL → Download project…** downloads an explicit JSON file. Pending raw JSON/settings
  drafts must be applied before they become part of the patch or recovery copy.
- **Starter instrument** creates a numbered group in Root with a keyboard,
  MIDI sequencer, eight-voice synth and mixer channel in one edit. Rename the
  group to label the mixer strip and sequencer lane together, or give either
  node its own name. Open the group to play the keyboard or replace the synth.
  New MIDI sequencers start with no patterns or clips. Double-click an empty
  slot in **Live** or click **＋** beside the lane in **Arrange** to create a
  pattern. Launch it in Live or place it on the timeline for playback.
  Browser sound starts automatically when allowed. If prompted, click
  **Enable audio**. This applies to local projects and WASM followers
  connected to a control-only server. Live native servers skip the overlay. Muting later does not prompt again. Press Play for sequenced
  playback. Every MIDI input node has an
  inline keyboard: click notes or focus it and use A/W/S/E/D/F/T/G/Y/H/U/J/K.
  The octave buttons shift its range from C−1 through the top of the MIDI range.
  Playing resumes the local audio engine; **Enable sound** unmutes it.
  Virtual notes need no device assignment and work alongside connected hardware
  and other editors without changing ownership or the patch. Hardware sustain,
  note-offs and input release do not interrupt local virtual synth voices.
  Releasing keys, changing octave, losing focus, hiding the page, leaving the
  canvas or disconnecting releases held notes. Physical MIDI devices still use
  explicit connect/release/takeover controls in the properties panel.
- **Node settings**: dedicated forms cover oscillator waveform, SVF filter mode,
  voice count, audio input width, MIDI transpose/filter, channel mapping, step
  patterns and automation points. Apply settings to commit one undoable edit.
  Polyphonic note-event patterns and advanced data remain available in the JSON
  editor, which preserves unapplied drafts across unrelated engine changes.
- **Group interfaces**: select a group to add/reorder its inputs and outputs;
  select an interface node to edit its ID, signal/MIDI type and channel defaults.
  Renaming preserves external wires, slider settings, parent values and automation.
  Disconnect a port before changing its type. Deleting a port also removes its
  external wires, stored parent value and dependent automation and is undoable.
  **Expose … on group** promotes an unconnected internal signal parameter.
  **Ungroup** flattens ordinary groups while preserving routes and unconnected
  defaults; instruments retain their voice boundary. **Move selection into**
  preserves node IDs and adds boundary ports to route wires to another group.
- **Connections and output**: compatible targets highlight while wiring; signal
  and MIDI types, duplicate wires and active automation targets are checked.
  Drag an existing wire endpoint to reconnect it atomically. The status bar shows
  local output peak, silence and clipping before the mute control.
- **Remote recovery**: disconnects disable editing; **Reconnect** reuses the
  configured endpoint. Requests time out instead of blocking the edit queue
  indefinitely. Subscription gaps trigger a fresh subscription to the same engine.
  Request IDs remain unique across reconnects. The Audible control is local only.

- **Hierarchy**: each canvas shows one level. Groups and instruments are compact
  nodes with external ports. Double-click one, select it and press Enter, or use
  **Open** to enter it. The **Root › Instrument › Group** breadcrumb lets you jump
  to any ancestor; the up button or Alt+Up returns one level. Each level remembers
  its zoom and pan position. If an open group is deleted, navigation returns to
  the nearest surviving ancestor.
- **Node library** on the left supports search by type or category. Press **/**
  in the patch workspace, type a query such as `midi input`, then use the arrow
  keys and **Enter** to add a result. **Escape** clears the search. You can also
  click a type or drag it to an exact position. New group input/output nodes
  receive unique port IDs.
- **Finding nodes** works at each level of the patch. Click an empty part of the
  canvas to see the node list in **Properties**, then choose a node to locate
  it. **Zoom to selection** frames the selected cards. **Fit view** shows the
  whole group.
- **Narrow screens** have **Library** and **Properties** buttons above the
  canvas. Tap the button again, tap outside the panel or press **Escape** to
  close it. Drag the background on a touchscreen to pan and pinch to zoom.
- **Canvas**: drag empty space to box-select; Shift/Ctrl/Cmd-click adds or removes
  nodes from the selection. Space-drag or middle/right-drag pans; scroll zooms.
  Drag a handle to connect. Drag selected nodes to move them together. Moving a
  group card preserves the layout of its interior canvas.
- **Layout** sits beside the graph breadcrumbs. Choose **Compact**, **Balanced**
  (the default) or **Spacious**, then **Auto Layout** for the current canvas or
  **Auto Layout Selection** for just the selected cards. Both commands are also
  in the right-click menu. They arrange signal chains from left to right, leave
  room for wires and place loose cards in rows. Each layout undoes in one step.
  Changing spacing or editing wires leaves existing positions alone.
- **Snap to Grid** is off by default. Enable it to snap manual drags and drops
  to the 22-unit canvas grid. Dragging a selection preserves relative offsets.
  Arrow keys move one grid step with snapping, or 5 units with snapping off.
  Hold Shift for four times the step. The browser remembers spacing and snapping.
- **Lock Position** in the Layout or right-click menu keeps a card in place
  during layout, dragging and keyboard moves. You can still edit and wire it.
  Click the padlock in its header to unlock it. Locks and positions are saved
  in the project and shared with connected editors.
- **Group selection**: right-click the selection, use the Properties action, or
  press Ctrl/Cmd+G. Selected siblings become a group with `group.input` and
  `group.output` nodes for crossing signal and MIDI wires. Internal connections
  and parameters are retained. Select the processing nodes: audio outputs stay
  at root, and existing group interface nodes stay with their parent.
- **Clipboard**: Ctrl/Cmd+C copies, X cuts, V pastes, and D duplicates. Groups
  include all descendants and internal wires; new IDs and remapped parent/automation
  references keep copies independent. The clipboard lasts for the editor session.
  Right-click → **Paste here** places the copy at the cursor in the current level.
  Delete/Backspace deletes the selection in one edit. Ctrl/Cmd+A selects all nodes
  in the current level; Escape clears selection or closes the context menu.
  These shortcuts apply to the canvas and leave text editing alone.
- **Right-click** empty space in Patch and choose **Add preset or node here…**
  to browse and insert at that spot. Right-click a wire to insert a compatible
  preset or node, or to disconnect it. On a group or instrument, **Replace with
  preset…** shows compatible presets that keep all connected ports. The picker
  shares categories and search with Arrange and Live. Use ↑ and ↓ to browse,
  Enter to choose and Escape to close.
- **Properties** (right): edit the selected node's name, signal parameters and
  `data`. Every signal input has **Min**, **Max**, and **Step** slider settings;
  **Range** shows the span. Use `any` for continuous movement, then **Apply range**.
  Bounds stay fixed while dragging and persist through moves, copies and save/load.
  Numeric value fields support values outside the slider bounds without clipping
  the stored parameter. Connected inputs show their stored defaults.
- **Toolbar**: engine connection, patch open/save and undo/redo on the left;
  transport in the center; mixer visibility, browser audio and all-notes-off on the right.
  The transport shows the rendered position in beats (starting at 0), with return-to-start,
  one-beat back/forward, play/stop, and BPM controls. Type a beat position and press Enter
  to seek. Stop holds the current position. The clock and play indicator follow the engine,
  including another client's transport actions on a live WebSocket server. Wired BPM
  displays the measured tempo. The connection dialog starts with the active transport
  and URL, or `ws(s)://<page host>/sqrctl` (including the port) for a new WebSocket connection.

## Notes

- Positions are stored under the `org.example.editor` metadata namespace, which
  round-trips through snapshots and replication without any DSP meaning.
- Parameter edits and metadata edits do not rebuild the audio plan; structural
  edits prepare and activate at a render boundary (the local host briefly
  suspends audio for that, matching the engine's contract).
- The local host is silent until **Audible** is enabled.

## Automation and feedback

Double-click an automation or sequencer node or click its preview to open the full editor. Automation has draggable multichannel curves with beat snapping, linear/hold interpolation and numeric point editing. The sequencer has a piano roll for drawing, moving and resizing notes, plus duration, velocity, MIDI channel, rests and arrangement placements. Edits sync automatically. Each drag is one undo step. The editor keeps your draft if a concurrent edit prevents saving.

Automation uses its `out` signal. When you stop playback, the curve holds its value at the playhead. Seeking updates that value.

For feedback, load `examples/feedback-delay.json` with **Load patch…**, then Play and enable Audible for local audio. Double-click its Feedback delay group to inspect the numbered loop. The same effect is available under **Presets → Feedback delay**. The feedback node remembers 32 samples; a separate delay sets the audible echo time, and the repeat gain controls decay.

## Connection monitoring

Hover over a wire, focus it with Tab, or select it to highlight both ports
and dim other connections. The canvas shows the source and destination names
and port IDs. Wires use separate lanes where space permits and route around
cards. Moving a card updates its wires during the drag and checks for blocked
paths on release.

Wires light up from actual signal levels or MIDI traffic. Select a connection to inspect it in Properties. **Waveform** starts at ±1 amplitude. Scroll up over the waveform to magnify quiet signals, or down to reveal louder signals; **+ / −** also adjust the range. The axis labels and amplitude readout follow the zoom. An amber icon beside the amplitude indicates display clipping; its tooltip shows the range, and its reserved space keeps the layout steady. **Reset** or a double-click restores ±1. Zoom affects only the display, preserving the original peak/RMS/current value and audio. The **5 / 20 / 50 / 100 ms** window stays fixed with **Stabilize** enabled: periodic waves align to a rising crossing, so different pitches show different numbers of cycles. Noisy or irregular signals run freely. **Freeze** holds the capture and allows zooming and switching views.

**Spectrum** shows independent stereo FFT traces on a logarithmic frequency axis from 20 Hz to 20 kHz (or Nyquist at lower sample rates), with a fixed −96 to 0 dBFS scale. A Hann window reduces spectral leakage and its gain is compensated: a full-scale, bin-centered sine reads 0 dBFS. Bin spacing is shown below the plot; FFT size uses the largest power of two available in the capture. Analysis uses unclipped samples.

MIDI connections show a **waterfall**: pitch runs left to right and notes scroll upward from the current-time line. Choose 4, 8 or 16 seconds and automatic or full MIDI pitch range. Length shows note duration including sustain, brightness shows velocity, and color identifies the channel. Hover a note for details, or Freeze to inspect a passage. The timestamped event journal preserves chords and short notes between polls; capture starts when the connection is selected. Overflowed history is marked, and stop/panic clears held notes. The latest MIDI message remains below the waterfall.

Monitoring works with the local WASM renderer and native servers running with live audio. It does not modify patches or undo history. Audio captures retain 150 ms at the engine's original sample rate, up to 192 kHz, for the first two channels; estimated pitch is most useful around 35–2500 Hz. Inside instruments, the scope shows the newest sounding voice and the activity meter covers all voices. Monitoring is limited to 256 visible connections and four audio/MIDI captures across active sessions, and pauses when the page is hidden. Each MIDI capture retains 512 events, and the waterfall keeps at most 4096 notes.

Run `npm run test:monitor` for real AudioWorklet activity, scope, spectrum and waterfall checks. Pass a native server executable to `node scripts/monitor-browser-test.cjs /path/to/sqrctl_webserver` to test the production build in `web/dist` with live audio and concurrent browser scopes; the fixture mutes its output. Rebuild the native/WASM engine and web bundle together for the expanded capture protocol.

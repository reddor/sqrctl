# SQRCTL Node Editor

A web front-end for the [SQRCTL](../README.md) headless synth engine. It is a
node graph editor for building, wiring and controlling the SQRCTL patch/track
document, with transport controls, a node library, per-node parameter editing and
live status.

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
| `WsTransport` | A WebSocket to a server running the engine (via `scripts/ws-bridge.cjs` over the native binary) | server-side | remote editing, a tablet control surface, a native server |

Both speak identical JSON, so the editor, its model and its tests behave the
same. To connect, pick a transport in the **Connect** dialog.

```
                        ┌──────────────┐
  browser UI  ────────▶│ SqrctlClient │
  (node graph)          │  (protocol)  │
                        └──────┬──────┘
                                 │ Transport
             ┌───────────────────┴───────────────────┐
             ▼                                         ▼
   LocalEngineTransport                     WsTransport
   (AudioWorklet + control worker)         (WebSocket → server)
             │                                         │
             ▼                                         ▼
   compiled SQRCTL (WASM)                 compiled SQRCTL (native)
```

## Layout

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

then connect with the **Connect** dialog → *Remote WebSocket server*.

## Test

```sh
npm test            # unit tests: client correlation + editor model
npm run test:ws     # WebSocket path: WsTransport -> bridge -> native engine
npm run test:browser  # local engine path: real AudioWorklet in Chromium
```

- **Unit** — request/response correlation, event routing, document/patch model,
  graph conversion and layout.
- **`test:ws`** — the `WsTransport` reaches the *native* engine through the
  bridge and applies a transaction, proving the remote path.
- **`test:browser`** — a real Chromium loads the app, connects to the *local*
  WASM engine, renders the graph, adds a node from the palette and plays.

## Usage

- **Hierarchy**: each canvas shows one level. Groups and instruments are compact
  nodes with external ports. Double-click one, select it and press Enter, or use
  **Open** to enter it. The **Root › Instrument › Group** breadcrumb lets you jump
  to any ancestor; the up button or Alt+Up returns one level. Each level remembers
  its zoom and pan position. If an open group is deleted, navigation returns to
  the nearest surviving ancestor.
- **Palette** (left): drag a node type onto the canvas, or click to add it to the
  current group. New group input/output nodes receive unique port IDs.
- **Canvas**: drag empty space to box-select; Shift/Ctrl/Cmd-click adds or removes
  nodes from the selection. Space-drag or middle/right-drag pans; scroll zooms.
  Drag a handle to connect. Drag selected nodes to move them together. Moving a
  group card preserves the layout of its interior canvas. Positions persist in metadata.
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
- **Right-click** a node, selection, or empty canvas for graph actions; right-click
  a wire to disconnect it. Menus support arrow keys, Enter, and Escape.
- **Properties** (right): edit the selected node's name, signal parameters and
  `data`. Every signal input has **Min**, **Max**, and **Step** slider settings;
  **Range** shows the span. Use `any` for continuous movement, then **Apply range**.
  Bounds stay fixed while dragging and persist through moves, copies and save/load.
  Numeric value fields support values outside the slider bounds without clipping
  the stored parameter. Connected inputs show their stored defaults.
- **Toolbar**: connect, load/save a patch, play/stop/panic, tempo, audible.

## Notes

- Positions are stored under the `org.example.editor` metadata namespace, which
  round-trips through snapshots and replication without any DSP meaning.
- Parameter edits and metadata edits do not rebuild the audio plan; structural
  edits prepare and activate at a render boundary (the local host briefly
  suspends audio for that, matching the engine's contract).
- The local host is silent until **Audible** is enabled.

# Native Windows VST3 hosting

Windows builds include VST3 hosting by default (`SQRCTL_VST3=ON`). There is no
SDK download or plugin dependency at build time: the MIT-licensed Steinberg
interface headers are vendored. Use `-DSQRCTL_VST3=OFF` to omit the host.
Linux, WebAssembly and tiny players do not load Windows plugins.

## In the browser editor

Build the native host and updated editor, then run:

```powershell
.\scripts\build.ps1 -Target native -Web -Test
.\build\native\sqrctl_webserver.exe --live
```

Open http://127.0.0.1:8080, add a **vst3** node, and select it. Choose
**Find installed plugins**, select a plugin, then **Load plugin**.
An empty VST3 node passes its audio input through. For an effect, connect audio
to `in`. For an instrument, connect a sequencer or MIDI input to `midi`.
Connect `out` to a mixer channel or the master audio input. VST3 instruments
manage their own voices; put them in Root or an ordinary group, outside SQRCTL
instrument groups.

The first 16 writable plugin parameters appear as named controls and signal
ports. **Show available parameters** / **Expose parameter** adds more, up to
128 per instance. Values are normalized to 0–1 and accept the usual SQRCTL
parameter edits and wired automation. Parameter changes use the engine's
normal smoothing and are passed to the plugin once per render slice (at most
32 samples). MIDI notes split slices at their scheduled sample positions.

Patch files save the plugin catalog ID, its initial component state when
available, exposed parameter definitions and authored values. Reopening the
patch restores those settings. Unrelated graph edits preserve the running
plugin instance. Failed loads reject the whole edit and keep the previous
patch playing. To replace a plugin, create a new VST3 node and reconnect it.

Choose **Open plugin UI** to stream the running plugin's custom Windows editor
into a browser dialog. Click or drag controls, scroll the wheel, and use the
keyboard after clicking the image. Tab moves between browser controls; Close
ends the editor session. Plugin-requested size changes update the stream, and
the browser scales the image to fit its viewport without changing coordinates.

Alternatively, choose **Open UI in new window** in the plugin properties. This
opens just the plugin image, without a SQRCTL header, buttons or padding, in a
separate browser window with its own connection,
so changing node selection or closing/reloading the patch editor leaves it
running. Closing that window releases the native editor. Allow pop-ups for the
site if your browser blocks it; some browsers may open it as a tab instead.
Only one view of a plugin can be open at once, so close its separate window
before opening the same plugin in the dialog (or vice versa).

For another computer on the LAN, start the host with `--live --bind 0.0.0.0` and
open `http://<server-address>:8080`. Audio continues to play on the native host.
The UI uses full-resolution JPEGs at quality 92, up to 30 fps over the existing
WebSocket (a dedicated connection in a separate window). There is no video
negotiation, TURN service or secure-context requirement. One outstanding frame
(including browser decoding) prevents a
slow connection from building an image backlog. Background tabs request frames
infrequently and release held input.

Editor parameter changes update the shared patch. Exposed parameters use their
normal SQRCTL values; other writable parameters are saved in
`data.parameterValues` without adding ports. Wired automation still controls
connected parameters. Opaque changes such as loading sample files or plugin
presets that bypass parameter notifications are not captured in patch files.

One browser owns each open editor; up to four editors can be open across clients.
Closing the dialog, disconnecting, deleting/replacing the node, or leaving a
session idle for 30 seconds releases the editor. A reconnect requires reopening
it. Pointer movement works without clicking; browser leave/blur events end
hover tracking. Hover and leave notifications use the remote pointer instead
of the host desktop's physical cursor. Input is sent only to the plugin's child window tree, never injected into
the desktop. Frame capture includes only that editor.

## Discovery and CLI

The host scans these directories on the first plugin query/load:

- `%CommonProgramFiles%\VST3`
- `%LOCALAPPDATA%\Programs\Common\VST3`
- Optional semicolon-separated directories in `SQRCTL_VST3_PATH`

```powershell
$env:SQRCTL_VST3_PATH = 'D:\Audio\VST3;C:\MyPlugins'
.\build\native\sqrctl.exe --vst3-list
.\build\native\sqrctl_webserver.exe --live
```

Both single-file `.vst3` modules and Windows bundles with
`Contents/x86_64-win/<bundle-name>.vst3` are supported (architecture-specific
directories are selected for 32-bit/ARM64 hosts). Plugins must match the host's
architecture. Restart the host after installing or moving plugins. IDs include
the installed module path, so patches moved to another machine may need the
same installation path or a replacement node.

Only installed catalog entries can be loaded through JSON. Additional paths
are set by the local operator before startup. Discovery and processing execute
plugin code in the host process: use trusted plugins. Scanning can take time,
and a crashing or hanging plugin can interrupt the host; scanning isolation and
crash recovery are not included.

The CLI also renders VST3 patches offline:

```powershell
.\build\native\sqrctl.exe --patch my-vst3-patch.json --render output.wav --seconds 30
```

Offline rendering currently uses the same VST realtime processing mode as live
playback. Plugins needing a special offline mode are not supported.

## Protocol

`hello.plugins.vst3` advertises availability. The `vst3` type is offered only by
a Windows engine with a renderer; start the server with `--live` or `--capture`.

- `vst3.list` returns `{plugins: [{id, name, module}], errors: [{module, error}]}`.
- `vst3.describe` with `{id}` returns `{id, name, controls, stateHex?, latencySamples}`.
- `hello.plugins.vst3Editor` advertises native editor streaming.
- `vst3.editor.open` with `{nodeId}` returns `{editorId, width, height}` for the
  running node instance. The handle belongs to the requesting engine session.
- `vst3.editor.frame` with `{editorId}` returns `{width, height, image}` where
  `image` is a JPEG data URL, or `null` if requested before the next frame interval.
- `vst3.editor.input` with `{editorId, event}` accepts `pointer.down`,
  `pointer.up`, `pointer.move` (`x`, `y`, `button`: DOM 0/1/2, `modifiers`, optional
  `doubleClick`), `wheel` (`x`, `y`, `delta`: Windows wheel units), `key.down` /
  `key.up` (`character`: UTF-16, `keyCode`: Steinberg virtual code, `modifiers`),
  `pointer.leave` (no coordinates), and `release`. Modifiers are Steinberg
  Shift=1, Alt=2, Ctrl=4, Win/Meta=8. Leaving ends hover without releasing a drag;
  `release` clears hover, held buttons and held keys.
- `vst3.editor.close` with `{editorId}` releases the view and held input.
  These transient methods do not populate the engine's mutation replay cache.
- Create a `vst3` node with `data: {plugin: id, controls, stateHex?}`. Each control
  has `{id, name, default}` (optionally `unit` and `steps`). Its signal input is
  `p<ID>`, e.g. `p7`. Use `parameter.set` / `parameter.schedule` or connect an
  automation output to that input. The audio and MIDI ports are `in`, `midi`, `out`.

`stateHex` is an optional component-state blob, limited to 256 KiB before hex
encoding. The native bridge's usual request-size limit still applies. Plugin
state, catalog lookup and controller calls run on the control thread. Processing
uses preallocated audio/event/parameter storage. Instances are reclaimed on the
control thread after the renderer releases them.

## Current limits and verification

Streaming requires an interactive Windows desktop session. The host keeps a
non-activating editor window outside the desktop work area and captures it with
`PrintWindow`. Editors that rely on unsupported GPU surfaces can appear blank;
use their generic parameters in that case. Separate popup windows, OS file
dialogs, IME composition, clipboard transfer, and cursor-warp-dependent controls
are not streamed. Plugins that open blocking modal dialogs can stall the control
thread until dismissed on the host. Maximum capture size is 4096 × 2160,
8 megapixels, and 3 MiB per encoded JPEG. Plugin capture/encoding runs on the
control thread, separately from audio processing. No GUI code or allocations
are introduced into the audio callback.

There are at most 32 plugin instances. Main input/output buses can be mono or
stereo; mono input averages L/R and mono output duplicates to L/R. Auxiliary
buses are disabled. MIDI note on/off and poly pressure use VST events; CC,
channel pressure and pitch bend use the plugin's `IMidiMapping`, when available.
MIDI output, SysEx, program changes, multichannel/sidechain routing, dynamic bus
changes and latency compensation are not implemented. Latency is reported in
the properties panel. A panic or source disconnection releases all notes on an
affected plugin, including notes from other sources feeding that instance.

Portable render-plan and tiny exports reject configured VST3 nodes explicitly.
Audio files rendered by the native CLI can still be shared normally.

CTest's `vst3` test builds and loads a real test DLL with effect and instrument
classes. It checks discovery, state, stereo DSP, sample-timed notes, MIDI mapping,
parameter smoothing, panic/disconnection, plan retention, reload, rollback and
host callback allocations/frees. This fixture is not installed with the server.
Third-party plugin compatibility should be checked with the plugins you use.

The optional browser check uses a silent, disconnected graph and requires a
working Windows playback device:

```powershell
npm --prefix web run build -- --outDir ../build/vst3-web
npm --prefix web run test:vst3
```

It exercises discovery, plugin selection, actual streamed JPEG pixels, pointer
drags, hover/leave tracking, keyboard input, resizing, separate windows, editor cleanup, saving and
reconnecting against the native live server. Set `SQRCTL_BROWSER` to an installed
Edge/Chromium executable when Playwright's Chromium is not installed.

API references: [Steinberg VST3 interfaces](https://github.com/steinbergmedia/vst3_pluginterfaces),
[audio processing](https://steinbergmedia.github.io/vst3_doc/vstinterfaces/classSteinberg_1_1Vst_1_1IAudioProcessor.html).

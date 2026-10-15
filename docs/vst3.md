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

The browser provides generic parameter controls. Streaming the plugin's custom
native editor, opening native editor windows, and editing opaque state through
that editor are not implemented.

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

It exercises discovery, plugin selection, named parameter editing, saving and
reconnecting against the native live server. Set `SQRCTL_BROWSER` to an installed
Edge/Chromium executable when Playwright's Chromium is not installed.

API references: [Steinberg VST3 interfaces](https://github.com/steinbergmedia/vst3_pluginterfaces),
[audio processing](https://steinbergmedia.github.io/vst3_doc/vstinterfaces/classSteinberg_1_1Vst_1_1IAudioProcessor.html).

# Native HTTP/WebSocket server

The server is part of the root CMake build on Windows and Linux. Its sources
live in `hosts/server`; the former `server-linux` CMake entry point forwards to
that project for compatibility. Both the CLI and server link the same
`sqrctl_core` / `sqrctl_render` targets. No additional networking library is needed.

## Build and run

From the repository root, with CMake 3.24+, a C++20 compiler, and Node/npm:

```sh
# With an activated Emscripten SDK, build the browser renderer first:
emcmake cmake -S . -B build/wasm -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_NATIVE_HOST=OFF
cmake --build build/wasm --target sqrctl_wasm --parallel 4
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_WEB=ON
cmake --build build/native --config Release --parallel 4
ctest --test-dir build/native -C Release --output-on-failure
```

Python 3 is required when both server and tests are enabled. The server TCP
suite uses only Python's standard library. On Windows, the portable tool script
selects the installed SDK's Python automatically:

```powershell
.\scripts\build.ps1 -Target native -Web -Test
.\build\native\sqrctl_webserver.exe --live
```

With a single-configuration Linux build:

```sh
./build/native/sqrctl_webserver --live
```

With Visual Studio's multi-configuration generator, the executable is under
`build/native/Release`. Open **http://127.0.0.1:8080/**. The editor automatically
connects to `/sqrctl` using the server's `/sqrctl.config.json` response.

Without `--live`, every browser runs its own WASM follower. Graph edits and
master BPM are shared; playback, seek, panic, MIDI performance and meters are
local to each browser. With `--live`, the native server handles playback.
Browser audio requires localhost or HTTPS, and starts from a user gesture.

The [sampler editor](../../docs/samples.md) can import WAVs on loopback.
The WebSocket handshake determines the `hello.sampleUpload` capability using
the peer, Host and Origin checks also used by MCP. The editor sends
`sample.upload` with a byte `offset`, lowercase `hex` and boolean `final`.
One session can upload at a time, in chunks of up to 128 KiB before encoding.
The server discards unfinished transfers on disconnect or after 30 seconds
of inactivity. The final response contains the verified sample descriptor.
Imports remain in memory for the server process. The shared document carries
the ID, so browser followers need their own copy of the WAV.

Pass `--sample-root "D:\Samples"` once per directory to enable **Samples →
Scan server** in the [sample library](../../docs/samples.md#sample-library).
The server advertises `hello.sampleLibrary` only with configured roots and
the same loopback checks as uploads. The `library.samples` request accepts
`scan`, `cancel`, `list` and `read` actions. Scanning recursively indexes
WAVs on a background thread, skips symlinks and reuses unchanged entries.
The process keeps a shared in-memory index. Poll `list` until `scanning` is
false, then page through results by item `offset` (up to 64 per response).
For `read`, supply the returned `generation`, `index`, `id` and a byte
`offset`. The server returns up to 128 KiB as hex and rejects stale entries.
Clients cannot supply filesystem paths. Browsing does not register samples
with the renderer.

Add `--osc-port 9000` for [OSC UDP control](../../docs/osc.md) of parameters,
tempo and native transport. The OSC listener defaults to localhost independently
of HTTP `--bind`; `--osc-bind 0.0.0.0` explicitly permits trusted LAN controllers.
Parameter edits are shared with connected editors. Transport requires native
playback (`--live` or `--capture`). OSC is disabled by default and adds no web/WASM
dependency.
For outgoing control, add an `osc.output` node in the editor, configure its
destination, and enable it. Sending requires `--live` or `--capture` but does not
require `--osc-port`; that flag only enables incoming OSC control.

`SQRCTL_BUILD_WEB=ON` runs `npm ci` when the package manifests change, then builds
the editor into `<build-directory>/web`. Dependencies and npm cache are local to
the checkout/build; subsequent builds are incremental. It does not overwrite the
tracked `web/dist` bundle. Node/npm and the initial package download are needed
only for this optional target. Without it, use `--webroot web/dist` or another
existing frontend bundle. The native server builds by default; disable it with
`-DSQRCTL_BUILD_SERVER=OFF`. `SQRCTL_BUILD_NATIVE_HOST=OFF` independently disables
the CLI. `SQRCTL_BUILD_TESTS=OFF` omits tests and their Python requirement.
Emscripten builds automatically exclude the native server.

## Install a relocatable server package

```sh
cmake --install build/native --config Release --prefix build/server-package
```

With `SQRCTL_BUILD_WEB=ON`, this produces:

```text
server-package/
  bin/sqrctl_webserver[.exe]
  share/sqrctl/web/index.html
  share/sqrctl/web/assets/...
  share/sqrctl/web/engine/hosts/wasm/...
  share/sqrctl/web/engine/build/wasm/sqrctl.{mjs,wasm}
```

The executable finds these assets relative to itself, including when launched
from another working directory. Build-tree binaries also find their adjacent
`web` directory. `--webroot` always overrides discovery. The package contains the
editor and browser renderer. WASM development also remains available through
the Vite workflow described in `web/README.md`.

## Options

- `--bind IPv4`: listen address, default `127.0.0.1`. Use `--bind 0.0.0.0` for LAN access.
- `--port N`: HTTP and WebSocket port, default 8080; 0 chooses an available port.
- `--webroot DIR`: directory containing `index.html` and its assets.
- `--mcp`: enable the loopback-only MCP endpoint at `/mcp`; editor assets are optional in this mode.
- `--osc-port N`: enable OSC UDP input; 0 chooses an available port. Editor assets are optional.
- `--osc-bind IPv4`: OSC listen address, default `127.0.0.1`; requires `--osc-port`.
- `--live`: render and play audio on the server. Without audio flags the server
  is control-only; connecting over WebSocket does not stream audio to the browser.
- `--devices`: enumerate miniaudio playback/capture devices without starting a server.
- `--audio-out N`: playback device index; repeat for output fan-out. Implies `--live`.
- `--capture`: capture from the default input, or the selected `--audio-in` devices.
- `--audio-in N`: capture device index; repeat to concatenate stereo inputs.
  Implies capture. Capture-only operation is supported without `--live`.
- `--sample-rate N`: engine/device rate, default 48000.
- `--run-seconds N`: stop cleanly after N seconds, useful for host checks.
- `--help`: show options. Audio index -1 selects the system default.

This is a plain HTTP/WebSocket host for local/trusted networks. Use a reverse
proxy for TLS/authentication when needed. The native server supports engine
preset capture/validation/insertion and the browser's personal preset library.
The optional **server filesystem preset library** remains in the Node bridge
(`web/scripts/ws-bridge.cjs --preset-dir DIR`); this build change does not port
that storage provider into the C++ host.

## MCP access

MCP is included in `sqrctl_webserver` and disabled until `--mcp` is passed:

```sh
./build/native/sqrctl_webserver --mcp
# Add --live for native playback, and --webroot DIR to select editor assets.
```

Connect a client supporting **Streamable HTTP** to `http://127.0.0.1:8080/mcp`.
For clients using the common `mcpServers` JSON configuration shape:

```json
{
  "mcpServers": {
    "sqrctl": { "url": "http://127.0.0.1:8080/mcp" }
  }
}
```

The native host is the integration point because it already owns the shared
engine and serializes control operations. MCP tools submit through that same
engine, use its atomic validation/compilation, reconcile native MIDI bindings,
and publish edits to subscribed WebSocket editors. No additional process,
package installation, or audio-thread JSON handling is needed. The CLI, WASM,
render library and Node development bridge do not include this endpoint.
If editor assets are absent, `--mcp` still starts the server; static paths return
404 while MCP and WebSocket control remain available.

| Tools | Purpose |
| --- | --- |
| `sqrctl_hello`, `sqrctl_types` | Capabilities, audio availability, limits, node types and ports |
| `sqrctl_snapshot`, `sqrctl_status`, `sqrctl_plan` | Shared patch, playback state and compilation diagnostics |
| `sqrctl_transaction` | Atomic graph, parameter, sequencing data and metadata edits |
| `sqrctl_document_load` | Replace the shared patch with a supplied snapshot |
| `sqrctl_transport` | Native play, stop, panic and seek |
| `sqrctl_preset_capture`, `sqrctl_preset_validate`, `sqrctl_preset_instantiate` | Capture, inspect and insert inline preset packages |

Start with `sqrctl_types` and `sqrctl_snapshot`. Tool discovery includes argument
schemas, descriptions and read-only/destructive annotations. Edits affect the
same patch as the editor. Pass the snapshot's decimal-string `revision` as
`expectedRevision` to transactions, document replacement and preset insertion;
stale revisions fail without changing the patch. After an uncertain network
failure, re-read the snapshot before retrying a mutation. Tool results contain
JSON text and equivalent `structuredContent`, both wrapped in `{ "result": ... }`.
Engine validation failures return `isError: true` with the engine error code and
message; protocol errors use JSON-RPC errors.

For example, after initialization, set the tempo with:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "sqrctl_transaction",
    "arguments": {
      "operations": [
        { "op": "parameter.set", "nodeId": "master", "portId": "bpm", "values": [137] }
      ]
    }
  }
}
```

Playback requires `hello.audio.live` (`--live` or `--capture`). A control-only
server shares edits with browser WASM followers, whose playback stays local;
MCP transport commands cannot start those browsers. MCP does not expose shell
commands, filesystem reads/writes, hardware device ownership, live MIDI notes,
subscriptions, resources, prompts or audio streaming.

The endpoint uses the JSON-response form of the official
[Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports),
with `initialize`, `notifications/initialized`, `ping`, `tools/list` and
`tools/call`. Protocol versions `2025-11-25` and `2025-06-18` are
supported; initialization negotiates a supported version. It is stateless:
there is no `MCP-Session-Id`, persistent engine session, resumability or SSE
stream. Notifications receive HTTP 202 with an empty body; GET and DELETE
receive 405. Send JSON POST bodies with `Content-Type: application/json`,
`Accept: application/json, text/event-stream`, `Content-Length`, and the
negotiated `MCP-Protocol-Version`. Requests are limited to 1 MiB and 64 levels of
JSON nesting, including inline documents/presets. Chunked request bodies and
`Expect: 100-continue` are unsupported. Older protocols with JSON-RPC batching
and the legacy HTTP+SSE transport are not implemented.

MCP accepts only IPv4 loopback peers, even with `--bind 0.0.0.0`. Host must be
`localhost` or `127.0.0.1` with the actual listening port. If Origin is present,
it must be the HTTP origin of one of those addresses at that port; invalid
origins receive 403. There is no remote authentication or permissive CORS.
Local processes can control the patch when enabled. Do not forward `/mcp`
through a public reverse proxy; remote MCP would require an authenticated
deployment design. The existing editor routes retain their LAN behavior.

## VST3 plugins (Windows)

Windows live servers also support [VST3 plugin nodes](../../docs/vst3.md), with
plugin discovery and parameter controls in the browser. **Open plugin UI** streams
the custom native editor at up to 30 fps with mouse and keyboard control. The
full-resolution JPEG stream favors image quality on a LAN. Build the updated web
editor to use it; see the VST3 guide for capture and popup-window limitations.

## Native MIDI

Live/capture servers advertise `hello.result.midi.native`. The editor's MIDI
input and output nodes can select devices connected to the server, alongside
the separate browser-local device list. Windows uses WinMM and Linux uses ALSA
through the vendored RtMidi 6.0.0 adapter. Install `libasound2-dev` before CMake
configuration on Debian/Ubuntu; otherwise the server builds with native MIDI
unavailable. `-DSQRCTL_NATIVE_MIDI=OFF` explicitly disables this adapter.
Control-only servers do not open MIDI hardware. WASM does not link RtMidi.

`device.list` returns `{ devices: [{ id, name, direction, provider: "native" }] }`.
Pass the returned ID as `deviceKey`, an existing endpoint `nodeId`, `direction`,
and `provider: "native"` to `device.register`. Optional `takeOver: true` explicitly
replaces another session's endpoint binding. The host verifies device identity
again before opening it; callers cannot supply an arbitrary hardware path.

The host buffers input on the driver callback and submits it from the control
loop; output events are sent from that loop too. Device switching, deletion,
document reload, unplug and session disconnect close hardware and release notes.
One physical port can belong to one node at a time; input/output directions are
independent. MIDI endpoints preserve their names and wires after release.
Native bindings belong to the WebSocket session that selected them, so a page
reload releases them and the new page can connect again.

## Event loop and lifetime

`eventloop.cpp` uses epoll on Linux, Winsock `WSAPoll` on Windows, and POSIX poll
on other Unix systems. Platform headers, socket types, close/error/nonblocking
operations stay inside the host. Windows sockets retain their full `SOCKET`
width. The HTTP/WebSocket parser and engine bridge are shared.

The main thread owns every socket and all engine control operations. Audio runs
on miniaudio's callback threads, with one clock device driving the renderer;
additional devices retain the existing capture/playback satellite behavior.
There is no worker thread started from a constructor. Closed clients invalidate
their event registration immediately and are deleted after dispatch completes.
Closing a WebSocket calls `sqr_disconnect_session`, releasing its subscriptions
and MIDI ownership. Shutdown stops audio before destroying the engine.

Writes queue partial sends, including snapshots larger than 128 KiB; an 8 MiB
per-client queue limit disconnects stalled clients. Incoming WebSocket messages
are limited to 1 MiB. Fragmented frames, multiple frames in one TCP packet,
interleaved ping/pong, and handshake-plus-first-message packets are supported.
HTTP paths are resolved within the webroot on both platforms.

See the platform APIs: [WSAPoll](https://learn.microsoft.com/en-us/windows/win32/api/winsock2/nf-winsock2-wsapoll)
and [epoll](https://man7.org/linux/man-pages/man7/epoll.7.html).

## Integration checks

`ctest` runs `tests/webserver.py` against the compiled executable: HTTP files,
HEAD/empty files, path containment, large transfers, WebSocket framing,
cross-client edits, MIDI release on disconnect, reconnect and shutdown.
`tests/mcp.py` additionally checks MCP negotiation and errors, tool schemas,
cross-transport edits, rollback/revision conflicts, presets, large fragmented
POSTs and pipelining, framing limits, and Host/Origin validation. Both suites
run under CTest when the server and tests are enabled, including in native CI.

For a production-editor browser check after building with `SQRCTL_BUILD_WEB=ON`:

```sh
npx --prefix web playwright install chromium
npm --prefix web run test:server
```

Pass executable/webroot paths directly to
`node web/scripts/native-server-browser-test.cjs <executable> <webroot>` for
other build directories or Visual Studio. `SQRCTL_BROWSER` can select an installed
Chromium/Edge. CI builds and tests the native server on both Windows and Linux.

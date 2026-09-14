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

For a production-editor browser check after building with `SQRCTL_BUILD_WEB=ON`:

```sh
npx --prefix web playwright install chromium
npm --prefix web run test:server
```

Pass executable/webroot paths directly to
`node web/scripts/native-server-browser-test.cjs <executable> <webroot>` for
other build directories or Visual Studio. `SQRCTL_BROWSER` can select an installed
Chromium/Edge. CI builds and tests the native server on both Windows and Linux.

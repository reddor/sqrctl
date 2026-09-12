# SQRCTL server (Linux)

A native HTTP + WebSocket server that **serves the web editor** and **bridges
each WebSocket connection to a SQRCTL engine session**. This is the remote /
multiplayer counterpart to the in-page WASM engine: the editor is
transport-agnostic, so the exact same UI talks to this server over WebSocket.

No SSL. The `webserver-example` code was stripped down to compile and run
standalone — the socket base is a plain (non-SSL) epoll socket, and the heavy
`bondix`/OpenSSL dependencies were replaced with minimal self-contained headers.

## Layout

```
server-linux/
  main.cpp          server + bridge wiring (listener, poll tick, signal handling)
  httpserver.cpp/.h HTTP + WebSocket framing (SSL stripped)
  epollthread.cpp/.h epoll thread model (from the reference project)
  epollsocket.h     minimal non-SSL socket base (EpollWebServerSocket / listener)
  httprequest.h     HTTP request/response parsing
  sqrctl_bridge.h   WebSocket <-> SQRCTL engine bridge (one session per client)
  serveraudio.h/.cpp local audio I/O (miniaudio, --live / --capture)
  utilities.h       getMicroseconds / url (minimal, no OpenSSL)
  mainconfig.h/.cpp GLOBALFLAG (minimal)
  loguru.hpp        tiny LOG_S shim
  tinysha1.h        SHA1 for the WebSocket handshake
  debug_log.h       pointer debug logging (no-op unless DEBUG_LOGGER)
  CMakeLists.txt    builds the SQRCTL core + this server
```

## Build

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
```

This compiles the SQRCTL core (`src/`, `include/`, `third_party/`) as a static
library and links `sqrctl_webserver` against it.

## Run

```sh
./build/sqrctl_webserver --port 8080 --webroot ../web/dist
```

- `--webroot` — directory to serve the built editor from (GET `/` → `index.html`).
  Build the editor first: `cd ../web && npm run build`.
- `--port` — listen port (default 8080).

### Local audio (server renders + plays, optional capture)

```sh
./build/sqrctl_webserver --live --audio-out 0 --webroot ../web/dist
```

- `--live` — create the engine with `render = 1` and open a miniaudio playback
  device, so the **server renders and plays the audio locally** (instead of the
  client's in-page WASM engine). Use `--devices` to list audio devices and pick a
  device with `--audio-out N` (omit for the system default). `--sample-rate N`
  sets the rate (default 48000); the engine and the device use the same rate.
- `--audio-out N` (repeatable) — play back on one or more devices (output
  fan-out). Additional `--audio-out` values are playback satellites that read the
  same rendered output, so the audio is played on several devices at once.
- `--capture` — also capture input and feed it into the engine's audio input.
  The clock device becomes duplex (capture + playback). Use `--audio-in N` to
  select the capture device.
- `--audio-in N` (repeatable) — capture one or more input devices. Each adds two
  (stereo) channels; the channels are concatenated into the engine's audio
  input. The first is the clock's capture; the rest are satellites. Example:
  `--live --capture --audio-in 0 --audio-in 3` captures two devices (4 input
  channels) and plays back.
- Without `--live` (and without `--capture`) the server stays control-only and
  audio is produced by the clients, exactly as before.

`--devices` lists audio devices without starting the server (same JSON shape as
the native host).

Open the editor at `http://<host>:<port>/`. It auto-detects that the local
WASM engine is unavailable and connects to this server's WebSocket
(`ws(s)://<host>/sqrctl`), or set an explicit endpoint via
`?wsUrl=` / `window.SQRCTL_CONFIG` / `/sqrctl.config.json`.

## How it works

- One engine, shared by all clients. Each WebSocket client gets its own engine
  **session**; the editor's JSON requests are submitted to that session and its
  responses/events flow back over the same socket.
- `SqrctlBridge::pollAll()` drains every client's outbox. It runs after any
  submit **and** on a periodic tick (`ServerThread::threadTick`), so
  subscription events caused by one editor reach all others — the engine's
  relay/replication does the convergence, the bridge just pumps it.
- **Control-only (default):** the engine runs `render = 0`; audio is produced by
  the clients' in-page WASM engine.
- **Live (with `--live` / `--capture`):** the engine runs `render = 1` and
  `ServerAudio` owns the audio devices whose callbacks render the shared
  engine's output locally and (optionally) feed captured input back into it. The
  epoll thread is the control producer (`sqr_poll`/`service`); the audio
  callback is the single audio consumer (`sqr_process_io`). The engine's
  renderer is designed for exactly one control producer plus one audio consumer
  (atomics for plan hand-off, an SPSC queue for events), so the two threads
  share it safely — the same model as the native host.
- miniaudio delivers an *interleaved* buffer; the renderer is *planar*, so
  `ServerAudio` de-interleaves input into a fixed shared buffer and interleaves
  the rendered planar output back into the device buffer. Because miniaudio fires
  the data callback with a consistent frame count (the default
  `noFixedSizedCallback = false`), the shared buffers are laid out planar with
  stride equal to the period, matching `sqr_process_io`'s `buffer + c*frames` with
  no per-callback allocation.
- **Capture and multiple input devices:** one device is the "clock" (the single
  audio consumer that renders). If it captures, it is the first `--audio-in`
  device and becomes duplex; extra `--audio-in` devices are capture-only
  satellites whose callbacks only write their samples into the shared input
  buffer. Each capture device contributes two (stereo) channels, concatenated
  into the engine's audio input.
- **Multiple output devices (fan-out):** extra `--audio-out` devices are playback
  satellites whose callbacks only read the shared output buffer and play it, so
  the same rendered audio is played on several devices at once. The clock (and
  the playback satellites) read the shared output the clock's render wrote.
- The shared input/output buffers are mutex-guarded because several device
  callbacks run on separate miniaudio threads.
- **Backward compatible:** without `--live`/`--capture` the server stays
  control-only (`render = 0`) and audio is produced by the clients.

## Verified

- Compiles (CMake and direct `g++`).
- Serves the editor (static files) and upgrades WebSocket handshakes.
- Bridges `hello` / `types` / `transaction` / `snapshot` to the engine.
- Cross-client propagation: one editor's edit reaches a subscribed editor.
- The full editor → server → engine round-trip renders and edits with no
  console errors.
- `--devices` enumerates audio devices.
- `--live` opens a miniaudio playback device and runs the audio callback
  (rendering the engine's output) without crashing, then tears the device down
  cleanly on signal.
- `--capture` opens a duplex device (capture + playback) and a capture-only
  device runs without crashing; multiple `--audio-in` devices are concatenated
  into the engine's input and run without crashing.
- Multiple `--audio-out` devices fan the rendered output out to several playback
  devices without crashing, including combined with `--capture` and multiple
  `--audio-in`.
- AddressSanitizer/UBSan (Debug build) run the concurrent multi-device callback
  path (2 capture + 2 playback) with no heap-buffer-overflow and no undefined
  behavior; the only reports are LeakSanitizer leaks inside miniaudio/
  PulseAudio's own context teardown.
- Control-only (no `--live`) still starts with no audio device opened.

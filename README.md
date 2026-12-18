# SQRCTL core

SQRCTL core is a headless C++20 audio engine for modular synthesis, sampling
and sequencing. It compiles a patch graph into a render plan for native
hosts or WebAssembly. The [control protocol](docs/engine.md#control-protocol)
handles JSON requests outside the real-time audio callback.

## Native build

On Windows or Linux, install CMake 3.24 or newer and a C++20 toolchain.
The host tests require Python 3. Run these commands from the repository root.

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native --config Release --parallel 4
ctest --test-dir build/native -C Release --output-on-failure
```

The default build includes the `sqrctl_core` and `sqrctl_render` libraries,
the `sqrctl` CLI, `sqrctl_webserver` and `sqrctl_export`. Run each executable
with `--help` for its runtime options.

On Windows, you can also run `.\scripts\bootstrap.ps1` to install the toolchain
in `.tools`, then `.\scripts\build.ps1 -Target native -Test` to build and test.
Add `-Web` to build the browser engine and editor as well.

## WebAssembly and web editor

Activate the Emscripten SDK and install Node.js. Build the browser engine
in `build/wasm` so the [web editor](web/README.md) can bundle the resulting
`sqrctl.mjs` and `sqrctl.wasm` files.

```sh
emcmake cmake -S . -B build/wasm -DCMAKE_BUILD_TYPE=Release
cmake --build build/wasm --parallel 4
ctest --test-dir build/wasm --output-on-failure
```

To package the editor with the [native server](hosts/server/README.md#options),
enable the web target in the native build. CMake runs `npm ci` and `npm run build`.

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_WEB=ON
cmake --build build/native --config Release --parallel 4
cmake --install build/native --config Release --prefix build/server-package
```

Run `sqrctl_webserver` from `build/server-package/bin` and open
<http://127.0.0.1:8080/>. Each browser renders audio locally by default.
Pass `--live` to render on the server.

## CMake options

Set options at configure time with `-DNAME=ON` or `-DNAME=OFF`.
Emscripten builds automatically exclude the native CLI, server and exporter.

| Option | Default | Effect |
| --- | --- | --- |
| `SQRCTL_BUILD_NATIVE_HOST` | ON | Build the CLI for live audio and offline WAV rendering. |
| `SQRCTL_BUILD_SERVER` | ON | Build the HTTP/WebSocket server. |
| `SQRCTL_BUILD_EXPORTER` | ON | Build the [standalone player exporter](docs/tiny-export.md). |
| `SQRCTL_NATIVE_MIDI` | ON | Enable server MIDI via WinMM on Windows or ALSA on Linux (requires ALSA development headers). |
| `SQRCTL_VST3` | ON | Enable [VST3 hosting](docs/vst3.md) on Windows. |
| `SQRCTL_BUILD_WEB` | OFF | Build the editor with npm and stage it in the build directory. |
| `SQRCTL_BUILD_TESTS` | ON | Build tests and benchmarks. |
| `SQRCTL_SANITIZE` | OFF | Enable AddressSanitizer and UndefinedBehaviorSanitizer for non-MSVC native builds. |

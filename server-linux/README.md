# Server build moved

The native HTTP/WebSocket server now builds from the **root CMake project** on
both Windows and Linux. Source code lives in [`hosts/server`](../hosts/server/README.md).

From the repository root:

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release -DSQRCTL_BUILD_WEB=ON
cmake --build build/native --config Release --parallel 4
```

Run `build/native/sqrctl_webserver` (or `.exe` on Windows) and open
http://127.0.0.1:8080/. Add `--live` for server audio and `--bind 0.0.0.0` for
LAN access. Visual Studio places the executable under `build/native/Release`.

The CMakeLists in this directory remains a compatibility wrapper for existing
`cmake -S server-linux ...` invocations. It delegates to the root project rather
than maintaining a second engine source list.

param([switch]$Test, [string]$Toolchain)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$root = Split-Path $PSScriptRoot -Parent
Push-Location $root
try {
    # Emscripten's Python entry point avoids a dependency on the optional Windows
    # launcher executables. This uses the same sources and flags as CMake.
    New-Item -ItemType Directory -Force -Path build/wasm | Out-Null
    $compiler = $env:EMSDK_PYTHON
    $driver = "$root\.tools\emsdk\upstream\emscripten\em++.py"
    $env:EM_CONFIG = "$root\.tools\emsdk\.emscripten"
    $env:EM_CACHE = "$root\.tools\emsdk\upstream\emscripten\cache"
    if ($Toolchain) {
        $prefix = (Resolve-Path -LiteralPath $Toolchain).Path.Replace('\','/')
        $config = Join-Path $root '.tools/emscripten-host-config'
        $cache = (Join-Path $root '.tools/host-wasm-cache').Replace('\','/')
        $configLines = @(
            ('LLVM_ROOT = ' + (ConvertTo-Json "$prefix/llvm" -Compress)),
            ('BINARYEN_ROOT = ' + (ConvertTo-Json "$prefix/binaryen" -Compress)),
            ('NODE_JS = ' + (ConvertTo-Json "$prefix/node/node.exe" -Compress)),
            ('CACHE = ' + (ConvertTo-Json $cache -Compress)),
            'FROZEN_CACHE = False'
        )
        Set-Content -LiteralPath $config -Value $configLines
        $env:EM_CONFIG = $config
        $env:EM_CACHE = $cache
        $compiler = "$prefix/python/python.exe"
        $env:EMSDK_PYTHON = $compiler
        $driver = "$prefix/emscripten/em++.py"
        # Reuse the installed toolchain's matching prebuilt system libraries.
        $cacheStamp = Join-Path $cache 'toolchain-source.txt'
        if (!(Test-Path -LiteralPath $cacheStamp) -or (Get-Content -LiteralPath $cacheStamp -Raw).Trim() -ne $prefix) {
            New-Item -ItemType Directory -Force -Path "$cache/sysroot" | Out-Null
            Copy-Item -LiteralPath "$prefix/emscripten/cache/sysroot/lib" -Destination "$cache/sysroot" -Recurse -Force
            Set-Content -LiteralPath $cacheStamp -Value $prefix
        }
    }
    $sources = @('src/render.cpp','src/plan_codec.cpp','src/layout.cpp','src/monitor.cpp','src/osc_render.cpp','src/model.cpp','src/compiler.cpp','src/preset.cpp','src/engine.cpp','src/native_plugins_stub.cpp','src/c_api.cpp','src/sample.cpp')
    $compileOptions = @('-std=c++20','-O2','-fexceptions','-Iinclude','-Ithird_party')
    $common = $compileOptions + @('-sDISABLE_EXCEPTION_CATCHING=0','-sSTACK_SIZE=1048576')
    # Rebuild shared objects once for the library, behavior tests and benchmark.
    $objects = @()
    foreach ($source in $sources) {
        $object = 'build/wasm/' + [IO.Path]::GetFileNameWithoutExtension($source) + '.o'
        & $compiler $driver $source @compileOptions -c -o $object
        if ($LASTEXITCODE) { throw "WASM compilation failed: $source" }
        $objects += $object
    }
    $header = Get-Content include/sqrctl/c_api.h -Raw
    $exports = @([regex]::Matches($header,'\b(sqr_\w+)\s*\(') | ForEach-Object { '_' + $_.Groups[1].Value }) + @('_malloc','_free')
    $exportJson = ConvertTo-Json -InputObject $exports -Compress
    & $compiler $driver @objects @common --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 '-sENVIRONMENT=web,worker,node' -sALLOW_MEMORY_GROWTH=0 -sINITIAL_MEMORY=134217728 -sABORTING_MALLOC=0 "-sEXPORTED_FUNCTIONS=$exportJson" '-sEXPORTED_RUNTIME_METHODS=["UTF8ToString","stringToUTF8","lengthBytesUTF8","HEAPU8","HEAPF32"]' -o build/wasm/sqrctl.mjs
    if ($LASTEXITCODE) { throw 'WASM library build failed' }
    & $compiler $driver @objects tests/tests.cpp @common -sENVIRONMENT=node -sALLOW_MEMORY_GROWTH=1 -o build/wasm/sqrctl_tests.js
    if ($LASTEXITCODE) { throw 'WASM test build failed' }
    & $compiler $driver @objects tests/benchmark.cpp @common -sENVIRONMENT=node -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -o build/wasm/sqrctl_benchmark.js
    if ($LASTEXITCODE) { throw 'WASM benchmark build failed' }
    if ($Test) {
        node build/wasm/sqrctl_tests.js
        if ($LASTEXITCODE) { throw 'WASM tests failed' }
        node build/wasm/sqrctl_benchmark.js 32 8 0.01
        if ($LASTEXITCODE) { throw 'WASM instrument capacity failed' }
        node build/wasm/sqrctl_benchmark.js --modulated 32 8 0.01
        if ($LASTEXITCODE) { throw 'WASM modulated instrument capacity failed' }
        node build/wasm/sqrctl_benchmark.js --patch examples/track.json 32
        if ($LASTEXITCODE) { throw 'WASM automated track failed' }
    }
} finally { Pop-Location }

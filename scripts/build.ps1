param([ValidateSet('native','wasm','all')][string]$Target = 'all', [switch]$Test, [switch]$Web, [string]$WasmToolchain)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$root = Split-Path $PSScriptRoot -Parent
Push-Location $root
try {
    # Production web bundles include the browser renderer, also for control-only servers.
    if ($Target -in @('wasm','all') -or $Web) {
        & "$PSScriptRoot\build-wasm.ps1" -Test:$Test -Toolchain $WasmToolchain
    }
    if ($Target -in @('native','all')) {
        $webOption = if ($Web) { 'ON' } else { 'OFF' }
        cmake -S . -B build/native -G Ninja -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DCMAKE_BUILD_TYPE=RelWithDebInfo "-DSQRCTL_BUILD_WEB=$webOption"
        if ($LASTEXITCODE) { throw 'Native configure failed' }
        cmake --build build/native -j 4
        if ($LASTEXITCODE) { throw 'Native build failed' }
        if ($Test) { ctest --test-dir build/native --output-on-failure; if ($LASTEXITCODE) { throw 'Native tests failed' } }
    }
} finally { Pop-Location }

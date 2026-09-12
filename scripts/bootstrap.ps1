param([switch]$SkipWasm)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$toolDir = Join-Path $root '.tools'
New-Item -ItemType Directory -Force -Path $toolDir | Out-Null
function Get-Archive($name, $url, $hash, $destination) {
    if (Test-Path -LiteralPath $destination) { return }
    $archive = Join-Path $toolDir $name
    Invoke-WebRequest -Uri $url -OutFile $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash) { throw "Checksum mismatch: $name" }
    Expand-Archive -LiteralPath $archive -DestinationPath $toolDir -Force
}
Get-Archive 'llvm.zip' 'https://github.com/mstorsjo/llvm-mingw/releases/download/20260908/llvm-mingw-20260908-ucrt-x86_64.zip' '1bcf74d06b724aeecaa6412ca85f5b26fb1da770e7cdcefa9263c9c5c3ad34b6' (Join-Path $toolDir 'llvm-mingw-20260908-ucrt-x86_64')
Get-Archive 'cmake.zip' 'https://github.com/Kitware/CMake/releases/download/v4.4.3/cmake-4.4.3-windows-x86_64.zip' '4d52ebab7193a698651639ed80d8d04fd903358843572cf44c7fd234cb7c26ab' (Join-Path $toolDir 'cmake-4.4.3-windows-x86_64')
Get-Archive 'ninja.zip' 'https://github.com/ninja-build/ninja/releases/download/v1.13.2/ninja-win.zip' '07fc8261b42b20e71d1720b39068c2e14ffcee6396b76fb7a795fb460b78dc65' (Join-Path $toolDir 'ninja.exe')
if (!$SkipWasm) {
    $sdk = Join-Path $toolDir 'emsdk'
    if (!(Test-Path -LiteralPath $sdk)) {
        git clone --depth 1 https://github.com/emscripten-core/emsdk.git $sdk
        if ($LASTEXITCODE) { throw 'emsdk clone failed' }
    }
    & (Join-Path $sdk 'emsdk.bat') install 4.0.23
    if ($LASTEXITCODE) { throw 'emsdk installation failed' }
    & (Join-Path $sdk 'emsdk.bat') activate 4.0.23
    if ($LASTEXITCODE) { throw 'emsdk activation failed' }
}
Write-Output 'Portable tools ready in .tools (no system installation).'

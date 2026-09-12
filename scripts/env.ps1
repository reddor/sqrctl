$taskRoot = Split-Path $PSScriptRoot -Parent
$taskTools = Join-Path $taskRoot '.tools'
$env:PATH = "$taskTools\cmake-4.4.3-windows-x86_64\bin;$taskTools\llvm-mingw-20260908-ucrt-x86_64\bin;$taskTools;$env:PATH"
if (Test-Path -LiteralPath "$taskTools\emsdk\python\3.13.3_64bit\python.exe") {
    $env:EMSDK_PYTHON = "$taskTools\emsdk\python\3.13.3_64bit\python.exe"
}

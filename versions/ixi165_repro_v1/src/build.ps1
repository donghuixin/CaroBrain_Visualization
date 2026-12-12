param([string]$Compiler='C:\Strawberry\c\bin\g++.exe',[string]$Name='bridge_rebuild.dll')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root 'tools'
if ($Name -notmatch '^[a-zA-Z0-9_-]+[.]dll$') {throw 'Use a new DLL filename'}
$out = Join-Path $tools $Name
if (Test-Path -LiteralPath $out) {throw "File exists. Choose a new -Name. $out"}
$oldPath, $oldTemp, $oldTmp = $env:Path, $env:TEMP, $env:TMP
try {
    $env:Path = "$(Split-Path -Parent $Compiler);$env:SystemRoot\System32;$env:SystemRoot"
    $env:TEMP = $tools
    $env:TMP = $tools
    & $Compiler -pipe -std=c++17 -O3 -march=native -fno-math-errno -ffp-contract=off -shared -static -static-libgcc -static-libstdc++ (Join-Path $PSScriptRoot 'solver.cpp') -o $out
    if ($LASTEXITCODE -ne 0) {throw "Build failed $LASTEXITCODE"}
    Get-FileHash -LiteralPath $out
} finally {
    $env:Path, $env:TEMP, $env:TMP = $oldPath, $oldTemp, $oldTmp
}

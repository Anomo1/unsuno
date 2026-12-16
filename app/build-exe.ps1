# Builds dist/unSuno.exe at lowest priority so the PC stays usable. Run: powershell -File app/build-exe.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
node build.mjs; if ($LASTEXITCODE) { exit 1 }
if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = if (Test-Path D:/UnsunoLab) { 'D:/UnsunoLab/target' } else { "$PSScriptRoot/src-tauri/target" } }
# keep the builder's folder names out of the program
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$env:USERPROFILE=home$([char]31)--remap-path-prefix=$PSScriptRoot=app"
(Get-Item src-tauri/build.rs).LastWriteTime = Get-Date
$verb = if ($args[0] -eq 'test') { 'test' } else { 'build' }
$p = Start-Process cargo -ArgumentList (@($verb) + @('--release','-j','3','--features','tauri/custom-protocol','--manifest-path','src-tauri/Cargo.toml')) -NoNewWindow -PassThru
$null = $p.Handle; $p.PriorityClass = 'Idle'; $p.WaitForExit(); if ($p.ExitCode) { exit 1 }
if ($verb -eq 'build') { Copy-Item "$env:CARGO_TARGET_DIR/release/unSuno.exe" ../dist/unSuno.exe -Force }

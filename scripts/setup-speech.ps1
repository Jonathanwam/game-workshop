# Downloads on-device speech recognition for Game Workshop (whisper.cpp + English models).
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\setup-speech.ps1 [-Target <folder>] [-Small]
# Default target: %APPDATA%\Game Workshop\speech  (the packaged app looks there by default)
param(
  [string]$Target = (Join-Path $env:APPDATA 'Game Workshop\speech'),
  [switch]$Small
)
$ErrorActionPreference = 'Stop'
$release = 'b5907'
$bin = Join-Path $Target 'bin'
$models = Join-Path $Target 'models'
New-Item -ItemType Directory -Force $bin, $models | Out-Null

$zip = Join-Path $Target 'whisper-bin-x64.zip'
Write-Host "Downloading whisper.cpp $release ..."
Invoke-WebRequest "https://github.com/ggml-org/whisper.cpp/releases/download/$release/whisper-bin-x64.zip" -OutFile $zip
Expand-Archive $zip -DestinationPath $bin -Force
Remove-Item $zip

$list = @('base.en')
if ($Small) { $list += 'small.en' }
foreach ($m in $list) {
  $file = Join-Path $models "ggml-$m.bin"
  if (-not (Test-Path $file)) {
    Write-Host "Downloading model $m ..."
    Invoke-WebRequest "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$m.bin" -OutFile $file
  }
}
Write-Host "Done. Speech files are in $Target"

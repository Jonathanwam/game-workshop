# Downloads on-device speech for Game Workshop: whisper.cpp + English models (listening) and the
# Kokoro natural voice (speaking).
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
# Kokoro natural voice (sherpa-onnx kokoro-en-v0_19, Apache-2.0). sherpa-onnx-node runs it in the app.
$tts = Join-Path $Target 'tts'
New-Item -ItemType Directory -Force $tts | Out-Null
if (-not (Test-Path (Join-Path $tts 'kokoro-en-v0_19\model.onnx'))) {
  Write-Host "Downloading the Kokoro voice (about 320 MB) ..."
  $k = Join-Path $tts 'kokoro.tar.bz2'
  Invoke-WebRequest "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2" -OutFile $k
  tar -xjf $k -C $tts
  Remove-Item $k
}
Write-Host "Done. Speech files are in $Target"

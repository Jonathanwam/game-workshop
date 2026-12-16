# Stack and Windows prerequisites

Recorded in Phase 0 (2026-11-24) on the development PC: Windows 11 Home 10.0.26200, AMD Ryzen 5 3600,
32 GB RAM, RTX 3060 Ti.

## Pinned versions

| Piece | Version | Notes |
| --- | --- | --- |
| Node.js (dev) | 24.16.0 | Build scripts only. The app runs on Electron's bundled Node. |
| npm | 11.13.0 | npm 11 skips dependency install scripts, so `postinstall` runs Electron's download. |
| Electron | 45.5.0 (Chromium 156, Node 24.22.3) | Bundled renderer; `node:sqlite` (SQLite 3.54.1) is built in, so there is no native DB module. |
| Three.js | 0.187.0 | Pinned copy shipped in `out/vendor/three`; the only engine games may import. |
| esbuild | 0.28.2 | App build and the trusted game build recipe. |
| Vite / React | 8.3.8 / 19.3.1 | Workshop UI. |
| TypeScript | 7.0.2 | Type checking only (`npm run typecheck`). |
| Vitest | 5.1.1 | Unit tests. |
| @anthropic-ai/sdk | 1.14.0 | Dialogue (Messages API, structured outputs). |
| @anthropic-ai/claude-agent-sdk | 0.3.332 | Game authoring (bundles `claude.exe`, ~385 MB). |
| openai | 7.64.0 | Optional backend (Responses API). |
| zod | 4.6.7 | Contract validation everywhere. |
| whisper.cpp | release b5907, `whisper-bin-x64` | On-device STT; models ggml-base.en (148 MB) and ggml-small.en (488 MB). |
| sherpa-onnx-node | 1.13.8 (pinned with its win-x64 package) | Local Kokoro TTS (kokoro-en-v0_19, fp32, 11 voices) in the "Game Workshop Voice" utility process. 1.13.x is used because 2.x dropped the built-in espeak phonemizer this model needs. |
| Windows helpers | C# 5 via .NET Framework 4.x `csc.exe` | `GameWorkshopBuildSupervisor.exe` (Job Object) and `GameWorkshopSpeech.exe` (SAPI voices). |
| Blender (optional) | 5.1 | Detected at `C:\Program Files\Blender Foundation\Blender 5.1\blender.exe`. |

## Choices

- **Electron + React + Vite + TypeScript**, as the plan suggests. No existing repository conventions applied (fresh repo).
- **Storage**: SQLite through `node:sqlite` in the main process (WAL, `synchronous=FULL`), immutable version folders on disk (read-only files), atomic pointer flip in one transaction.
- **Game isolation**: each game runs in a sandboxed `WebContentsView` (play) or hidden `BrowserWindow` (verification) on its own non-persistent session, served from `gwgame://<random-key>/` with a strict CSP; all http(s)/ws/file requests are cancelled, every permission is denied, navigation and pop-ups are blocked. A minimal preload exposes only `gwHost.post/onMessage`. The host validates sender frame, instance token, and schema of every message.
- **Worker supervision**: builds run in an Electron utility process ("Game Workshop Build Worker"). The host assigns it to the supervisor's kill-on-close Job Object and only then sends `start`, so every descendant (Claude Agent SDK `claude.exe`, esbuild, Blender) is inside the job. Ending `GameWorkshopBuildSupervisor.exe` in Task Manager terminates the whole tree; the host marks the job interrupted and offers a clean retry.
- **Credentials**: Windows DPAPI through Electron `safeStorage` (`secrets.json` holds only ciphertext). Keys are passed in memory to the provider client (main process) or to the worker over the utility-process message port; only the Agent SDK subprocess receives the Anthropic key in its environment, and its built-in tools are disabled. Build tools get a minimal environment.
- **Authoring tools**: no shell. The agent can list/read/write/edit files inside the job workspace (with canonical path checks), run the trusted build recipe, ask the host to test the build, report progress, run the vetted Blender prop recipe (JSON parameters only), and finish.
- **Speech**: whisper.cpp `whisper-server` kept warm on 127.0.0.1 (fallback `whisper-cli`, then the Windows recognizer); TTS through the local Kokoro neural voice (sherpa-onnx, about 0.65-1x real time on this CPU, spoken sentence by sentence so the first sentence starts while the rest is generated), with installed SAPI voices as the fallback. The int8 Kokoro model was measured slower (~1.9-3x real time) on this Zen 2 CPU, so the fp32 model is used. Raw audio exists only in memory or a temp file deleted right after transcription.
- **Dialogue**: Claude Messages API with structured outputs (`output_config.format`, effort `low`) because Opus 5.5 rejects forced tool choice. The host re-validates every turn (zod schema, length limits, emoji-only pictures, content checks). Server-side refusal fallbacks are deliberately **not** enabled for the child-facing dialogue: a refusal ends in a gentle redirect rather than a retry on another model.

## Windows prerequisites

- Windows 10 or 11 (x64) with .NET Framework 4.8 (built in) – needed only to compile the two helpers from source.
- For development: Node.js 24+, Git. `npm ci` downloads Electron (postinstall) and the platform Claude Agent SDK binary.
- Speech: `scripts/setup-speech.ps1` downloads whisper.cpp and the models (or set a folder in Parent Settings). Without them the Windows recognizer is used.
- Microphone permission: Settings > Privacy & security > Microphone > "Let desktop apps access your microphone".
- No elevation is required for anything the child does. Builds run as the normal user.

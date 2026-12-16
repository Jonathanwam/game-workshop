# Game Workshop

A Windows desktop app for making your own 3D games by talking to an AI helper. Kids describe a game
out loud, answer a few questions, watch it get built, play it in the same window, and ask for changes
from inside the game ("make this crate easier to jump over").

![Talking about a game while playing it](docs/screenshots/talk-in-play.png)

## What it does

- **Voice first.** Tap to talk, tap again to send. Replies are read aloud and shown in big text.
  Speech recognition (whisper.cpp) and the voice (Kokoro) run on your PC.
- **Three helper styles**, chosen by a grown-up in Parent Settings:
  - **Basic**: one quick question at a time with picture choices, for younger kids.
  - **Planner**: picture choices plus questions about goals, challenges and why.
  - **Game Designer**: a voice-only design interview for older kids. The helper asks for more
    detail, offers ideas only when asked, shows real games for inspiration (pictures from
    Wikipedia), and builds the plan on screen in the kid's own words.
- **Builds real games.** Claude writes an original Three.js game using a built-in art kit, then the
  app tests it (movement, saving, the game's own checks, a rendered frame) before it can be played.
  A failed change never replaces the last working version.
- **Talk during play.** The game pauses, the helper knows what is on screen ("this thing"), and
  changes are tested before you try them.
- **Grown-up controls.** A PIN protects the settings, the API key, spending limits and the helper style.

| Picture choices | Game Designer mode | Inspiration cards |
|---|---|---|
| ![Picture choices](docs/screenshots/picture-choices.png) | ![Game plan](docs/screenshots/designer-plan.png) | ![Inspiration](docs/screenshots/designer-inspiration.png) |

## Install

1. Download `Game-Workshop-Setup-<version>.exe` from [Releases](../../releases) (Windows 10 or 11, 64-bit, about 700 MB).
2. Run it. It is not code-signed, so Windows may show "Windows protected your PC": choose
   **More info > Run anyway**.
3. Add your own Anthropic API key in Parent Settings (press and hold the gear). Until then the app
   runs a scripted demo. See [docs/PARENT-SETUP.md](docs/PARENT-SETUP.md).

Each household uses its own API key and pays for its own use: a new game costs roughly $1 to $3.

## Using it with kids

The helper has extra safety rules, filters and a parent PIN, but no filter is perfect: a grown-up
should be nearby. Voice recordings stay on the PC; the conversation and the game's code are sent to
Anthropic. If you make this available to other people's children, you are responsible for following
Anthropic's [Usage Policy](https://www.anthropic.com/legal/aup) and its
[guidelines for products used by minors](https://support.claude.com/en/articles/9307344-responsible-use-of-anthropic-s-models-guidelines-for-organizations-serving-minors).

Games are original: the helper may mention well-known games to explain an idea, but never copies
their names, characters or art.

## Develop

```
npm ci
npm start              # build and run (demo mode until a key is added in Parent Settings)
npm test               # unit tests
npm run smoke          # in-app end-to-end story with the keyless demo provider
npm run typecheck
```

Speech files go in `.speech/` (`powershell -ExecutionPolicy Bypass -File scripts\setup-speech.ps1 -Target .speech`).

- Design: `Game-Workshop-Implementation-Package/Game-Workshop/Implementation-Plan.md`
- Stack and prerequisites: [docs/STACK.md](docs/STACK.md)
- Build log and test evidence: [docs/PHASE-LOG.md](docs/PHASE-LOG.md)
- Game kit used by generated games: [game-kit/GAME-KIT.md](game-kit/GAME-KIT.md)
- Manual checks: [docs/MANUAL-TESTS.md](docs/MANUAL-TESTS.md)

## Release

```
npm run dist           # dist/Game-Workshop-Setup-<version>.exe (bump "version" in package.json first)
npm run dist:test      # the whole smoke story inside the packaged app
```

`npm run dist` needs the speech files in `.speech/` and Visual Studio Build Tools (for the C++
runtime DLLs). Third-party components and their licences: [packaging/THIRD-PARTY.txt](packaging/THIRD-PARTY.txt).
The installer includes Anthropic's Claude Agent SDK runtime unmodified; it is used under Anthropic's
[terms](https://code.claude.com/docs/en/legal-and-compliance), and every user signs in with their own API key.

## License

MIT for Game Workshop's own code: see [LICENSE](LICENSE). Bundled third-party components keep their
own licences ([packaging/THIRD-PARTY.txt](packaging/THIRD-PARTY.txt)); in particular, the Claude Agent
SDK runtime is Anthropic's software and is not covered by the MIT license.

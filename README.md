# Game Workshop

A Windows desktop app where a parent and their seven-year-old make original games by talking to an
AI helper. The child taps to talk, picks picture choices, watches the game being built, plays it in
the same window, and asks for changes from inside the game.

- Specification: `Game-Workshop-Implementation-Package/Game-Workshop/Implementation-Plan.md`
- Stack and prerequisites: [docs/STACK.md](docs/STACK.md)
- Phase evidence: [docs/PHASE-LOG.md](docs/PHASE-LOG.md)
- Parent setup: [docs/PARENT-SETUP.md](docs/PARENT-SETUP.md)
- Manual checks: [docs/MANUAL-TESTS.md](docs/MANUAL-TESTS.md)

## Develop

```
npm ci
npm start              # build and run (demo mode until a key is added in Parent Settings)
npm test               # unit tests
npm run smoke          # in-app end-to-end story with the keyless demo provider
npm run typecheck
```

Parent Settings: press and hold the gear in the title bar.

## Release (from the development PC)

```
npm run dist           # dist/Game-Workshop-Setup-<version>.exe (bump "version" in package.json first)
npm run dist:test      # the whole smoke story inside the packaged app
```

`npm run dist` needs the speech files in `.speech/` (`scripts/setup-speech.ps1 -Target .speech`) and
Visual Studio Build Tools (for the C++ runtime DLLs). Private family project: not for public
distribution.

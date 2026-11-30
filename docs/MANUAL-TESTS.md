# Checks only a person can do

Automated: `npm test`, `npm run smoke`, and for the installer `npm run dist:test`.

On each new computer, after installing:

1. The app opens from the desktop icon and the helper speaks in the natural voice.
2. Tap to talk, say a sentence, tap to send: the words shown match.
3. Parent Settings asks for the PIN; **Test connection** succeeds.
4. Make one game start to finish. Minimize the window while it builds; it keeps going.
5. Play it. Use Tap to talk in the sidebar: the game pauses, and "Keep playing" resumes.
6. End `GameWorkshopBuildSupervisor.exe` in Task Manager during a build: the old version still plays
   and the app offers to try again.

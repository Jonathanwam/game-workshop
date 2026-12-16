# Setting up Game Workshop on another computer

For Windows 10 or 11 (64-bit). You need about 2 GB of free space, a microphone, speakers, and an
internet connection while making games. Finished games play offline.

## 1. Install

1. Run `Game-Workshop-Setup-<version>.exe`. It installs for your Windows user only; no administrator
   password is needed. It takes a few minutes.
2. Windows may show **"Windows protected your PC"**, because the installer is not signed with a paid
   certificate. If you got the file directly from the family member who made it, choose **More info >
   Run anyway**.
3. The app opens by itself. Later, use the **Game Workshop** icon on the desktop. If Windows asks for
   microphone access, allow it.

Until you add a key the app is in **Demo mode**: a scripted helper that only makes one sample game.

## 2. Add your own Anthropic API key

Each family uses its own key and pays for its own use. A Claude.ai subscription is not used here. Do
not share a key between families.

1. An adult creates an account at https://platform.claude.com, adds a small amount of credit, and
   creates an API key. Setting a monthly spend limit there is a good idea.
2. In Game Workshop, **press and hold the gear** in the title bar. Choose a parent PIN.
3. Paste the key under **Anthropic**, choose **Save key**, then **Test connection**.
4. Set **Provider for new turns and builds** to Anthropic.
5. On the limits tab, check the monthly spending limit and daily limits.

A new game costs very roughly $1 to $3 and takes 5 to 10 minutes. Small changes cost less. The app's
figures are estimates; the Anthropic console has the real ones. The key is encrypted for your Windows
account and never leaves this computer except to sign in to Anthropic.

## 3. Before a child uses it

- **It is an AI**, not a person. Tell the child so, and stay nearby: this is made for a parent and
  child together.
- Your child's recorded voice stays on this computer. The words, the game ideas and the game's code
  are sent to Anthropic. The app removes obvious personal details, but remind children not to say
  their full name, address, school or phone number.
- The app has extra safety rules and filters. No filter is perfect, so look in now and then.
- Anyone making this available to other people's children needs to follow Anthropic's guidelines
  for products used by minors:
  https://support.claude.com/en/articles/9307344-responsible-use-of-anthropic-s-models-guidelines-for-organizations-serving-minors

## Good to know

- **Helper style** is in Parent Settings:
  - **Basic**: quick questions with picture choices (about 5 to 8).
  - **Planner**: picture choices plus thinking questions about goals and challenges.
  - **Game Designer**: voice only, for about 9 to 12. Your child describes the game out loud, the
    helper asks for more detail and offers ideas only when asked, and the plan builds up on screen
    in your child's own words. It reads the plan back and builds only once your child agrees.
    Now and then it shows two or three real, all-ages games to compare ideas or art styles, with a
    picture of each from Wikipedia (only the game's name is sent). You can turn the pictures off in
    Parent Settings.
- Each recording can be up to 30 seconds; a bar and a countdown show the time left.
- Voices and speech speed are in Parent Settings too.
- **Better listening:** the installer ships the fast speech model (base.en). The larger, slower
  small.en model is optional: run `scripts/setup-speech.ps1 -Small` from the project.
- **Games and keys do not sync** between computers. Each computer has its own games in
  `%APPDATA%\Game Workshop`.
- **Updating:** close the app and run the newer installer. Games, PIN and key are kept.
- **Uninstalling** (Windows Settings > Apps) keeps the games folder. Delete `%APPDATA%\Game Workshop`
  yourself to remove everything.
- **Stopping a stuck build:** Task Manager > end `GameWorkshopBuildSupervisor.exe`. The last playable
  version of the game is kept.

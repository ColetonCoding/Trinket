# Trinket

Trinket is a small crow who lives on your desktop. He notices which program you
have open, asks about things he has not seen before, and keeps what he is told
in a stash of folders he can read back later.

## Install (Windows)

1. Open the **Releases** page of this repository and download `Trinket-Setup.exe`
   from the release called "Trinket (latest build)".
2. Run it. Windows will say it does not recognise the app. Choose **More info**,
   then **Run anyway**.
3. A Settings window opens the first time. Enter your name and Trinket's key
   (an Anthropic API key from console.anthropic.com), then press **Save**.

Trinket sits in the bottom-right corner of the screen, and has an icon near the
clock (it may be under the small `^` arrow).

## Using him

- **He asks you.** Leave a program he has never seen in focus for about 15
  seconds and he will ask about it. Type an answer in his bubble and press Enter.
- **You ask him.** Click him to start a conversation.
- **Send him off.** Press the × on his bubble, or press Esc.
- **Right-click his icon near the clock** to shoo him away for a while, open his
  stash folder, change settings, or quit.

He will not pester: after speaking up he stays quiet for 10 minutes, and if you
ignore his question about a program twice he stops asking about it.

## What he can see

Only the name of the program in focus and the title of its window. He never
sees the screen. List programs he should ignore entirely in Settings.

Games running in exclusive fullscreen cover him; use borderless or windowed mode
to see him over a game.

## His stash

Plain text you can open and edit, under `%APPDATA%\Trinket\nest`:

- `personality.md`: who Trinket is. Replace this with your own character profile.
- `stash\<subject>\notes.md`: what he has been told about each subject.

## How it is built

- `src/brain`: when he speaks, what he says (Claude Haiku), and what he files (Claude Sonnet).
- `src/perch`: the crow on screen, the tray icon, Settings, and the focus watcher.
- Every push to `main` builds a new installer and replaces the "latest build" release.

To run from source: `npm install`, then `npm start`. Tests: `npm test`.

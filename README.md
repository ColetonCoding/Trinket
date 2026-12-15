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

## One Trinket, several computers

There is only one Trinket. His **nest** is the computer that holds his memory and
his key; he flies from there to every connected computer, one at a time.

1. **On the computer that stays switched on:** install Trinket, open Settings,
   choose **This computer is his nest**, make up a flock password, enter his key,
   and Save. Windows will ask whether Trinket may use the network: choose **Allow**.
   Settings now shows the nest's address (for example `192.168.1.20`).
2. **On every other computer:** install Trinket, open Settings, choose **His nest
   is on another computer**, enter that address and the flock password, and Save.

He lands on whichever computer has someone at it, stays a while (6 to 15 minutes),
then wanders to another. Right-click his icon near the clock to **call him over**
or to **keep him away** from your computer for a while. If he is in the middle of
a conversation when called, he finishes it first.

He has favourites: he visits people who answer him more often, and stays with
them longer.

### Notes

Trinket carries notes between people. When he is on your computer, press the
envelope button in his bubble (or right-click his icon and choose **Send a note
with Trinket**), pick who it is for, write it, and give it to him. He flies it
over, holds it out until it is read, and lets you know when it has been. If the
other person is away, he keeps the note and delivers it when they are back.

The connection between computers is not encrypted, so use it on your home network
(or over a private network such as Tailscale for friends elsewhere), not across
the open internet.

## Using him

- **He asks you.** Leave a program he has never seen in focus for about 15
  seconds and he will ask about it. Type an answer in his bubble and press Enter.
- **You ask him.** Click him to start a conversation.
- **Carry him.** Rest the mouse pointer on him for five seconds and he hops on.
  Move him anywhere and click to put him down; he stays there. To undo, right-click
  his icon and choose **Put Trinket back in his corner**.
- **Send him off.** Press the × on his bubble, or press Esc.
- **Right-click his icon near the clock** to shoo him away for a while, open his
  stash folder, change settings, or quit.

He will not pester: after speaking up he stays quiet for 10 minutes, and if you
ignore his question about a program twice he stops asking about it.

## What he can see

Only the name of the program in focus and the title of its window. He never
sees the screen. Programs listed in Settings are never reported at all, not even
to the nest.

He only knows crow things and what people have taught him. Anything else he has
to ask about.

Games running in exclusive fullscreen cover him; use borderless or windowed mode
to see him over a game.

## His stash

Plain text you can open and edit, on the nest computer under `%APPDATA%\Trinket\nest`:

- `personality.md`: who Trinket is. Replace this with your own character profile.
- `stash\<subject>\notes.md`: what he has been told about each subject.

## How it is built

- `src/brain`: when he speaks, what he says (Claude Haiku), and what he files (Claude Sonnet).
- `src/nest`: which computer he is on, flying between them, and the network server.
- `src/perch`: the crow on screen, the tray icon, Settings, the focus watcher, and the link to a remote nest.
- Every push to `main` builds a new installer and replaces the "latest build" release.

To run from source: `npm install`, then `npm start`. Tests: `npm test`.

## His personality

On the nest computer, open Settings and write (or paste) who Trinket is under
**Who Trinket is**: how he talks, what he likes, his quirks. He reads it every time he
speaks, so changes take effect straight away. **Put back the original** restores the
description he came with. This changes his character, not what he knows: he still only
knows what a crow would know plus what he has been taught.

## Sending him away

Type **go away** (or "shoo", "leave me alone for an hour"...) in his bubble and he says goodbye and
flies off, for 30 minutes unless you say how long. The tray menu has the same thing under
**Keep Trinket away from this computer**. A question nobody answers puts itself away after
half a minute.

## Updates

Trinket does not update himself. To update a computer, download the newest
`Trinket-Setup.exe` from the Releases page and run it; his stash and settings are kept.
The tray menu shows which version is running. Update the nest computer and the others
together: versions before 0.4.9 cannot talk to newer ones.

## Security

- The flock password never travels over the network. Everything the computers say to each
  other is encrypted with a key made from it, so pick a long one (four random words is good).
- After five wrong passwords from the same computer, the nest ignores it for ten minutes.
- Anyone who has the flock password is a member of the flock: they can talk to Trinket,
  read what he has learned, and send notes.
- The Anthropic API key stays on the nest computer, encrypted by Windows.
- The installer is not code-signed, which is why Windows warns about it. Only download it
  from this repository's Releases page.

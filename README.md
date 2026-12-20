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

The full step-by-step guide, including other computers and friends elsewhere, is
[docs/INSTALL.md](docs/INSTALL.md).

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

### How much he likes you

Trinket keeps a like bar for each person, from 0 to 100, starting at 40. It goes up when
you talk to him (+3 a message, +5 for answering a question he asked, +8 for a gift) and
down when you ignore a question (-2) or send him away (-10). Left alone it slowly fades:
about a point an hour around the middle, so one ordinary conversation a day keeps it
steady, and a few days of silence empty it. He visits people with fuller bars more often
and stays longer, and is a little warmer with them (and a touch aloof with people who
ignore him). Everyone still gets visits.

While he is on your computer a small heart and bar beside him shows your bar, and it
beats when it goes up. **What Trinket knows** shows everyone's bars, and the icon near
the clock says "He likes you: 72".

### Notes

Trinket carries notes between people. Just ask him in conversation: click him and
say something like "tell Riley dinner is ready" or "ask Sam if he is still playing".
He writes the note, says he is off, flies it over, holds it out until it is read,
and lets you know when it has been. If the other person is away, he keeps the note
and delivers it when they are back.

Once in a while he carries a note on his own idea, when he has just been told
something he thinks someone else would love to hear. Those notes are signed
"Trinket", say who told him, and he may send at most one every half hour.

If you want to write the note word for word yourself, right-click his icon near the
clock and choose **Send a note with Trinket**.

## Using him

- **He asks you.** Leave a program he has never seen in focus for about 15
  seconds and he will ask about it. Type an answer in his bubble and press Enter
  (Shift+Enter starts a new line; a message can be up to 2000 characters). His bubble
  waits a minute and a half for an answer, and two and a half minutes between replies
  once you are talking; typing keeps it open.
- **You ask him.** Click him to start a conversation.
- **Carry him.** Rest the mouse pointer on him for five seconds and he hops on.
  Move him anywhere and click to put him down; he stays there. To undo, right-click
  his icon and choose **Put Trinket back in his corner**.
- **Send him off.** Press the × on his bubble, or press Esc.
- **Right-click his icon near the clock** to shoo him away for a while, open his
  stash folder, change settings, or quit.

- **Reminders.** "Remind me at 6 to take the bins out", or "remind Sam tomorrow at
  9 about the dentist". He brings it as a note when the time comes (if you are away
  from the computer, when you are back).
- **Who told him what.** Ask "who told you that?" or "what has Riley been into?".
  His notes are dated and say who told him.
- **Give him things.** "Here, have this bottle cap." He keeps a collection of
  shinies; see it under **What Trinket knows**.
- **Walks.** He strolls along the bottom of the screen now and then, even waking
  from a nap to do it. Right-click his icon and choose **Go for a walk** to send him.
- **Moods.** His face follows what he is saying: delighted, suspicious, startled.
- **Full-screen games and films.** While the program in front fills the whole
  screen he does not speak up by himself. He saves his question for when you come
  out of it. Notes and reminders from other people still arrive.
- **A daily limit.** In Settings on the nest, **Most replies in a day** (300 unless
  you change it) caps what he can cost, including what he says on his own. Past it he
  says he is tired until tomorrow.
- **Today's fascination.** Every day he is taken with one thing (trains, the sea,
  music, the lore of made-up worlds, or something from his stash), never the same two
  days running. When something fits it he cannot stop asking; anything else gets one
  question and then he lets you be. He may tell you what it is, but it only makes him
  curious: he still knows nothing about it unless the flock teaches him. It is shown at
  the top of **What Trinket knows** and in the menu of his icon near the clock, and the
  star in **What Trinket knows** marks subjects that fit it.
- **He speaks up on his own.** Now and then he mutters something to himself (a crow
  thought, the weather, something he was told, a shiny). Those lines need no answer and
  fade by themselves; click him while one is up to start a chat. Every half hour or so
  he also starts a conversation of his own, usually following up on something you told
  him. In Settings on the nest, **How talkative he is**: Quiet (only asks about new
  programs, as before), Normal, or Chatty (about twice as often). He never does this
  while something fills the screen, while you are typing to him or just after, while he
  is carrying a note or riding your pointer, or when you are away from the computer.

He will not pester: after speaking up he stays quiet for 10 minutes (5 when Chatty),
and if you ignore his question about a program twice he stops asking about it.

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

## Wandering

Left alone, Trinket sometimes strolls along the bottom of the screen to a new spot. He
stops if you point at him or he has something to say. **Put Trinket back in his corner**
in the tray menu sends him home. If you carried him up onto something, he stays put. He can walk the whole width of the
screen; near an edge his bubble swaps to his other side.

## News from the flock

When Trinket flies from one person to another, he sometimes arrives with news: what the
person he just left is doing, and a question about something he was told about it. He only
does this for things he has been taught about, he passes on the subject's name and never a
window title, and programs on someone's ignore list are never mentioned because he never
hears of them. At most once every half hour.

## Chat logs

The nest computer writes a plain-text log of everything that happens with Trinket, one file
a day, kept for 30 days: who he talked with and what was said (with his mood), notes and
reminders he took, the stock lines he falls back on (marked as such), where he flew, when he
was sent away, computers connecting and disconnecting, wrong passwords and problems
reaching Claude. In Settings on the nest, press **Open his chat logs**. They live in
`%APPDATA%\Trinket\nest\logs` and are not part of the daily memory copies.

The other computers keep a small connection log of their own (connected, lost, refused,
waking from sleep), also 30 days: **Open connection log** in their Settings.

Neither log ever contains the Anthropic key or the flock password.

## What Trinket knows

Right-click his icon near the clock and choose **What Trinket knows**, on any computer.
It lists every subject in his stash and what he was told about each, by day. **Forget this**
removes one thing; **Forget everything about...** removes the subject, and he will treat
that program as new the next time he sees it. Everyone in the flock can look and forget.

## Copies of his memory

The nest computer keeps a copy of everything he knows each day, for two weeks. In Settings
there, **Copies of his memory** lets you put one back. The copies are on the same computer
(`%APPDATA%\\Trinket\\backups`), so they protect against mistakes, not against losing the
computer; copy that folder somewhere else now and then if his memory matters to you.

## Friends outside your home

They connect through Tailscale. Settings shows the address to give them, or a button
to get Tailscale if it is not running. See Part 4 of [docs/INSTALL.md](docs/INSTALL.md).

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

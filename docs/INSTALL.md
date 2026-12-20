# Setting up Trinket

This guide covers everything: installing Trinket, giving him a nest, adding the other
computers in your home, and letting friends elsewhere join through Tailscale.

**What you need**

- Windows 10 or 11 on every computer.
- One computer that stays switched on. This is the **nest**: his memory lives there.
- An Anthropic API key (only for the nest). It is what lets him think, and it is billed
  by use to whoever owns the key.
- For friends outside your home: a free Tailscale account each.

---

## Part 1: Download and install Trinket (every computer)

1. Open **https://github.com/ColetonCoding/Trinket/releases/latest**
2. Under **Assets**, click **Trinket-Setup.exe** to download it.
3. Run it. Windows will probably show a blue box saying "Windows protected your PC",
   because the installer is not signed by a company. Click **More info**, then
   **Run anyway**.
4. Trinket installs and starts by himself. He appears in the bottom corner of the screen,
   an icon appears on the desktop, and a small crow icon appears near the clock (it may be
   hidden behind the little **^** arrow).

To open his settings at any time: right-click the crow icon near the clock and choose
**Settings**.

Trinket does not update himself. To update, download the newest **Trinket-Setup.exe**
from the same page and run it over the top. Update the nest computer first, then the others.

---

## Part 2: Set up the nest (one computer, once)

Do this on the computer that stays on.

1. Get a key: sign in at **https://console.anthropic.com**, add a little credit under
   Billing, then create a key under **API keys**. It starts with `sk-ant-`. Copy it.
2. Open Trinket's **Settings**.
3. **Your name**: what Trinket should call you.
4. **Where Trinket's nest is**: choose **This computer is his nest**.
5. **Flock password**: make one up. Everyone who connects types the same one.
6. **Trinket's key**: paste the key. It is stored encrypted on this computer and never
   leaves it.
7. **How talkative he is**: Normal is a good start. Quiet means he only asks about new
   programs; Chatty is about twice as talkative as Normal.
   **Most replies in a day**: leave it at 300, or lower it if you want to spend less.
8. Press **Save**. Trinket restarts.
9. Windows asks whether Trinket may use the network. Tick **Private networks** and choose
   **Allow**.
10. Open **Settings** again and write down the address shown in the box under "Where
    Trinket's nest is" (for example `192.168.1.20`). The other computers at home need it.

---

## Part 3: Other computers in the same home

1. Install Trinket (Part 1).
2. Open **Settings** and fill in **Your name**.
3. Choose **His nest is on another computer**.
4. **Nest address**: the address from Part 2, step 10.
5. **Flock password**: the one made up on the nest.
6. Press **Test the connection**. When it says it is connected, press **Save**.

Trinket now flies between the computers. There is still only one of him.

---

## Part 4: Friends outside your home (Tailscale)

The nest only listens inside your home network. Tailscale is a free program that puts your
nest and your friend's computer on a small private network of their own, so nothing on your
router changes and the nest is never open to the internet.

Tailscale's own screens change from time to time. If a button is not exactly where this
guide says, look for the same words nearby.

### 4a. On the nest computer (once)

1. Open Trinket's **Settings** and press **Get Tailscale** (or go to
   **https://tailscale.com/download/windows**). Download and run the installer.
2. Tailscale's icon appears near the clock. Click it and choose **Log in**. Sign in with a
   Google, Microsoft, Apple or GitHub account. This creates your private network.
3. Close and reopen Trinket's **Settings**. The box now says **Tailscale is running here**
   and shows an address starting with `100.`. Press **Copy the address**. This is the
   address your friends use.

### 4b. Invite a friend (you do this, once per friend)

1. Go to **https://login.tailscale.com/admin/machines** and sign in.
2. Find the nest computer in the list. Open the **⋯** menu at the end of its row and
   choose **Share**.
3. Copy the invite link and send it to your friend. Sharing this way lets them reach only
   the nest computer, nothing else of yours.
4. Give them the `100.` address and the flock password another way (a call, or in person),
   not in the same message as the link.

### 4c. What your friend does

1. Installs Tailscale from **https://tailscale.com/download/windows** and signs in with
   **their own** account.
2. Opens your invite link and accepts it.
3. Installs Trinket (Part 1).
4. Opens Trinket's **Settings**, fills in **Your name**, and chooses **His nest is on
   another computer**.
5. Types the `100.` address as the **Nest address**. Settings says whether Tailscale is
   running on their computer.
6. Types the **Flock password**, presses **Test the connection**, and when it says it is
   connected, presses **Save**.

### If the test cannot reach the nest

- Is the nest computer on, with both Trinket and Tailscale running?
- Is Tailscale running on the friend's computer (its icon near the clock), and did they
  accept the invite?
- On the nest computer, Windows may be blocking Trinket on the Tailscale network. Open
  **Windows Security → Firewall & network protection → Allow an app through firewall**,
  find Trinket, and tick both **Private** and **Public**.
- "Wrong password" five times locks that computer out for ten minutes. Wait, then try again.

### Taking someone out of the flock

On the Tailscale machines page, open the nest computer's sharing settings and remove them.
To be sure, also change the flock password on the nest and give the new one to everyone else.

---

## Good to know

- Trinket only ever sees the name of the program in front and its window title, never the
  screen. Programs listed under **Programs he should never know about** are never reported
  at all.
- Everyone in the flock can read what he has learned (right-click his icon → **What Trinket
  knows**) and can make him forget things.
- Conversations with Trinket are logged on the nest computer, and its owner can read them.
- Trinket starts by himself when Windows starts (untick **Start Trinket when Windows starts**
  in Settings to stop that). If the network or Tailscale is slow to come up after a restart,
  he keeps trying to reach the nest until it answers, and checks again when a computer
  wakes from sleep.
- Only invite people you would be happy to share that with.

# Letting friends outside your home join the flock

Trinket's nest only listens on your home network. To let a friend's computer reach it from
somewhere else, both computers join a small private network using a free program called
**Tailscale**. Nothing on your home router needs to change, and the nest is never exposed
to the open internet.

Tailscale's own screens change from time to time. If a button is not where this guide says,
look for the same words nearby, or see tailscale.com/kb.

## On the nest computer (once)

1. Download Tailscale from **tailscale.com/download** and install it.
2. Sign in when it asks (a Google, Microsoft or GitHub account works). This creates your
   private network.
3. Open Trinket's **Settings**. Under "Where Trinket's nest is" there is now a second
   address marked **(Tailscale, for friends outside your home)**. It starts with `100.`.
   That is the address friends will use.

## For each friend

**You:**

1. Go to **login.tailscale.com/admin/machines** and find the nest computer in the list.
2. Open its menu (the three dots) and choose **Share**. Copy the invite link it gives you
   and send it to your friend. Sharing this way lets them reach only the nest computer,
   nothing else of yours.
3. Tell them the flock password and the `100.` address, by phone or in person rather than
   in the same message as the link.

**Your friend:**

1. Installs Tailscale from **tailscale.com/download** and signs in with their own account.
2. Opens your invite link and accepts it.
3. Installs Trinket from this repository's Releases page.
4. In Trinket's Settings chooses **His nest is on another computer**, types the `100.`
   address and the flock password, and presses **Test the connection**.
5. When it says "Connected", presses **Save**.

## If the test says it cannot reach the address

- Is the nest computer switched on, with Trinket and Tailscale both running?
- Is Tailscale running on the friend's computer, and did they accept the invite?
- On the nest computer, Windows may be blocking Trinket on this new network. Open
  **Windows Security → Firewall & network protection → Allow an app through firewall**,
  find Trinket, and tick both **Private** and **Public**.

## Taking someone out of the flock

In the Tailscale machines page, open the nest computer's sharing settings and remove them.
They can no longer reach the nest at all. If you would rather be sure, also change the
flock password in Settings on the nest computer and give the new one to everybody else.

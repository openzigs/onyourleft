# On Your Left — deleting your account

This page is for the **On Your Left** app (`dev.openzigs.onyourleft` on Google Play), and says how to
delete your account on an instance and the data that goes with it. The
[privacy policy](privacy-policy.md#deleting-your-data) is the full account of what the app keeps and
where.

**Your rides are on your device, and there is no account unless you connect the app to an
instance.** An instance is a server you choose to connect to. Connecting creates your account on it.
That account, and everything that instance holds about you, is what this page is about.

## Delete your account from the app

1. Open the app, and go to the **Instance** screen.
2. While this device is signed in to the instance, press **Delete my account on this instance**.
3. Read what it deletes, and press **Delete it**.

The instance deletes your account at once. The app asks with a statement signed just then by this
device's key, as well as its sign-in, so a sign-in taken from your device is not enough to delete
your account. If your account there was suspended, the same button is under **Decisions about your
account**, on the same screen.

## Ask for it to be deleted, without the app

If you no longer have the app, or it can no longer sign in to the instance:

- **For the project's own instances**, the project deletes an account only from the app, signed in
  to it. A deletion cannot be undone, and an email proves too little: the sender's address
  can be forged, and a recovery code sent by email is a key to your account sitting in two mailboxes.
  So **never email a recovery code**, and if you lose your device, sign in again first: install the
  app and use **Recover my account** on its Connect screen, typing one of your recovery codes into
  the app, or with a code mailed to your account's email address once it is past its first week.
  Then delete it as above. If you cannot sign in at all, write to
  **[privacy@openzigs.com](mailto:privacy@openzigs.com)**: every sender gets the same reply,
  whether or not an account exists, pointing to **Recover my account** in the app. Nothing is done on
  proof offered by email, such as an ID, ride details or a name, and no personal data is sent by
  email. Without the app on any device, a recovery code, or an email address on the account that the
  app can mail a code to, nobody can show the account is yours, so it cannot be deleted and its data
  cannot be seen. If you sent a recovery code by email anyway, replace
  your recovery codes in the app. Do not put a request about your own data in a public issue.
- **For anybody else's instance**, ask whoever runs it. This project cannot reach another instance's
  data, and cannot delete it for you.

## What is deleted, and what is kept

**Deleted:** your account on that instance and everything it holds about you. That means your device
keys there, your name and any earlier names, everything you synced, and the searchable copy and the
analyses it keeps for you. It also means any key of yours it holds, your agreement to a service, and
your words to mask and privacy zones. Which rooms you made or joined is deleted too: every room you
made ends, and its route is deleted. Your race results go, and the other riders in those races see
you as "a rider".

**Kept:**

- **The instance's moderation log**, the record of what its moderators did and to whom, which the
  instance keeps as its audit trail.
- **Reports about you, decisions about you and your appeals.** The instance keeps each report
  somebody else made about you, or a room's check on power made, until the rider who made it erases
  their own account; the decisions about you, with the reasons you were given; and your appeals,
  with their answers. Your account id stays in them, and then leads to no account. They have no end
  date today. A report from a room's check also holds the power limit you went over and for how many
  seconds. Both are erased when you delete your account. The reports you made yourself are deleted.
- **The instance's operator log.** If the owner opened a page about you, asked to see your email
  address, suspended your account or lifted that, ended its sessions or revoked one of its devices
  on the admin pages, the entry holds your account id, and never your name, your address or anything
  the owner typed. An entry for a try that was refused can hold your account id too. For ended
  sessions and a revoked device, it also holds a reason from a short list, such as that a device was
  lost. These entries have no end date today.
- **On an instance that offers free write-ups, a fingerprint of your email address, if your account
  used any of a new account's free write-ups.** It is a hash made with a key the server keeps, never
  the address itself, with a count of how many were used, and nothing else: not your account, not
  when, and not what was written. It stays so that a new account confirming the same address does
  not get the free write-ups again.
- **Everything on your device.** Deleting your account on an instance deletes nothing on your
  device: every ride stays there, and the device forgets the instance as *Disconnect* does. To
  delete what is on the device, use **Files → Erase this device**, or uninstall the app.
- **Copies elsewhere**, which deleting your account cannot reach: a file you exported, a copy anybody
  already saved, another instance, or a service you agreed to that your instance sent something to.
- **Cloudflare's record of recent requests** to the project's own instance — your IP address, the
  time, and your device or browser type. Our Cloudflare account can see it for up to 7 days, and we
  cannot delete it on request.

# Email in

Forward an email (an invoice, a receipt, a booking) to your Snaffle address and it becomes a
note. Snaffle runs no mail server: each user gives it an IMAP mailbox of their own, and it reads
only the mail sent to their Snaffle address there. Code: `server/src/mailin/` (settings, the
watcher, email to note) and `server/src/views/mailin.tsx` (the Settings section).

## Settings (Settings → Email in)

- **Mailbox**: IMAP server, port (993; TLS only, certificates checked), username, app password.
  **Test connection** signs in and out without saving. With JavaScript it runs in the background
  (a JSON answer to `X-Requested-With: snaffle`), so the page and the typed password stay put; the
  button shows a spinner and becomes **Cancel test**, which aborts the request, and the server
  then drops the attempt. A test gives up after 20 seconds. When the form comes back with an
  error, the password typed is put back in its field (that response is `no-store`).
- **Snaffle address**, one of:
  - *A secret + address made from mine*: from me@example.com Snaffle makes
    `me+snaffle-<8 random letters and digits>@example.com` (the provider must deliver +addresses
    to the mailbox). **New address** makes another; mail to the old one is no longer saved.
  - *An address I give*: any address that arrives in the mailbox (an alias, or a mailbox of its own).
- **With pictures from the web**: the same address with `+p` or `-p` before the `@`
  (`snaffle+p@example.com`, `me+snaffle-ab12cd34-p@example.com`). Nothing to set up: both are always
  recognised, and the page shows the one likelier to work (`-p` when the address already has a
  `+`). The provider must deliver it: `+p` needs +addresses, `-p` on an address without a `+`
  needs an alias or catch-all. See [Pictures from the web](#pictures-from-the-web-mailinpicturests).
- **Allowed senders** (optional): addresses or `@domain`s, one a line. See below.
- **Put new notes in**: a folder, or No folder. A folder deleted later means No folder.
- **Remove** clears it all, password included.

Saving switched on, or with a different mailbox, starts afresh: only mail that arrives from then on
(`since_at`) is read, so giving an address that already has mail never imports the old.

## The watcher (`mailin/watcher.ts`)

One `imapflow` connection per user with email in switched on, started at boot, after a restore,
when they save, and when an admin enables their account; stopped when they switch it off, remove
it, or the account is disabled or deleted. It selects INBOX and stays in IDLE (renewed every 25
minutes, under RFC 2177's 29), so the server says when mail arrives; there are no repeated
sign-ins.

On connecting and on each new message it searches INBOX for UIDs above the last one seen
(`uid_validity` + `last_uid`; a new UIDVALIDITY starts over) and fetches each one's header with
BODY.PEEK, so nothing is marked read. A message is ours if the Snaffle address is in To, Cc, Bcc,
Delivered-To, X-Original-To, Envelope-To, X-Delivered-To or Resent-To, as set up or with `+p` or
`-p` (sent to both counts as with pictures; an address that itself ends in `-p` is plain), and it
arrived after `since_at`. Ours: the whole message is fetched (up to 60 MB; bigger ones are left, with a line in
the status), saved as a note, recorded by Message-ID in `mail_in_saved` (so it's never saved
twice), and moved to a folder named **Snaffled** in the mailbox (made if missing). Any other
message is never opened, flagged or moved.

- **Failed sign-in**: stops, with the error on the Settings page, until the settings are saved
  again. Retrying a wrong password is what gets mailboxes locked.
- **Network trouble** (refused, not found, dropped): tried again after 30 s, doubling to 30 minutes.
- **A message that fails to save** is tried three times, then left in the inbox with a line in
  the status.

The Settings page shows the state: off, connecting, watching (with the last note saved), waiting
to try again (with when), or stopped (with why). While it's connecting, the line asks
`GET /settings/email-in/status` again every 2 seconds (htmx) until it knows, so Save shows the
outcome without a reload.

## Allowed senders

Anyone can write any From address, so a listed sender is only believed when the user's own mail
provider vouches for it: the **first** `Authentication-Results` header (the one their provider
added on receiving; any below it could have come with the message) must show `dmarc=pass` for
the From domain, or a passing DKIM signature of that domain (relaxed alignment: a parent or
sub-domain counts). Mail from someone not listed, or not vouched for, stays in the inbox and the
status says why. A provider that adds no such header can't be checked, and the status says that
too. The secret address is the main protection; the list is a second lock.

## Email to note (`mailin/message.ts`)

- **Title**: the subject without `Fwd:`, `Re:` and the like (several languages); "Email" if none.
- **Text**: the HTML part as markdown (turndown, as the Evernote import), or the text part.
  Layout tables (nested, or of single cells) become paragraphs; tables of data become markdown
  tables, their first row the heading. `style`, `script` and `head` go. Pictures that are part of
  the email (`cid:`) become the note's own, in place; pictures on other sites are left out (only
  their alt text stays), since showing them would tell the sender the note was read. Mail sent to
  the `+p` or `-p` address has them fetched instead (below).
- **Files**: pictures (up to 20 MB) and PDFs (up to 50 MB, their words read for search, as notes'
  PDFs) become the note's files, after the text unless placed in it. Other files are listed as
  not saved: notes hold pictures and PDFs.
- **Last lines**, after a rule: `Email from:` and `Sent:`, taken from a forwarded message's block
  ("Forwarded message", "Begin forwarded message:", Outlook's From/Sent) when there is one, else
  from the email's own headers; then anything not saved.

## Pictures from the web (`mailin/pictures.ts`)

Nothing in a forwarded email says whether its pictures were already loaded in the mail app, so the
person says it by the address they forward to. Then the pictures are fetched once, while saving,
and become the note's own files, in place: opening the note never contacts the sender. The sender
can see that one fetch, and the server's IP address.

Whoever wrote the email chose the addresses, and a forwarded email from an allowed sender still
holds someone else's, so every fetch is guarded (SSRF):

- http and https on their standard ports; no sign-in in the address; no cookies or referrer sent.
- The host is looked up once, only public IP addresses are kept, and the connection is made to
  those, so a second DNS answer can't redirect it. Refused: private, loopback, link-local (cloud
  metadata), carrier NAT, multicast and reserved ranges; any IPv6 outside 2000::/3 (IPv4 written
  as IPv6 included), 6to4; and the networks of the server's own interfaces. In a container those
  are Docker's, so a home network's *public IPv6* addresses are only guarded by not being known.
- Up to 5 redirects, each checked the same way.
- 50 pictures, 20 MB each, 50 MB in all; 15 seconds each, a minute in all; four at a time.
- PNG, JPEG, GIF or WebP by their first bytes; no SVG.
- Pictures marked as hidden or 2 pixels or less aren't fetched; ones that turn out that small are
  dropped. This avoids the obvious trackers only: any picture's address can be unique to a person.

One that can't be fetched leaves its alt text, and the note ends with how many failed. It never
stops the note being saved. Addresses aren't logged.

## Data and security

The settings are one row in the user's own `clips.db` (`mail_in`, migration 13), so they're
encrypted with the rest of their data and travel with backups. The app password is sealed again
inside it with a key derived from the user's secret (`mailKey`, HKDF "mail password v1",
AES-256-GCM), so it never reads as plain text in a query, log or export. It is sent only to the
IMAP server the user gave, over TLS. After a restore the watchers start on the new server: turn
email in off on the old one so the two don't read the same mailbox.

## Testing

`server/test/mailin.test.ts` covers matching, sender checks, titles, forwarded blocks, HTML to
markdown, saving and the settings; `server/test/mailin-pictures.test.ts` the fetching of pictures
and its guards. `server/test/mailin-imap.test.ts` runs the watcher against a
real IMAP server (Dovecot, docker-compose.yml's `test` profile): `scripts/dev.sh test-imap`.

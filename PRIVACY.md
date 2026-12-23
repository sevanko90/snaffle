# Privacy policy

Snaffle is open source, self-hosted software: a server you (or someone you trust) run, a website
on that server, and browser extensions that clip pages to it. This policy covers the Snaffle
browser extension for Chrome, Edge, Firefox and Safari, and the Snaffle server software.

**In short:** the extension sends what you clip only to the Snaffle server whose address you
enter. Nothing is sent to the Snaffle project, its developers or anyone else. There are no
analytics, no telemetry, no advertising and no tracking.

## The browser extension

### What it reads

The extension does nothing on a page until you clip it: clicking the toolbar button, pressing
its keyboard shortcut, or choosing Clip bookmark. Then it reads that one tab:

- the page's address, title and site icon;
- for a page clip, a copy of the page as shown (its text and layout) and the pictures, fonts and
  stylesheets it uses; for a PDF, the PDF itself;
- the note and folders you enter in the extension's window.

It doesn't read other tabs, your browsing history, or pages you don't clip.

### Where it sends it

Only to the Snaffle server you signed in to in the extension's options, over the address you
gave (use `https://`). The extension has no other destination built in.

To save a page as it looks, the extension downloads the page's pictures, fonts and stylesheets,
and a PDF tab's file, from the sites they come from, the way your browser loaded them when it
showed the page (with that site's cookies, so pictures behind a sign-in still come through).
Those downloads go to the page's own sites, which already served you that page; nothing is sent
to them beyond what your browser sends when it loads the page.

### What it keeps in your browser

In the browser's extension storage, on your computer only:

- each server's address, your username, and a token the server gave this browser at sign-in;
- your choices, such as the folders you used last.

Your password is sent to your server once, at sign-in, to get the token, and isn't stored. You
can revoke a browser's token at any time on the website's Settings page, or sign out in the
extension's options. Removing the extension deletes everything it stored.

### Permissions it asks for

- **activeTab** and **scripting**: to read the tab you're clipping, only when you clip it.
- **storage**: to remember your servers and choices, as above.
- **Access to all websites**: to download a page's pictures, fonts and stylesheets from the other
  sites they're hosted on, and to reach your Snaffle server, wherever it is. It isn't used to
  read or change pages you don't clip.

### Firefox data consent

Firefox shows what the extension transmits when you install it: website content, browsing
activity (the address and title of what you clip) and authentication information (your sign-in).
All three go only to your own Snaffle server, and only when you clip or sign in.

## The Snaffle server

The server is run by whoever installed it, not by the Snaffle project. Its operator (the admin)
is responsible for it and for the people they invite. What the software itself does:

- **Your clips, notes and files** are stored on that server, encrypted at rest, in a database of
  your own. They're used only to show them to you, search them, and share what you choose to
  share by link.
- **The admin pages** show accounts (usernames, when each was last seen), how much space each
  uses, and the server log, not your clips or notes.
- **Whoever runs the server can read what's on it.** They hold the encryption key and the data,
  so they can decrypt everything stored there, for example by resetting your password and
  signing in as you, or with the key and a copy of the data. Encryption at rest protects your
  clips if a disk or a backup is lost or stolen, not from the server's operator. Use a server run
  by someone you trust.
- **Email in** (only if you switch it on): the server signs in to the mailbox you give, with the
  app password you give, which is stored encrypted. It reads the headers of new mail to find
  messages sent to your Snaffle address, saves those as notes and moves them to a folder named
  Snaffled; other mail is never opened, marked read or moved. Remove it in Settings and the
  password goes with it. Pictures an email shows from the web are left out, unless you send it to
  your address with +p or -p: then the server fetches them once, and the sender may see that and
  the server's address.
- **Shared links**: a folder or item you share by link can be read by anyone who has the link,
  until you stop it or it expires.
- **Cookies**: the website sets one cookie, to keep you signed in (and, while the server is being
  set up for the first time, one for that). No other cookies, and no third-party scripts, fonts
  or analytics.
- **Saved pages** are shown from the server's own copy; viewing one makes no request to the
  original site.
- **The server log** records the server starting, accounts being created or deleted, admin
  actions, and errors (with the address that failed), not the content of clips or notes.
- **Deleting**: you can delete any clip or note; the admin can delete your account, which
  deletes all your data from the server. Backups the admin made keep their copy until deleted.

The server doesn't contact the Snaffle project or any other service, apart from the mail server
you give it for email in and, for emails you send to the pictures address, the sites their
pictures are on.

## Children

Snaffle isn't aimed at children and collects nothing on behalf of the project from anyone.

## Changes

Changes to this policy are made in this file, and its history is the record of them:
https://github.com/sevanko90/snaffle/commits/main/PRIVACY.md

## Contact

Questions about this policy or the software: open an issue at
https://github.com/sevanko90/snaffle/issues. Questions about the data on a particular server go
to whoever runs that server.

_Last updated: 15 December 2026._

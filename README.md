<h1 align="center"><img src=".github/assets/banner.webp" alt="Stemail, a calm, beautiful email app for your desktop"></h1>

<p align="center">
  <a href="https://github.com/MaricStefan/stemail/releases/latest"><img src=".github/assets/get-windows.webp" width="280" alt="Download for Windows 10 or 11"></a>
  &nbsp;
  <a href="https://github.com/MaricStefan/stemail/releases/latest"><img src=".github/assets/get-mac.webp" width="280" alt="Download for Mac, macOS 13 or newer, beta"></a>
</p>

<p align="center"><sub>On the next page, under <b>Assets</b>, pick <b>Stemail-Setup.exe</b> for Windows or <b>Stemail.dmg</b> for Mac. <a href="#installing">How to install</a></sub></p>

<p align="center">
  <a href="https://github.com/MaricStefan/stemail/releases/latest"><img src="https://img.shields.io/github/v/release/MaricStefan/stemail?label=version&color=b8436f&style=flat-square" alt="Latest version"></a>
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/telemetry-none-b8436f?style=flat-square" alt="No telemetry"></a>
  <img src="https://img.shields.io/badge/ads-none-b8436f?style=flat-square" alt="No ads">
</p>

<p align="center">
  <b>Floating glass, soft motion, and text you can actually read.</b><br>
  Works with Gmail, iCloud, Yahoo, AOL, Fastmail and any mailbox that offers IMAP and SMTP.<br>
  <sub>Called Drift Mail before version 0.10.</sub>
</p>

## Why Stemail

- **Your mail stays yours.** No account with us, no ads, no telemetry. Stemail talks to your mail servers and nobody in between. [Privacy policy](PRIVACY.md)
- **Easy on the eyes.** Make emails larger with one button, enlarge the whole app, or turn white emails dark.
- **One place for everything.** All your mailboxes in one list, or one at a time.
- **Quick to sign in.** Gmail opens Google's own page in your browser, so Stemail never sees your password.
- **Quiet in the background.** It waits next to the clock and shows a large number when something new arrives.

## Features

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/themes.webp" alt="The same inbox in purple, green, orange and pink"><br><b>Make it yours</b><br>Painted scenes that follow the time of day, plain colors, gradients, or your own picture. The whole app can take its colors from your background, or from Windows or macOS.</td>
    <td width="50%" valign="top"><img src=".github/assets/tray.webp" alt="The Stemail icon, and the numbers 3, 12 and 28 in its place"><br><b>A number you can read</b><br>The tray icon turns into the number of new emails, including those that came while Stemail was closed.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/new.webp" alt="A new email highlighted at the top of the inbox"><br><b>New mail stands out</b><br>New emails are highlighted until you open or point at them.</td>
    <td width="50%" valign="top"><img src=".github/assets/reply.webp" alt="Writing a reply in a floating window"><br><b>Write with a way back</b><br>Replies float above your mail. After you send one, you have a few seconds to undo it.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/bulk.webp" alt="Several emails ticked in the list"><br><b>Tidy up in bulk</b><br>Tick many emails at once to archive, delete, move, star or mark them.</td>
    <td width="50%" valign="top"><img src=".github/assets/pdf.webp" alt="A PDF opened inside Stemail"><br><b>Open files inside the app</b><br>PDFs, pictures and text open without saving them first, in a frame that can’t reach your mail or the internet.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/encrypted.webp" alt="An encrypted and signed email, unlocked"><br><b>Encryption built in</b><br>OpenPGP messages that work with Thunderbird, GnuPG and others. <a href="docs/encryption.md">How it works</a></td>
    <td width="50%" valign="top"><br><b>And the small things</b><ul><li>Warns you when a link names one site but opens another</li><li>Remote images stay off until you want them</li><li>Search, folders, stars and keyboard shortcuts</li><li>Notifications that can hide the sender and subject</li><li>Updates itself on Windows</li></ul></td>
  </tr>
</table>

## Also in your browser

<a href="https://github.com/MaricStefan/stemail-extension"><img src=".github/assets/gmail-extension.webp" alt="Stemail for Gmail: a red 8 on the browser's toolbar, and the newest emails below it"></a>

**[Stemail for Gmail](https://github.com/MaricStefan/stemail-extension)** is a tiny extension for Chrome, Edge and Firefox. It shows your unread Gmail on the toolbar and never asks for a password. It works without the app.

## Installing

### Windows

Run `Stemail-Setup-<version>.exe`. It needs no admin rights and adds Start menu and desktop shortcuts. The installer is not code-signed, so Windows may show a warning. If it does, choose **More info**, then **Run anyway**.

Stemail updates itself from this repository's releases when you click Restart or close the app. You can turn this off in Settings. Remove Stemail under Windows Settings, Apps. Updating and removing both keep your accounts and keys in `%APPDATA%/Drift Mail`; delete that folder too if you want them gone, after backing up any OpenPGP keys.

### macOS (beta)

The Mac version is tested on GitHub's Macs but is still new. It needs macOS 13 or newer, and one `.dmg` works on Apple and Intel Macs.

Open `Stemail-<version>.dmg` and drag Stemail to Applications. The app is not signed with a paid Apple certificate, so macOS blocks it the first time: open System Settings, Privacy & Security, scroll down and choose Open Anyway. For the same reason it cannot update itself; it tells you about a new version and opens the download page. After a new version, macOS may ask whether Stemail may use its key in your Keychain. Choose Always Allow.

Closing the window keeps Stemail in the Dock, checking for mail. Quit it with `⌘Q`. Accounts and keys are in `~/Library/Application Support/Drift Mail`.

### Signing in

Gmail signs in through Google's own page in your browser, so Stemail never sees your password. iCloud, Yahoo, AOL and Fastmail need an **app password**; the sign-in form links to the right page. Outlook.com and Microsoft 365 only accept OAuth sign-in, which is not built yet.

<details>
<summary><b>Keyboard shortcuts</b></summary>

`J`/`K` move, `C` compose, `R` reply, `A` reply all, `F` forward, `E` archive, `Del` delete, `U` mark unread, `/` search, `X` select, `Ctrl+A` select all loaded, `Shift`/`Ctrl`+click select several, `Esc` clear or close, `Ctrl+Enter` send. On a Mac, use `⌘` instead of `Ctrl`; `⌘N` writes a message and `⌘,` opens Settings.

</details>

<details>
<summary><b>Privacy and security in detail</b></summary>

- Passwords are encrypted with Windows DPAPI in `%APPDATA%/Drift Mail/drift.json` (on macOS, with a key kept in the Keychain). Mail is not cached on disk, except the text of an unsent message, kept until it is sent, saved or discarded.
- PDFs, pictures and text files open inside the app, without saving them first. They are shown by [PDF.js](https://mozilla.github.io/pdf.js/) and the browser engine in an isolated frame that cannot reach your mail or the internet. Scripts inside PDFs never run, and links ask before they open. Other files, such as Word documents, can be saved.
- No telemetry. The app talks to your mail servers, checks GitHub for updates unless you turn that off (without a user ID), and, for custom domains, asks that domain for its server settings.
- Message bodies run in a sandboxed frame without scripts, forms or web fonts. Remote images are off by default.
- Links that name one site but open another are held until you confirm.

</details>

## More

[Privacy policy](PRIVACY.md) · [Encryption](docs/encryption.md) · [Building and releasing](docs/development.md) · [Report a problem](https://github.com/MaricStefan/stemail/issues)

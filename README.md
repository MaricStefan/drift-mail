# Drift Mail

An email client for Windows and macOS (beta), with floating glass islands, a dock and spring motion. Works with Gmail, iCloud, Yahoo, AOL, Fastmail and any mailbox that offers IMAP and SMTP.

```
npm install
npm run demo      # sample mail on local servers, no account needed
npm start         # the real app
npm test          # mail engine tests
npm run test:ui   # drives the app and saves screenshots to shots/
npm run test:update # installs and updates a separate test app (Windows)
npm run installer # builds dist/Drift-Mail-Setup-<version>.exe
npm run installer:mac # on a Mac: builds dist/Drift-Mail-<version>.dmg
npm run test:mac  # on a Mac: checks that installer
```

## Installing

Run `Drift-Mail-Setup-<version>.exe`. It installs for the current user without admin rights, adds Start menu and desktop shortcuts, and opens the app. The installer is not code-signed, so Windows may warn about an unknown publisher on other computers.

Drift updates itself from this repository's releases: it downloads new versions in the background and installs them when you click Restart or close the app. Turn this off under Settings, Update automatically. Remove Drift under Windows Settings, Apps. Updating and removing both keep your accounts and keys in `%APPDATA%/Drift Mail`; delete that folder too if you want them gone, after backing up any OpenPGP keys.

### macOS (beta)

The Mac version is tested on GitHub's Macs but is still new. It needs macOS 13 or newer, and one `.dmg` works on Apple and Intel Macs.

Open `Drift-Mail-<version>.dmg` and drag Drift Mail to Applications. The app is not signed with a paid Apple certificate, so macOS blocks it the first time: open System Settings, Privacy & Security, scroll down and choose Open Anyway. For the same reason it cannot update itself; it tells you about a new version and opens the download page. After a new version, macOS may ask whether Drift may use its key in your Keychain. Choose Always Allow.

Closing the window keeps Drift in the Dock, checking for mail. Quit it with `⌘Q`. Accounts and keys are in `~/Library/Application Support/Drift Mail`.

To include Google sign-in in builds made by GitHub, save the contents of `src/main/google.json` as a repository secret named `MY_SECRET`. Without it the build works, but has no Google sign-in and must not be released.

## Signing in

Gmail signs in through Google's own page in your browser, so Drift never sees your password. iCloud, Yahoo, AOL and Fastmail need an **app password**; the sign-in form links to the right page. Outlook.com and Microsoft 365 only accept OAuth sign-in, which is not built yet.

## Privacy

- Passwords are encrypted with Windows DPAPI in `%APPDATA%/Drift Mail/drift.json` (on macOS, with a key kept in the Keychain). Mail is not cached on disk, except the text of an unsent message, kept until it is sent, saved or discarded.
- PDFs, pictures and text files open inside the app, without saving them first. They are shown by [PDF.js](https://mozilla.github.io/pdf.js/) and the browser engine in an isolated frame that cannot reach your mail or the internet. Scripts inside PDFs never run, and links ask before they open. Other files, such as Word documents, can be saved.
- Easy to read: make emails larger with the A buttons, `Ctrl` and `+` or `-`, or `Ctrl` and the mouse wheel. Settings can enlarge the whole app and show emails on a dark background.
- Your background: painted scenes that follow the time of day, plain colors, gradients of up to three colors you pick, your own picture, or your computer's own colors and (on Windows) desktop background. The app's glass and highlights can take their colors from the background or from Windows or macOS.
- Optional tray icon: closing the window keeps Drift next to the clock, still checking for mail. The icon turns into a large red number when there are new emails, including those that came while Drift was closed. They are highlighted in the list until you open or point at them.
- No telemetry. The app talks to your mail servers, checks GitHub for updates unless you turn that off (without a user ID), and, for custom domains, asks that domain for its server settings.
- Message bodies run in a sandboxed frame without scripts, forms or web fonts. Remote images are off by default.
- Links that name one site but open another are held until you confirm.

## Encryption

Drift speaks OpenPGP (PGP/MIME), so it works with Thunderbird, GnuPG and others. Open Settings, then Encryption keys, to create a key, import keys and back yours up.

- Encrypted mail hides the text, attachments and subject. Sender, recipients and time stay visible to mail servers.
- Private keys are encrypted with Windows DPAPI, like passwords. Mail decrypts without asking for a passphrase, so anyone using your Windows session can read it.
- Removing an account keeps its key on this computer, so old mail opens again if you add the account back. Delete keys on the keys screen first if you want them gone.
- A saved key is only as trustworthy as where it came from. Compare the fingerprint with the person over another channel.
- Search cannot look inside encrypted messages.

## Shortcuts

`J`/`K` move, `C` compose, `R` reply, `A` reply all, `F` forward, `E` archive, `Del` delete, `U` mark unread, `/` search, `X` select, `Ctrl+A` select all loaded, `Shift`/`Ctrl`+click select several, `Esc` clear or close, `Ctrl+Enter` send. On a Mac, use `⌘` instead of `Ctrl`; `⌘N` writes a message and `⌘,` opens Settings.

## Releasing an update

Pushing code does not reach users; publishing a release does.

1. Raise the version: `npm version patch --no-git-tag-version`, then commit and push to `main` and `macos`. Every push to `macos` tests the app on GitHub's Macs and attaches the Mac installer to the run under Actions.
2. Run `npm test`, `npm run test:ui` and `npm run installer`.
3. On GitHub, create a release with the tag `v<version>`, such as `v0.3.1`, matching `package.json`.
4. Attach these files without renaming them. From `dist/`: `Drift-Mail-Setup-<version>.exe`, `Drift-Mail-Setup-<version>.exe.blockmap` and `latest.yml`. From the run's `mac-installer`: `Drift-Mail-<version>.dmg`, `Drift-Mail-<version>.dmg.blockmap` and `latest-mac.yml`. The run must say "Google sign-in: included".
5. Publish it as the latest release, not as a draft or pre-release.

Updates are not code-signed, so they are only as safe as the GitHub account that publishes them. Keep two-factor authentication on.

## Sign in with Google

Drift can sign in to Gmail through the browser instead of with an app password. A build needs its own Google client for that:

1. In [Google Cloud](https://console.cloud.google.com/), create a project and set up the Google Auth Platform with the audience **External**.
2. Create a client of the type **Desktop app** and download its JSON file.
3. Save it as `src/main/google.json`. Git ignores this file.

Without the file, Drift still runs from source and offers app passwords only. `npm run installer` stops, because an update without it would lock people out of accounts they added with Google.

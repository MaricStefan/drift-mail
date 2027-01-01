# Building and releasing Stemail

```
npm install
npm run demo      # sample mail on local servers, no account needed
npm start         # the real app
npm test          # mail engine tests
npm run test:ui   # drives the app and saves screenshots to shots/
npm run test:update # installs and updates a separate test app (Windows)
npm run installer # builds dist/Stemail-Setup-<version>.exe
npm run installer:mac # on a Mac: builds dist/Stemail-<version>.dmg
npm run test:mac  # on a Mac: checks that installer
```

To change the app icon, replace `scripts/icon.webp` and run `node scripts/app-icon.js` and `node scripts/tray-icons.js`.

To make new pictures for the GitHub page, run `npm run test:ui` then `node scripts/readme-pictures.js` and `node scripts/readme-art.js`.

This repository was called `drift-mail` until version 0.10.1. Older copies of the app still look for updates there and GitHub sends them here, so never create a new repository with the old name.

## Releasing an update

Pushing code does not reach users; publishing a release does.

1. Raise the version: `npm version patch --no-git-tag-version`, then commit and push to `main` and `macos`. Every push to `macos` tests the app on GitHub's Macs and attaches the Mac installer to the run under Actions.
2. Run `npm test`, `npm run test:ui` and `npm run installer`.
3. On GitHub, create a release with the tag `v<version>`, such as `v0.3.1`, matching `package.json`.
4. Attach these files without renaming them. From `dist/`: `Stemail-Setup-<version>.exe`, `Stemail-Setup-<version>.exe.blockmap` and `latest.yml`. From the run's `mac-installer`: `Stemail-<version>.dmg`, `Stemail-<version>.dmg.blockmap` and `latest-mac.yml`. The run must say "Google sign-in: included".
5. Publish it as the latest release, not as a draft or pre-release.

Updates are not code-signed, so they are only as safe as the GitHub account that publishes them. Keep two-factor authentication on.

## Sign in with Google

Stemail can sign in to Gmail through the browser instead of with an app password. A build needs its own Google client for that:

1. In [Google Cloud](https://console.cloud.google.com/), create a project and set up the Google Auth Platform with the audience **External**.
2. Create a client of the type **Desktop app** and download its JSON file.
3. Save it as `src/main/google.json`. Git ignores this file.

Without the file, Stemail still runs from source and offers app passwords only. `npm run installer` stops, because an update without it would lock people out of accounts they added with Google.

To include Google sign-in in builds made by GitHub, save the contents of `src/main/google.json` as a repository secret named `MY_SECRET`. Without it the build works, but has no Google sign-in and must not be released.

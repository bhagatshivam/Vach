# Signing, versions and the Play bundle (for a first-time publisher)

Vach is delivered in two ways, each with its own key. They are deliberately separate.

| | Where it goes | Signed with | GitHub secrets | Workflow |
|---|---|---|---|---|
| **Sideload APK** | GitHub Releases (`Vach.apk`) | the **release key** (see [RELEASING.md](RELEASING.md)) | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | `release.yml`, job *Build and verify release APK* |
| **Google Play bundle (.aab)** | Play Console (you upload it by hand) | the **upload key**: the same release key, **by choice** (below) | `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` **if set, otherwise the matching `ANDROID_*` secret** | `release.yml`, job *Build signed Play bundle* |

**You only need the four `ANDROID_*` secrets.** The Play job uses each of the four `KEYSTORE_*` / `KEY_*` secrets if it exists and otherwise falls back to the matching `ANDROID_*` one, so the same release key signs both the APK and the Play bundle. Reusing it as the Play upload key is a deliberate choice of this project. The job's run summary lists which secret *names* were used (never a value), and the bundle's signing-certificate SHA-256 (which, with this setup, equals the one in the README and `.github/release-cert.sha256`).

Nothing in this repository talks to Google Play. CI builds the signed `.aab`; you download it and upload it in the Play Console.

> **Never commit a keystore or a password.** `.gitignore` excludes `*.jks`, `*.keystore`, `*.p12`, `*.pfx`, `*.pem`, `*.b64` and more, and the release workflow fails if any key file is tracked in git. Keystores reach CI only as GitHub secrets, are decoded into the runner's temporary folder, and are deleted after the build. Passwords reach Gradle only as environment variables.

---

## 1. Versions: the git tag is the only place you write one

You never edit a version number in a file. You push a tag; CI works out both numbers.

- **versionName** (what users see) = the tag without the `v`: `v1.4.2` gives `1.4.2`.
- **versionCode** (what Android and Play compare; must only ever go up) is computed from the tag by `scripts/release/version.mjs`:

  `versionCode = MAJOR × 1,000,000 + MINOR × 10,000 + PATCH × 100 + STAGE`

  where STAGE is 99 for a normal release, and for a pre-release `-alphaN` = N, `-betaN` = 30 + N, `-rcN` = 60 + N (N from 1 to 29).

| Tag | versionName | versionCode |
|---|---|---|
| `v1.9.0` | 1.9.0 | 1090099 |
| `v1.9.1-rc1` | 1.9.1-rc1 | 1090161 |
| `v1.9.1` | 1.9.1 | 1090199 |
| `v1.10.0` | 1.10.0 | 1100099 |
| `v2.0.0` | 2.0.0 | 2000099 |

Because the code is a function of the version, an older tag can never get a higher code than a newer one, and a pre-release always sorts below its final release. Limits: MAJOR 0–2000, MINOR and PATCH 0–99 (Google Play's ceiling for a versionCode is 2,100,000,000). Any other tag form (`v1.2`, `v1.2.3-snapshot`) is refused with a message, and CI also refuses a tag whose version is not higher than the previous tag's.

Builds that are not tagged (every branch push, the release-test APK) are `<latest tag>-dev` with that tag's versionCode, so they install over each other.

The sideloaded 1.9.0 that already exists carries versionCode 20. The new scheme gives 1.9.0 the code 1090099, which is higher, so every future tag installs as an update over it.

---

## 2. Create a separate upload keystore (optional: not needed with the current setup)

This section is only for the day you decide **not** to reuse the release key as the upload key. With the current setup there is nothing to create: the release keystore and its four `ANDROID_*` secrets already exist (section 3 of [RELEASING.md](RELEASING.md)).

`keytool` comes with any JDK; Android Studio bundles one (paths in [RELEASING.md](RELEASING.md)). Pick a long, random password and keep it in a password manager. The file you create is called `vach-upload.jks`.

macOS / Linux:

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore vach-upload.jks -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000
```

Windows (PowerShell):

```powershell
keytool -genkeypair -v -storetype PKCS12 -keystore vach-upload.jks -alias upload `
  -keyalg RSA -keysize 4096 -validity 10000
```

keytool asks for a password, then your name and organisation (any honest values; users never see them), then confirmation. The keystore is PKCS12, which has **one password**: if keytool asks for a separate key password, press Enter so it reuses the store password. `KEY_PASSWORD` must therefore be **the same value** as `KEYSTORE_PASSWORD` (CI checks this).

Check it, and note the fingerprint (public, safe to share):

```bash
keytool -list -v -keystore vach-upload.jks -alias upload | grep 'SHA256:'
```

## 3. Put a separate upload key in GitHub as secrets (optional)

Only if you made a separate upload keystore in section 2. These secrets then take precedence over the `ANDROID_*` ones for the Play bundle only; the sideload APK keeps using the `ANDROID_*` key.

The four secrets are `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` (`upload`) and `KEY_PASSWORD` (the same password again). With the GitHub CLI (`gh auth login` first; `gh secret set NAME` with no value prompts, so passwords stay out of your shell history):

macOS / Linux:

```bash
base64 < vach-upload.jks | tr -d '\n' | gh secret set KEYSTORE_BASE64 -R bhagatshivam/Vach
gh secret set KEYSTORE_PASSWORD -R bhagatshivam/Vach
gh secret set KEY_ALIAS -R bhagatshivam/Vach --body upload
gh secret set KEY_PASSWORD -R bhagatshivam/Vach
```

Windows (PowerShell):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path "vach-upload.jks"))) | gh secret set KEYSTORE_BASE64 -R bhagatshivam/Vach
gh secret set KEYSTORE_PASSWORD -R bhagatshivam/Vach
gh secret set KEY_ALIAS -R bhagatshivam/Vach --body upload
gh secret set KEY_PASSWORD -R bhagatshivam/Vach
```

Without `gh`: repository **Settings → Secrets and variables → Actions → New repository secret**, once per secret; for the keystore paste the base64 text (macOS `base64 < vach-upload.jks | tr -d '\n' | pbcopy`, Linux `base64 -w0 vach-upload.jks`).

Until all four exist, the *Build signed Play bundle* job passes without building anything and says so in its summary. The GitHub Release is never held up by it.

## 4. Back it up (do this before anything else)

**With the current setup this one keystore is both the sideload signing key and the Play upload key.** Losing it costs more than losing a separate upload key would (see section 6).

The keystore file and its password exist nowhere else. Keep **three** copies of the `.jks` and the password:

1. in a password manager that stores files or notes (the password and the file, or the base64 text),
2. on an encrypted USB stick or an encrypted cloud folder that is not the repository,
3. on paper or in a second place for the password only.

Then prove a backup works: copy it somewhere else and run the `keytool -list` command on the copy. Never email the keystore, paste it into a chat, or commit it.

## 5. What "Play App Signing" means

Google Play signs the apps people download with an **app signing key** that Google keeps in its own vault. You sign what you upload with an **upload key** that you keep. Play checks the upload signature, strips it, and re-signs the app with the app signing key.

- You are enrolled automatically for new apps (required for app bundles).
- A stolen or lost upload key does not let anyone replace your app or lock you out: the app signing key is never on your computer or in GitHub.
- Users' phones only ever see Google's key. That is why the Play build and the sideloaded GitHub APK have **different signatures**: Android will not update one with the other. See the decision at the end.

## 6. If the upload key is lost or leaked

Because Play holds the app signing key, this is recoverable:

1. Play Console → your app → **Test and release → Setup → App signing → Request upload key reset**.
2. Generate a new keystore as in step 2 and upload its *certificate* (not the keystore) when asked. Google verifies you are the account owner; it typically takes a few days.
3. Replace the four GitHub secrets with the new keystore.

Users are unaffected. (If the **release key** of the sideload channel is lost, nothing like this exists: nobody can update their sideloaded install, they would have to uninstall and reinstall and lose reading positions. That is why the keystore must be backed up.)

**Because the release key is also the upload key here:** the Play side is recoverable (the steps above), but the **sideloaded APK is not**: nobody could update an installed APK, and Google's developer-verification pages say that if you lose your signing key you cannot register your packages. A leaked release key is worse than a leaked separate upload key, because it also lets someone sign an APK that Android would accept as an update to the sideloaded app. That is the price of reusing one key; keep it backed up in three places (section 4).

## 7. Cutting a Play release

1. Merge everything to `main`; check CI is green.
2. Tag the merged commit on `main` with an **annotated** tag. The tag message becomes the GitHub Release notes:

   ```bash
   git checkout main && git pull --ff-only
   git tag -a v1.10.0 -m "Vach 1.10.0" -m "What changed in this release."
   git push origin v1.10.0
   ```

3. The *Release* workflow runs two jobs: the signed APK and GitHub Release (as before), and *Build signed Play bundle*, which uploads `vach-play-aab-v1.10.0` to the run's artifacts (kept 30 days) together with the R8 mapping file.
4. Download the artifact from the run's page (Actions → Release → the run → Artifacts), unzip, and upload `app-release.aab` in the Play Console (see [play/launch-checklist.md](play/launch-checklist.md)). Play also takes the R8 mapping from inside the bundle, so crash reports are readable.

A tag with a suffix (`v1.10.0-rc1`) builds everything too; mark it as a pre-release or use it for a testing track.

## 8. Trying the minified build before it goes anywhere

Every push builds `vach-release-test-NOT-FOR-UPLOAD` (Actions → the run → Artifacts): the real R8-minified code, signed with the debug key, installing as **Vach RT** (`com.vach.reader.releasetest`) beside the other builds. Use it to find minification problems on your phone. It can never be published: it is signed with a throw-away key and has a different app id.

## 9. What about people who already installed the GitHub APK?

Decided: the **release key is also the Play upload key** (see the top of this document). Play App Signing is still on, so **Google creates its own app signing key** and signs the copies Play delivers. That means:

- The Play copy and the GitHub APK have **different signatures**. Android will not update one with the other: a person who switches channel uninstalls first (reading positions and folder grants do not carry over).
- The alternative, **one signature everywhere**, is a different decision and is *not* what this project does: when creating the app in the Play Console you would choose to **upload your existing release key as the app signing key** (an export with Google's PEPK tool). Google would then hold a copy of that key, and it cannot be changed afterwards. If you ever want that, say so before you create the app in the Play Console.
- Both signing keys can be registered for developer verification ([launch-checklist.md](play/launch-checklist.md), section 11).

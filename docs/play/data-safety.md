# Play Console: Data safety form

Answers for **Policy → App content → Data safety**, derived from the code and the merged manifest. Where the console's wording may change, the *reason* is given so you can re-answer it correctly.

## Why the answers are "nothing collected"

Google defines *collecting* data as **transmitting it off the user's device** (and *sharing* as handing it to a third party). Vach cannot transmit anything:

| Fact | Where it is enforced |
|---|---|
| No `INTERNET` permission, and no permission at all except androidx's internal, signature-level receiver permission | `android/app/src/main/AndroidManifest.xml`; every CI build checks the **merged** manifest of the built APK (`Verify no INTERNET permission`, `verify-manifest-policy.sh`) |
| The web page may only load from itself | `index.html`: `Content-Security-Policy` with `connect-src 'self'`, `default-src 'self'` |
| Cleartext traffic forbidden | `network_security_config.xml`, `usesCleartextTraffic="false"` |
| No backup of app data (nothing is copied to Google Drive or another phone) | `allowBackup="false"` and `data_extraction_rules.xml` excluding everything |
| No analytics, advertising, crash-reporting or other SDK | `package.json` and `THIRD_PARTY_NOTICES.txt` list every dependency: React, pdf.js, mammoth, JSZip, DOMPurify, Capacitor, fonts, AndroidX. CI fails on an unknown licence, and the notices are regenerated from the lockfile |
| Files the user picks are read on the device only | `LibraryFolderPlugin.kt` reads through Android's document picker (read-only grants); nothing sends the bytes anywhere |

## The form, question by question

**Data collection and security**

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **No** |
| Is all of the user data collected by your app encrypted in transit? | Not asked once the first answer is No. (If shown: Yes / not applicable: no data leaves the device.) |
| Do you provide a way for users to request that their data is deleted? | Not asked once the first answer is No. (If shown: not applicable; everything is on the device and is removed by clearing storage or uninstalling.) |

Because the first answer is **No**, the console skips the per-category pages. For your own record, every category is **not collected and not shared**:

| Category | Collected | Shared | Note |
|---|---|---|---|
| Location (approximate, precise) | No | No | |
| Personal info (name, email, address, user IDs, phone, race, political/religious, sexual orientation, other) | No | No | No accounts |
| Financial info | No | No | No purchases |
| Health and fitness | No | No | |
| Messages (emails, SMS, other in-app messages) | No | No | |
| Photos and videos | No | No | Pictures inside a book are shown on screen only |
| Audio files, voice or sound recordings, music | No | No | |
| Files and docs | No | No | Books the user opens are read on the device and never leave it. Reading positions are kept on the device |
| Calendar, Contacts | No | No | |
| App activity (interactions, in-app search history, installed apps, other) | No | No | The "search in this book" index lives in memory and is discarded |
| Web browsing | No | No | |
| App info and performance (crash logs, diagnostics, other) | No | No | Vach has no crash reporter. Google Play's own Android vitals data comes from the Play Store, not from the app |
| Device or other IDs | No | No | |

**Privacy policy** (the field on the same page): the public URL of `docs/play/privacy-policy.md`, for example `https://bhagatshivam.github.io/Vach/play/privacy-policy` once GitHub Pages serves the `docs` folder (see [launch-checklist.md](launch-checklist.md)). Open the URL in a private browser window before pasting it.

## Related declarations on the same page (App content)

| Declaration | Answer |
|---|---|
| Ads | **No**, the app contains no ads |
| App access | **All functionality is available without any special access** (no login) |
| Target audience and content | Not designed for children; choose adult/general age groups (for example 18 and over) and say it does not appeal to children. Confirm in the console |
| News app | No |
| COVID-19 contact tracing or status | No |
| Government app | No |
| Financial features | No |
| Health apps | No |
| Advertising ID | **No**, the app does not use it (it has no ad SDK and does not declare the permission) |

## When this must be revisited

Re-answer the form **before** shipping any change that adds a permission, an SDK, a network call, a backup, a crash reporter or any account. CI's manifest policy check will already fail if a permission or an exported component appears unexpectedly.

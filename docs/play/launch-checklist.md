# Launch checklist: your first app on Google Play

Written for someone who has never published an app. Do the steps in order. Tick them off as you go. Items marked **you decide** are listed in the Phase 7 report.

> **The one thing that sets your schedule.** If your Google Play developer account is a **personal** account created **after 13 November 2023**, Google will not let you publish to production until you have run a **closed test with at least 12 testers who are opted in for 14 continuous days**. An **internal test does not count**. So **recruiting 12+ testers is the first thing to start**, before you build anything polished. Plan on about **three to four weeks** from "testers recruited" to "live".
> (An *organisation* account has no such rule but needs a D-U-N-S number. Google's own wording: [Play Console Help, "App testing requirements for new personal developer accounts"](https://support.google.com/googleplay/android-developer/answer/14151465): at least 12 testers opted in continuously for the 14 days before you apply.)

## 0. Decisions (already made)

- [x] **App id (package name): `com.vach.reader`**, kept. It is **permanent**: it can never be changed once the app exists on Play, and no other app may ever use it.
- [x] **Backup: off.** Nothing leaves the phone, no restore of reading positions on a new phone.
- [x] **Minimum Android version:** Android 7.0 (API 24).
- [x] **Contact email:** `vach.reader@gmail.com` (privacy policy, store listing, content-rating form). Use a mailbox you actually read; Google and users will write to it.
- [x] **Signing:** the existing **release key is also the Play upload key** (deliberate). Play App Signing stays on, so Google makes its own app signing key; the Play copy and the GitHub APK therefore have different signatures ([../release-signing.md](../release-signing.md#9-what-about-people-who-already-installed-the-github-apk)). You do not need to create a keystore or any new secret: the `.aab` job falls back to your `ANDROID_*` secrets.

## 1. Accounts and paperwork

- [ ] Create a Google Play developer account (play.google.com/console, one-time US$25 fee). Choose **personal** or **organisation** carefully: it cannot be switched.
- [ ] Complete **identity verification** (government ID; an address; a phone number; a contact email that will be shown publicly on the store page). Verification can take days. Start early.
- [ ] Turn on 2-step verification on the Google account that owns it.
- [ ] Do **not** buy anything else. A free app needs no payments profile.

## 2. Recruit your 12+ testers (start now, in parallel with the rest)

You need **at least 12 testers, opted in, for 14 continuous days**. Aim for **15 to 20**, because people drop out and the count must stay at 12 or more for the whole 14 days.

- [ ] Each tester needs an Android phone (Android 7.0 or newer) and a **Google account** (a Gmail address, or any account that can sign in to the Play Store).
- [ ] Collect their email addresses (the Google account they use on the phone). Put them in a spreadsheet: name, email, "opted in?", "date opted in", "still opted in?".
- [ ] Ask friends, family, colleagues, a book club, student groups, a subreddit of Android users or e-reader fans. Say honestly what you need: install the app, open it now and then over two weeks, tell you if anything breaks.
- [ ] Do not pay for testers or use a "tester exchange" scheme: Google can reject an application whose testers did not genuinely test.
- [ ] Tell testers what to try: add a folder with a book, open an EPUB, a PDF, a Word file, search inside a book, change theme and font, close and reopen to check "Continue reading".

## 3. Create the app in the Play Console

- [ ] **Create app**: name **Vach: Offline EPUB PDF Reader**, default language, **App**, **Free**, accept the declarations.
- [ ] **Privacy policy URL.** The policy in `docs/play/privacy-policy.md` is published by GitHub Pages from `main` / `/docs` (repository **Settings → Pages → Build and deployment → Deploy from a branch**). It must load at `https://bhagatshivam.github.io/Vach/play/privacy-policy`. Open it in a private window before pasting it into the Play Console. (If you choose another URL, change `PRIVACY_POLICY_URL` in `src/lib/appInfo.ts` too, so the About screen links to the right page.)
- [ ] **Store listing**: paste the texts from [store-listing.md](store-listing.md); upload the 512 px icon (`docs/play/assets/icon-512.png`), the feature graphic and 6 to 8 phone screenshots.
- [ ] **App content** (Policy → App content): Data safety ([data-safety.md](data-safety.md)), content rating ([content-rating.md](content-rating.md)), ads (none), app access (all available), target audience, news (no), and the other declarations listed in data-safety.md.
- [ ] **Release → Setup → App signing**: accept **Play App Signing** (it is on by default for new apps).

## 4. Get a signed bundle

No new key and no new secret: the `.aab` is signed with your existing release key (the four `ANDROID_*` secrets), which Play will treat as the **upload key** when you upload the first bundle. Make sure the release keystore is backed up in three places first ([../release-signing.md](../release-signing.md#4-back-it-up-do-this-before-anything-else)): it is both your sideload key and your Play upload key.

- [ ] Merge to `main`, CI green.
- [ ] Tag: `git tag -a v1.10.0 -m "Vach 1.10.0" -m "First Play release"` then `git push origin v1.10.0` (first Play version: use the next version number you want; the tag *is* the version).
- [ ] Actions → **Release** → the run → **Artifacts** → download `vach-play-aab-v1.10.0`, unzip, keep `app-release.aab`.
- [ ] Optional but wise: before the first upload, install the **release-test** APK from any CI run (artifact `vach-release-test-NOT-FOR-UPLOAD`, installs as **Vach RT**) and use it for a few minutes on your own phone to catch minification problems.

## 5. Internal test (a quick smoke test, does not count toward the 14 days)

- [ ] **Test and release → Testing → Internal testing → Create new release**, upload the `.aab`, release notes, **Save → Review → Start rollout**.
- [ ] Add yourself as a tester (a mailing list), open the opt-in link on your phone, install **from Google Play**, and use it for ten minutes. This proves the Play-signed install works (folder picking, opening each format, the About screen, themes).

## 6. Closed test: the 14-day clock

- [ ] **Test and release → Testing → Closed testing → Create track** (the default "Alpha" is fine) → **Create new release**. Upload the same (or a newer) `.aab`. Roll it out.
- [ ] **Testers** tab: create a list with your 12+ testers' emails (or use a Google Group). Save.
- [ ] Copy the **opt-in link** from the Testers tab and send it to every tester. **Each tester must open the link and tap "Become a tester"**, then install Vach from the Play Store link on that page. The 14 days only count for testers who are opted in.
- [ ] Write the **start date** in your spreadsheet. Check the Testers tab and the **Dashboard** now and then: the count of opted-in testers must stay at **12 or more, every day, for 14 days in a row**. If it drops, recruit more; the clock does not reset to zero for a dip, but you need 14 continuous days with 12 in. (If Google says otherwise on the Dashboard, follow the Dashboard.)
- [ ] During the 14 days: ask testers for feedback; read **Android vitals** (Quality) and the crash reports; fix real problems and ship a new tag to the **same closed track**. New releases do not restart the clock.
- [ ] Keep notes of what you tested and changed: the production application asks you about it.

## 7. The Play pre-launch report

Every time you upload to a testing track, Google automatically installs the app on a set of real devices and runs a robot through it. The result is under **Test and release → Pre-launch report** (it can take a few hours to appear).

- [ ] Open the report: **Stability** (crashes and ANRs on which devices), **Performance**, **Accessibility** (touch-target size, contrast and labels: this release fixed the ones the project's own check found), **Security** (the report flags known vulnerabilities in libraries) and **Screenshots** on many screen sizes.
- [ ] Understand its limit: the robot cannot operate Android's system file picker, so it usually sees an empty library and the About screen only. A clean report means "starts and does not crash". It does not prove the readers work; that is what your human testers are for.
- [ ] Fix anything marked as a crash; read warnings; ignore findings about things Vach does not use.

## 8. Apply for production access

- [ ] After **14 continuous days with 12+ opted-in testers**, the Dashboard shows **Apply for production**. Click it.
- [ ] Answer the questions honestly: how you recruited testers, what feedback you got, what you changed, why the app is ready. Use your notes.
- [ ] Google reviews the application. It can take several days. If it is declined, the reply says why; fix that and apply again.

## 9. The first production release (no staged rollout)

**A first release cannot be rolled out in stages.** Google's help says staged rollouts apply to *updates* only, and that for a first release the console shows no percentage option: "Start rollout to production" publishes the app to **everyone in the countries you choose** at once ([Play Console Help: Release app updates with staged rollouts](https://support.google.com/googleplay/android-developer/answer/6346149)). So plan for 100 % on day one:

- [ ] Everything in sections 5 to 8 is your safety net: the 14-day closed test with real people, the pre-launch report, and a few days on the release-test and Play-installed builds on your own phone. Do not start the production release while a known crash is open.
- [ ] **Production → Create new release**; upload the newest `.aab` (the tag version you want to ship); paste the "What's new" text; choose the **countries** (start with the ones you can support in English); **Review**; **Start rollout to production**. Google's review of a first release can take several days; the app goes live when it passes.
- [ ] **If something is badly wrong after launch:** you cannot halt a release that was not staged. Ship a fixed, higher version tag as fast as you can (the same steps as any update), and, if the problem is serious, **unpublish** the app from the store page while you fix it (people who already installed it keep it). Watch **Quality → Android vitals** and the reviews for the first week. Google's published "bad behaviour" thresholds are about 1.09 % of daily sessions with a user-perceived crash and 0.47 % with an ANR (check the console for today's numbers).

## 10. After launch

- [ ] Reply to reviews. Keep the privacy policy URL working.
- [ ] Every later **update**: tag a higher version; CI builds the bundle; upload it. Updates **can** use a staged rollout: start at 10 % (or 5 %), look at Android vitals and reviews for two or three days, then **Manage rollout → Update rollout** to 25 %, 50 %, 100 %. A problem: **Halt rollout**, fix, tag a higher version.
- [ ] Re-answer the Data safety and content-rating forms before shipping any change that touches data, permissions or networking.
- [ ] **Target API level.** Google requires apps to target the current Android API each year; new apps and updates must target API 36 or higher from 31 August 2026. Vach already targets 36 (`android/variables.gradle`). When Google announces the next level, raise `targetSdkVersion` and `compileSdkVersion`, rebuild and test.
- [ ] Keep the release keystore backups safe ([../release-signing.md](../release-signing.md)). If it is lost, Play can recover with **Request upload key reset**, but the sideloaded APK cannot be recovered.

## 11. Android developer verification (and the sideloaded APK's key)

Android is introducing **developer verification**: apps on certified Android devices (Android 8 / API 26 and up) must come from a verified developer. Facts from Google's pages, read 4 December 2026 (they change, so check the links before relying on any date):

- **Dates:** protections go live on **30 September 2026** for installs from participating stores in **Brazil, Indonesia, Singapore and Thailand** (that date has passed; I cannot see from these pages how far enforcement has actually got), and expand to all certified devices **globally in 2027**. Direct sideloading and stores that are not on Google's list are not covered by the September 2026 phase; ADB installs never need verification. Source: [Android developer verification](https://developer.android.com/developer-verification/guides) and its [FAQ](https://developer.android.com/developer-verification/guides/faq).
- **Where to register: the Play Console, not a separate console.** You will have a Play Console account, and Google's guide says that for developers distributing **both on and off Google Play**: "Use your existing Play Console account, where there will be new functionality to register your apps outside of Google Play and keys." Google's [Play Console page](https://developer.android.com/developer-verification/guides/google-play-console) says: "You can also use the Play Console to register apps you distribute outside of Google Play." The separate Android Developer Console is documented for developers who distribute **only** outside Play ([page](https://developer.android.com/developer-verification/guides/android-developer-console)), which is not you. Do **not** create an Android Developer Console account for Vach.
- **The Play copy is registered for you.** When you create the app in the Play Console, Google "automatically registers the package name and links it to your account", and with Play App Signing the Play copy is part of that automatic registration.
- **The sideloaded APK's key is the one thing to add yourself.** The sideloaded APK is signed with your release key (SHA-256 `76:4D:06:30:1A:99:9B:76:49:CF:C6:D6:B6:DC:D1:56:87:C1:16:25:89:55:9B:A5:C3:7B:8C:9C:35:F8:27:FF`, the value in `.github/release-cert.sha256` and the README). Once your Play Console account and app exist: open the Play Console, go to its **Android developer verification** page (Google's FAQ names it as where to see status), find the app `com.vach.reader`, and **add the release key's SHA-256 fingerprint** as a key for that package. Several keys can be registered for one package.
- **What Google's pages do not say**, so check on the screen rather than assume: the exact menu names for adding an outside-Play key in the Play Console (the guide uses the future tense, "there will be new functionality", while the Play page uses the present tense, and neither gives a date); whether the Play Console asks you to **prove ownership of the key** (the separate console does it by having you sign an APK with the key and upload it with a small snippet in the APK's assets folder; the pages do not say whether the Play Console does the same). If it asks for such a signed APK, tell me and I will make the one small CI change that produces it; do not hand-sign the public release.
- **If the key option is not visible yet:** nothing is lost. The Play copy is registered anyway, and the sideloaded APK keeps working outside the regions and stores that enforce verification, through Android's advanced flow or ADB. Check the Android developer verification page again after each Play Console update.
- **Keep the release keystore safe.** Google states: "If you lose your signing key you won't be able to register your packages." Because the release key is also your upload key, back it up in three places ([../release-signing.md](../release-signing.md#4-back-it-up-do-this-before-anything-else)).

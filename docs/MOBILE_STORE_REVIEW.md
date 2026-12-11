# 📱 Store review notes for the mobile app

What App Review (Apple) and Google Play's review need to know, and the text
to paste into each console. Plan: `docs/MOBILE_APP_PLAN.md` §2.2 (one app
with an admin area), §8 (phase 4, store release), §11 (personal developer
accounts) and §15 (admin access on a phone). Builds and submissions are
started by hand with the EAS CLI.

## ⚠️ Open before the first submission

§11 keeps contributions out of anything submitted for App Review from the
personal Apple account. The review account is a campaign owner, and owners
see More → Contributions; the app has no switch to hide it in a build yet.
Decide one before submitting from the personal account: a build-time switch
that hides Contributions in review builds (and the notes below drop it), or
a revised §11.

## 🔑 The review account

Reviewers get a **demo campaign account**: an owner of a demo campaign with
sites, a proposal open for a vote, team members and an invitation. Keep one
account for good (Google may review again at any time with what it has
stored): a password that isn't temporary, no code sent at sign-in, never
suspended. Type its email and password into the consoles yourself; they
never go into this repository or a ticket.

- It holds no platform-admin role, so the server never offers it Platform
  admin. Never give it one: an admin account signed in with a password still
  sees Platform admin, greyed out.
- Make its campaign a test one: no real donate page, no CRM connected, and
  contributions empty or made up.
- Its owner can invite people by email: with its password outside the
  company, that is a way to send email from the platform. Change the
  password after each review, and update it in both consoles.
- Check it signs in on the build being submitted, the day it's submitted.

## 📝 App Store Connect: App Review Information → Notes

> Sign in with the demo account (email and password). If the app offers to
> add a passkey, tap Not now. The account owns a demo campaign: Home, Sites,
> Votes, Activity and More are all available to it.
>
> The app also has an internal area, "Platform admin", for Campaign Sites
> staff. It is listed only for staff accounts, and opens only for one
> signed in with a passkey the staff member registered on our website, on a
> device with a screen lock. So we can't provide a login for it, and the
> demo account doesn't see it. It has no purchases and does nothing the web
> admin portal doesn't already let the same staff do (service alerts;
> looking up and suspending accounts, organizations and websites; app
> builds). If you'd like to see it, reply here and we'll send a video filmed
> on a staff device.
>
> Platform admin is blank in screenshots and screen recordings, and hidden
> in the app switcher, by design: it shows personal data.

If Contributions stays in the build, add: "Contributions (under More) asks
for the device's Face ID, fingerprint or passcode first, and is blank in
screenshots by design."

## 📝 Google Play Console: App content → App access

Choose **All or some functionality is restricted**, then add the demo
account with these instructions:

> Sign in with this email and password (no code is sent). If the app offers
> to add a passkey, tap Not now. The account owns a demo campaign; every tab
> is available to it. "Platform admin" is an internal area for Campaign
> Sites staff and isn't shown to this account. It is blank in screenshots by
> design.

The same Contributions line applies here if it stays in the build.

## 🖼️ Store screenshots

- Tablets: `.maestro/tablet/store-screenshots.yaml` runs on a development
  build against locally seeded demo data, not the review account
  (`docs/MOBILE_TABLET_QA.md`). Phones: by hand, with demo data.
- Never from Platform admin or contributions: they come out blank on a real
  build, and they hold personal data.

## ✅ Before each submission

- [ ] The demo account signs in on this build, and its campaign has a
      proposal open for a vote.
- [ ] The notes above still match the build (new tabs or areas named).
- [ ] Privacy labels (Apple) and Data safety (Google) still match what the
      app collects.
- [ ] The end-to-end flows pass on this build (`apps/mobile/README.md`,
      "End-to-end flows"); `admin.yaml` run on its own
      (`maestro test .maestro/admin.yaml`) with a staging staff account
      signed in with a passkey on a test phone, signed out afterwards.
- [ ] By hand, on an iPhone and an Android phone, in Platform admin and in
      contributions: a screenshot and a screen recording come out blank;
      the app switcher (a fast swipe up on iOS) and Android's recents show
      no data; on an iPad, rotate and resize the window with Platform admin
      open and check again; open a notification for contributions while
      they're open, go back, and check a screenshot is still blank.
- [ ] VoiceOver and TalkBack still reach the admin screens with capture
      blocked, and the tab labels fit at the largest text on a narrow phone.

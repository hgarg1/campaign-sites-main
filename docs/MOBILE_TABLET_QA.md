# Tablet QA and store assets (MOB-26)

The last story of the tablet epic (plan §14). MOB-19 to MOB-25 built the
layouts, rotation, pointer and keyboard, and the iPad app. This page lists
what is checked automatically and what has to be run on devices. Those runs
need simulators, emulators and store accounts that CI doesn't have.

## Checked on every change (CI)

| What | Where |
| --- | --- |
| Window classes, and layouts at 320, 375, 744, 1,024 and 1,366 points | `window-class`, `wide-windows`, `wide-navigation`, `split-view`, `windows` tests |
| 200% text on a tablet: the readable column and the list pane widen with the text (up to 1.5×), and list and detail sit side by side only while the item has room (otherwise the item gets its own screen, as iOS and Material do with accessibility sizes) | `tablet-text` test, `src/lib/split.ts` `splitLayout` |
| Text grows to 200%, tap targets are 44 points, controls are labelled | `accessibility` test (the whole app's source) |
| Rotation: iPhone portrait, iPad all four, Android tablets and unfolded foldables unlocked; a resize doesn't restart the Android screen | `windows` test, `plugins/resizable-windows.js` |
| Pointer and keyboard: system pointer, focus ring, Return in every field | `pointer-keyboard` test |
| iPad app settings, icon (1,024, no transparency), launch screen | `ipad` test |

## Run on devices before the first tablet release

Use a preview build, with the account described under "End-to-end flows" in
`apps/mobile/README.md`.

| Device | Run | Look for |
| --- | --- | --- |
| iPad Pro 13-inch simulator | `maestro test .maestro` and `.maestro/tablet/split-and-rotate.yaml` | the rail, list and item side by side, the switcher as a card |
| iPad (11-inch or mini) simulator | the same | portrait is medium width (bottom bar, item on its own screen); landscape splits |
| Pixel Tablet emulator | the same | as the 11-inch iPad: portrait is medium width (800 dp), landscape splits |
| A foldable emulator (Pixel Fold) | the same, folding and unfolding with an item open | the item stays open; inner screen splits in landscape |
| Each of the above at the largest text size | Settings → Display (iOS: Larger Accessibility Sizes) | nothing cut off; a 13-inch iPad in portrait shows the item on its own screen, and splits in landscape |
| Android, changing the text size with an item open | Settings → Display → Font size | Android restarts the app's screen for a text size change (Expo's default; the app doesn't claim `fontScale` in `configChanges`, so text is always measured afresh). Check that it comes back signed in and on the same tab; the open item may close. |
| A real iPad | by hand, from the README's MOB-25 list | passkey sign-in, Face ID / Touch ID / passcode, push, Split View, Slide Over, Stage Manager, a trackpad and Full Keyboard Access |
| Android with a Bluetooth keyboard | by hand | Tab reaches every control in order and the ring shows; Enter presses |

The phone flows run unchanged on tablets: they select by label, and the rail
has the same labels as the bottom bar. `open-site.yaml` leaves the share sheet
on iOS by tapping outside it, which also closes the iPad's popover.

## Store assets

`.maestro/tablet/store-screenshots.yaml` takes five screenshots per device
(home, a site, a vote, activity, and sites in portrait). It uses the
fictional demo campaign, never a real one:

| Store | Device | Size |
| --- | --- | --- |
| App Store | iPad Pro 13-inch simulator | 2,064 × 2,752 (the iPad size the App Store asks for once the app runs on iPad) |
| Google Play | a 7-inch tablet emulator | its own resolution |
| Google Play | a 10-inch tablet emulator | its own resolution |

The icon and launch screen are already in the app (`apps/mobile/assets/`).

## Google's large-screen app quality guidelines

| Area | Status |
| --- | --- |
| Configuration and continuity: rotation, folding and resizing keep the screen and what is open | Built (MOB-22, MOB-23). Check on the foldable and in a free-form window. |
| Multi-window and resizing, down to 320 points | Built (`resizeableActivity`, `configChanges`; layouts follow the window, not the device). Check in split screen. |
| Orientation: no lock on large screens (Android 16 ignores one there) | Built: phones portrait, screens 600 dp and wider unlocked |
| Layouts that use the space: navigation rail, list beside detail, a readable column, sheets as cards | Built (MOB-20 to MOB-22) |
| Keyboard: Tab order, a visible focus, Enter submits | Built (MOB-24). Check with a hardware keyboard. |
| Keyboard shortcuts | Not built (optional; they need native key commands) |
| Mouse and trackpad: hover states | Partly. React Native sends hover only on the web; on Android the system draws no pointer effect. Pressing works everywhere. |
| Stylus, drag and drop, camera | Not used by the app |

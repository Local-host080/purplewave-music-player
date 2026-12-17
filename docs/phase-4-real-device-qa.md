# Phase 4: real-device and accessibility QA — YouTube video prompt

Manual checks for the "YouTube is playing a different video" prompt (Phase D.3, phases 3–4.2) on real
phones and with screen readers.

**Status: every hardware test below is pending.** As of 2026-12-17 the prompt has been checked only in
automated tests: Vitest with a fake player, and Playwright device profiles in a desktop browser (iPhone SE, iPhone 15
portrait and landscape, iPad, Pixel 7, laptop). Those are simulations, not real-device results.

## Before you start

- Use a non-production build connected to the **Test_purplewave** Supabase project
  (`txoezowtmrhrltnkzpsw`). Do not test against production.
- Sign in with the test accounts. Together Mode needs the two authorised accounts on two devices.
- Make sure the admin switch for YouTube is **on** (the prompt never appears when it is off or unknown).
- Record the device model, OS version and browser version once per device in the results table (section D).
- Screen recordings are the most useful evidence (iOS: Control Centre → Screen Recording; Android: Quick
  Settings → Screen record).

### What correct behaviour looks like

- The prompt appears about **1–2 seconds** after a different video starts playing steadily in the YouTube player.
  It does not appear while PurpleWave itself is loading a song (allow up to about 3 seconds after a tap).
- Heading: **"YouTube is playing a different video"**, then the video's title and channel, then
  "PurpleWave still shows *current song*. Nothing changes unless you choose it."
- Buttons: **"Play this in PurpleWave"** and **"Dismiss"**.
- Nothing changes on its own: the bar's song, the queue, favourites, history, Personal playback and the
  Together room stay as they were until "Play this in PurpleWave" is tapped.
- No prompt appears if the video has no title available. That is expected; record it as a note, not a failure.

### How to get a different video into the YouTube player

The YouTube player decides what it offers; try in this order and note which one worked:

1. Let a song play to the end and tap a suggested video on YouTube's end screen.
2. Pause the video and tap a video under YouTube's "More videos".
3. If the player opens the YouTube app or a new tab instead, note it: that is not an in-player selection,
   and PurpleWave cannot see it.

## A. iPhone / iOS Safari

| ID | Test | Steps | Expected |
|---|---|---|---|
| A1 | Prompt appears | Open PurpleWave in Safari, sign in, play a song. Select a different video inside the YouTube player. | Prompt appears within about 1–2 s, with the correct title and channel. The bar still shows the original song. |
| A2 | Confirm keeps the position | With the prompt showing, note the video's time (e.g. 0:40). Tap "Play this in PurpleWave". | The bar now shows the selected video. Playback continues near the noted time (a short rebuffer is acceptable), not from 0:00. Prompt closes. |
| A3 | Dismiss changes nothing | Repeat A1, tap "Dismiss". Wait 10 s. | Prompt closes and does not come back for the same video. The bar, queue and favourites are unchanged. Nothing is adopted automatically. |
| A4 | No automatic adoption | Repeat A1 and do not answer the prompt for 30 s. | The prompt stays; the bar's song never changes by itself. |
| A5 | Together Mode (two devices) | Device 1 and Device 2 signed in with the two Together accounts, same song. On Device 1 select a different video in the player. | Before confirming: Device 2 is unchanged. After "Play this in PurpleWave" on Device 1: Device 2 switches to the same video once, near the same position. After "Dismiss" instead: Device 2 is unchanged. |
| A6 | Lock / switch apps | Show the prompt. Lock the phone (or switch to another app) for 10 s, then return. | The old prompt is gone on return. If the different video is still playing, a prompt can appear again only after fresh playback (about 1–2 s). No stale "Play this" action works. |
| A7 | Rotation | Show the prompt. Rotate to landscape, then back to portrait. | The prompt stays readable, both buttons visible and tappable, not covering the player bar, and clear of the dock where there is room. |
| A8 | Keyboard | Show the prompt, then tap the search field so the keyboard opens. | Both buttons remain reachable (scrolling inside the prompt if needed). No horizontal overflow. Closing the keyboard restores the layout. |
| A9 | Dock in four corners | Drag the dock to top-left, top-right, bottom-left, bottom-right; in each, show the prompt. | The prompt does not overlap the dock (it moves above or beside it). Where the screen is too small for both, it may overlap the dock but stays fully usable. |

## B. Android / Chrome

Repeat every test in section A, in Chrome on Android:

| ID | Same as | Android notes |
|---|---|---|
| B1 | A1 | |
| B2 | A2 | |
| B3 | A3 | |
| B4 | A4 | |
| B5 | A5 | Mixed pair (one iPhone, one Android) is also worth one run if available. |
| B6 | A6 | Also try the recent-apps switcher and the Home button. |
| B7 | A7 | |
| B8 | A8 | Gboard or the device's default keyboard; note which. |
| B9 | A9 | |

## C. Accessibility

### VoiceOver (iOS) — Settings → Accessibility → VoiceOver

| ID | Test | Steps | Expected |
|---|---|---|---|
| C1 | Region and heading | With VoiceOver on, cause a prompt (A1). | VoiceOver announces the new content. Swiping into the prompt reads a region/landmark with the heading "YouTube is playing a different video", then the title and note. |
| C2 | Button names | Swipe through the prompt. | Buttons read "Play this in PurpleWave, button" and "Dismiss, button". The two are clearly different. |
| C3 | Focus after closing | Double-tap "Dismiss". | Focus lands on the player bar's Play/Pause button (announced as "Play" or "Pause"), not on the top of the page. |
| C4 | Actions work | Cause a new prompt, double-tap "Play this in PurpleWave". | The video is adopted as in A2. Repeat with "Dismiss" as in A3. |
| C5 | Larger text | Settings → Accessibility → Display & Text Size → Larger Text at a large setting; show the prompt. | Text readable, no horizontal overflow, both buttons reachable (scrolling inside the prompt if needed). |

### TalkBack (Android) — Settings → Accessibility → TalkBack

| ID | Same as | TalkBack notes |
|---|---|---|
| C6 | C1 | |
| C7 | C2 | |
| C8 | C3 | |
| C9 | C4 | |
| C10 | C5 | Settings → Display → Font size (largest) and Display size (largest), separately and together. |

## D. Results

Fill one row per test per device. Result is **Pass**, **Fail** or **Not tested** (with the reason).
For each **Fail**, add exact reproduction steps below the table: device, starting screen, every tap, what was
expected, what happened, and the evidence file name.

### Devices

| Device label | Model | OS version | Browser and version | Screen reader | Tester | Date |
|---|---|---|---|---|---|---|
| iOS-1 | | | Safari | | | |
| iOS-2 (Together) | | | Safari | | | |
| AND-1 | | | Chrome | | | |
| AND-2 (Together) | | | Chrome | | | |

### Results

| ID | Device label | Result | Evidence (screenshot/recording) | Notes |
|---|---|---|---|---|
| A1 | iOS-1 | Not tested (pending real device) | | |
| A2 | iOS-1 | Not tested (pending real device) | | |
| A3 | iOS-1 | Not tested (pending real device) | | |
| A4 | iOS-1 | Not tested (pending real device) | | |
| A5 | iOS-1 + iOS-2 | Not tested (pending two real devices) | | |
| A6 | iOS-1 | Not tested (pending real device) | | |
| A7 | iOS-1 | Not tested (pending real device) | | |
| A8 | iOS-1 | Not tested (pending real device) | | |
| A9 | iOS-1 | Not tested (pending real device) | | |
| B1 | AND-1 | Not tested (pending real device) | | |
| B2 | AND-1 | Not tested (pending real device) | | |
| B3 | AND-1 | Not tested (pending real device) | | |
| B4 | AND-1 | Not tested (pending real device) | | |
| B5 | AND-1 + AND-2 | Not tested (pending two real devices) | | |
| B6 | AND-1 | Not tested (pending real device) | | |
| B7 | AND-1 | Not tested (pending real device) | | |
| B8 | AND-1 | Not tested (pending real device) | | |
| B9 | AND-1 | Not tested (pending real device) | | |
| C1 | iOS-1 (VoiceOver) | Not tested (pending real device) | | |
| C2 | iOS-1 (VoiceOver) | Not tested (pending real device) | | |
| C3 | iOS-1 (VoiceOver) | Not tested (pending real device) | | |
| C4 | iOS-1 (VoiceOver) | Not tested (pending real device) | | |
| C5 | iOS-1 (Larger Text) | Not tested (pending real device) | | |
| C6 | AND-1 (TalkBack) | Not tested (pending real device) | | |
| C7 | AND-1 (TalkBack) | Not tested (pending real device) | | |
| C8 | AND-1 (TalkBack) | Not tested (pending real device) | | |
| C9 | AND-1 (TalkBack) | Not tested (pending real device) | | |
| C10 | AND-1 (font/display size) | Not tested (pending real device) | | |

### Failure reports

<!-- Copy per failure:
**ID / device:**
**Starting state:** (signed-in account, mode, song, dock position, orientation)
**Steps:** 1. … 2. … 3. …
**Expected:**
**Actual:**
**Evidence:**
-->

## Already covered by automated tests (simulated, not real devices)

For reference only; these do not replace the checks above.

- Vitest (`src/iframeSelection.test.jsx`, `src/youtubeIframeSelection.test.js`, `src/iframePromptPlacement.test.js`,
  `src/YoutubeDock.test.jsx`): detection rules, no automatic adoption, clearing on song change, YouTube off,
  unknown settings and hidden tab, Dismiss, out-of-date offers, exactly one Together command at the kept
  position, Personal Mode saving, focus after closing, dock box publishing.
- Playwright profiles (`phase-d-e2e/e2e/iframe-prompt.spec.js`, fake YouTube player, Personal Mode only):
  prompt layout on six profiles, shorter viewport as a stand-in for the keyboard, 150% prompt text, keyboard Tab order,
  dock in four corners.
- Not covered anywhere yet: real YouTube end screens and suggestions, iOS/Android background suspension,
  real keyboards, real Together Mode across two devices, VoiceOver, TalkBack, system font scaling.

# PurpleWave release readiness

Phase 15, 25 December 2026. Covers the `testing` branch with the Phase 15 changes.

**Recommendation**

| For | Decision | Why |
|---|---|---|
| Real people testing on the Test site | **Go** | Automated tests, live Test access checks and the audit found no open blocker. |
| Production | **No-go for now** | Nobody has tested it on real phones or with two real people, and Production's database lacks five Test migrations the app needs. |

How sure each statement here is:

- **[Auto]** automated tests: simulated devices, a stand-in YouTube player and a stand-in server.
- **[Live]** checked against the real Test database or the deployed Test site.
- **[Not verified]** not yet checked with real users or devices.

## Architecture

- **App:** React 18 and Vite. Most logic is in `src/App.jsx`; room rules and the shared clock are in `src/togetherMode.js`; the floating player is `src/YoutubeDock.jsx`.
- **Playback:** the official YouTube IFrame player only. JioSaavn and Gaana are placeholders with no integration.
- **Backend:** Supabase (sign-in, PostgreSQL with row-level security, Realtime). There is no server code of our own.
- **Together Mode:** one database row per room holds the song, position and a command number. Every command goes through a database function that locks that row, so commands get one order. Each device measures the server's clock, follows the row, and corrects drift above 2 seconds. Who is present travels over a private channel per room.
- **Personal Mode:** playback, queue and history belong to the account and never touch a room.

## Completed phases

| Phase | What it added |
|---|---|
| Before 3 (pull requests 65–85) | Design system, redesigned screens, account-separated data, playlists, greetings |
| 3–4 | Presence on a private channel, reliable library |
| 5–6 | YouTube playback and dock, Together sync |
| 8, 10 | Personal Home, discovery and search |
| 11 | Start-up speed and recovery |
| 12 | Opt-in listening activity |
| 13–14 | Shared queue, Together polish |
| 15 | This audit: fixes below, no new features |

No merged pull request is labelled phase 7 or 9.

## Bugs fixed in Phase 15

Each has a test that failed before the fix. "Browser" tests are kept outside the repository.

| Bug | Effect | Test |
|---|---|---|
| Extra seek after a reload in Together Mode | The song jumped audibly in about 1 of 7 reloads | `togetherSync.test.jsx`, browser |
| Sign Out did nothing without a connection | The account stayed signed in, with no message | `accountIsolation.test.jsx`, browser |
| Late playlist answers reached the next account | Its screen could show the previous account's playlist or name it in a message | `libraryReliability.test.jsx` |
| "Removed" or "Shared" shown when nothing had changed | Misleading, if the partner had just deleted or unshared the playlist | `libraryReliability.test.jsx`, `playlists.test.js` |
| The previous email stayed in the sign-in form | Visible to the next person | `accountIsolation.test.jsx` |
| Shuffle and Repeat carried over to the next account | Wrong playback order | `accountIsolation.test.jsx` |
| Home and Explore scrolled sideways on 361–380 px phones | Page wobbled by 3 px | browser only |
| One long playlist name widened the whole sidebar list | Song counts and shared icons were cut off | browser only |

**The clock-skew failure was not about clocks.** After a reload the saved song starts loading before the room answers, so it starts about 1.4 seconds behind. The app ignored a gap that small, loading time then pushed it past the 2-second limit, and a correcting seek followed. It happened as often with perfectly equal clocks. No timeout or assertion was changed.

| | Before | After |
|---|---|---|
| Existing clock test | 2 of 30 failed | 0 of 40 |
| Runs with an extra seek, clocks 20 s apart | 5 of 30 | 0 of 50 |
| Runs with an extra seek, clocks equal | 5 of 40 | 0 of 50 |

## Test results

| Suite | Result |
|---|---|
| Node | 248 of 248 |
| Vitest | 458 of 458, three runs in a row |
| Production build | Passes |
| Browser suites, phases 6, 8 and 10–15 | 94 of 94 |
| Browser suite, phase 5 (Chrome, Safari and phone profiles) | 353 passed, 132 do not apply to their device, 1 failed only under load (below) |
| Simultaneous queue changes on PostgreSQL 17 | 10 of 10 checks |
| `npm audit` | 0 vulnerabilities |

The browser suites need Playwright, which is not a project dependency, so they are kept outside the repository.

**Tests that failed now and then, and why:**

- *20 tests in `togetherSync.test.jsx` at once.* One test simulates two minutes of playback and came near Vitest's 5-second real-time limit. On a busy computer it went over and broke every test after it. Lowering the limit reproduced exactly those 20. These suites now have a longer real-time limit; everything they assert runs on a simulated clock.
- *Phase 11, "connection drops in the middle of a song".* The stand-in player could start a song just after it was paused. The stand-in is fixed; the test failed once more in 140 repeats, which is not explained.
- *Phase 6, real YouTube player.* YouTube sometimes refuses a video ("error 150") when a test plays it again and again: 1 of 50 starts in a separate check. The app shows that message and a link to YouTube.
- *Phase 5, one Safari navigation test.* It times out when several Safari engines share the computer, before and after this phase. Alone it passes every time.

**Real YouTube player [Auto].** Two simulated devices with the real player stayed 0.05 to 0.84 seconds apart after joining, seeking, pausing and changing song.

**Simultaneous changes [Auto].** `scripts/sharedQueueConcurrency.mjs` opens up to 24 separate connections to a local PostgreSQL 17 running this repository's queue migration. In 200 rounds of each collision, 2 to 20 calls were confirmed to be waiting on the same room at the same moment. No song was lost, duplicated, played twice or brought back. With the lock removed on purpose, 7 of the 10 checks fail. The four functions are identical to those on Test.
**[Not verified]:** simultaneous requests through the live Supabase API. The available connector runs calls one after another.

**Layout [Auto].** Every page, menu, playlist and queue panel was checked at 320, 361, 375, 380, 390, 430, 820, 1024 and 1366 px: no sideways scrolling, every button reachable, and nothing trapped behind the player.

**Speed [Auto].** On a simulated slow phone the sign-in screen appears in about 1.8 s and Home content in about 3.2 s, unchanged by this phase. The first load transfers about 163 kB of JavaScript and makes 5 Supabase requests. After 8 mode switches and 8 account switches there was still one room connection, one regular request every 15 seconds, and no growth in listeners or page elements.

## Security and privacy

- **[Live]** A signed-out visitor is refused on all 15 tables, the room and queue functions, and both presence channels.
- **[Live]** A partner, a member of the other room and an outsider cannot read, change, delete or take over an account's favourites, history, playback, preferences or private playlists (`supabase/proposals/20261225_test_account_isolation.test.sql`, run and rolled back).
- **[Live]** Row-level security is on for every table. Rooms, queues and presence are open only to that room's two members.
- **[Live]** The deployed Test site calls only Test_purplewave.
- **[Auto]** Signing out or switching accounts clears favourites, history, playback, search, playlists, queue and preferences from the screen, including when an answer arrives late.
- **[Auto]** Listening activity is off until switched on, and only the room partner receives it.
- No secrets are in the repository. The YouTube key is public by design and restricted by website address.

Recommended, but not changed because these are dashboard or hosting settings:

1. **Public sign-up is open on Test.** Anyone can create an account through the Supabase API, although the app has no sign-up form. Such an account sees no one's data. Switch it off in Supabase → Authentication, and check Production too.
2. Leaked-password protection is off in Supabase.
3. The site sends no Content-Security-Policy or anti-framing header.

## Known limitations

- Signing out offline signs out that device only. Its session on the server stays valid until it expires.
- On short phones the floating player covers part of the page. It can be moved or hidden, and everything can be scrolled clear of it.
- "Report a problem" in `docs/tester-guide.md` appears only on `-git-` preview addresses, not on the permanent Test site.
- Playlist changes by a partner appear when the Library is opened or the app regains focus, not instantly.
- YouTube decides which videos can be embedded and shows its own ads. Search depends on the daily YouTube quota.
- Phones may pause YouTube when the screen locks or the app is in the background. The app cannot prevent that.
- Supabase reports 33 policy-speed warnings and 5 missing indexes. They do not matter at this size, and fixing them needs a migration.
- Four early tables are unused (`pw_playlist`, `pw_shared_favorites`, `pw_presence`, `pw_watch_consents`). Only the two testers can open them.

## Database

Phase 15 made **no database change**. Test_purplewave has 11 migrations; the last is `shared_queue`.

| Needed by the app | Test | Production (from the repository's records, not checked in this phase) |
|---|---|---|
| Admin switches, owner-only personal data, live room updates | Yes | Yes |
| `room_presence_private_channel` | Yes | **No** |
| `shared_playlists`, `shared_playlist_rename`, `shared_playlist_delete` | Yes | **No** |
| `shared_queue` | Yes | **No** |

## Test deployment

- Site: https://purplewave-preview.vercel.app, built by Vercel from `testing`.
- Database: Test_purplewave (`txoezowtmrhrltnkzpsw`).
- Builds that would point a preview at Production stop on purpose. Feature-branch previews therefore fail; that is expected.

## Before Production

Each step needs the owner's separate approval.

1. Finish the two checklists below and fix what they find.
2. Back up the Production database.
3. Prepare Production versions of the missing migrations. **Do not run the Test files as they are:** `shared_queue` replaces the room function with one that lists Test's room members, and Production has its own.
4. Apply them, then run the access tests adapted to Production's accounts.
5. In Supabase, review sign-up and leaked-password protection.
6. Check that Production's Vercel settings hold Production's Supabase address and a YouTube key that allows its website address.
7. Merge `testing` into `main`, confirm which database the live site uses, and keep the previous deployment ready to restore.

## Checklist: one person, real devices [Not verified]

On an iPhone (Safari), an Android phone (Chrome) and a laptop:

- [ ] Sign in. Search, play, pause, seek, next and previous all work, with sound.
- [ ] The first tap on Play starts the song.
- [ ] A song ends and the next one starts by itself.
- [ ] Lock the phone for a minute, then unlock. The app shows the true state and Play works.
- [ ] Take a call, or switch apps, and come back.
- [ ] Turn on flight mode during a song, then turn it off. Playback recovers.
- [ ] Drag the player to each corner, hide it, bring it back, and rotate the phone.
- [ ] Nothing sits under the notch or the home bar. The keyboard does not cover the search box.
- [ ] The phone's Back button closes panels before leaving the app.
- [ ] Sign out and sign in as someone else. Nothing of the first account shows.

`docs/phase-4-real-device-qa.md` has the detailed test for the "different video" prompt.

## Checklist: two people, Together Mode [Not verified]

Two people, two devices, ideally on different networks:

- [ ] Both see that the other is here, and see it change when one leaves.
- [ ] Play, pause, seek and next from either side arrive within about 2 seconds.
- [ ] Listen side by side for a whole song: no jumps and no growing echo.
- [ ] One person reloads during a song. It continues in step, without an extra jump.
- [ ] Both press Next at the same moment. The room moves on by one song.
- [ ] Both add songs at the same moment. Both lists match, in the same order.
- [ ] One removes a song while the other plays it. It never comes back.
- [ ] The person who started the song closes the app. The queue carries on for the other.
- [ ] One person goes offline for a minute and returns to the right song.
- [ ] One switches to Personal Mode. Neither hears the other's changes.
- [ ] Share a playlist, rename it, then stop sharing. The other person's Library follows.
- [ ] Turn listening activity on and off. The partner sees the song only while it is on.

## Running the simultaneous-change test

It needs PostgreSQL 17 on this computer and the `pg` package, neither of which the app uses. It refuses any other computer's database and creates its own, named `pw_concurrency`.

```bash
npm install --no-save pg
PG_URL=postgres://postgres:PASSWORD@127.0.0.1:5432/postgres node scripts/sharedQueueConcurrency.mjs
```

`ROUNDS=200` runs longer. `BREAK=lock` removes the lock, and the checks must then fail.

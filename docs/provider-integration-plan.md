# Provider integration plan: JioSaavn → Gaana → YouTube

## Current strategy: YouTube only (decided 2026-12-18)

YouTube is the only active provider. JioSaavn and Gaana are paused until an authorised integration
exists: the code keeps them as unconfigured placeholders (`isConfigured()` is `false`), so the
manager skips them whatever the shared switches say, and no network call is made for them.
Admin Settings shows them as "Unavailable; authorised integration required" and cannot switch
them on. The manager, priority order, adapters and switches stay in place for a future legitimate
provider. Wrapper findings (JioSaavn policy; Gaana wrappers all decrypt stream paths) are above.

## Off switch

One device setting covers JioSaavn and Gaana together; it never covers YouTube. Admins also have
shared switches for all three providers (see "Admin provider switches" below).

| Layer | How to stop | Effect | Status |
|---|---|---|---|
| In the app | One tap (`setExternalEnabled(false)`) | Per device, no redeploy | Logic built; button comes in Phase 6 |
| Build | Leave `VITE_JIOSAAVN_API_BASE` / `VITE_GAANA_API_BASE` unset | All users, needs redeploy | Phase 3–4 |
| Hosting | Disable the Cloudflare Worker | All users, no redeploy; the app falls back | Phase 3 |

The shared Admin switches in Supabase now stop a provider on every device; see below.

## Structure (`src/providers/`)

| File | Role |
|---|---|
| `providerManager.js` | Priority order, fallback, timeouts, outage cooldown, cancellation |
| `providerSettings.js` | Device off switch, combined with the shared Admin switches |
| `globalProviderSettings.js` | Loads the shared Admin switches; falls back to the last saved copy; unknown means off |
| `trackModel.js` | Track shape, ID parsing, matching, de-duplication |
| `providerError.js` | Shared error with `code` and `provider` |
| `youtubeAdapter.js` | Wraps the existing `youtubeProvider.js` |
| `jiosaavnProvider.js`, `gaanaProvider.js` | Placeholders that report "not configured" |

The app uses the manager to decide which providers are usable (see "Admin provider switches").

## Phases

| Phase | Work | Touches existing UI | Done when |
|---|---|---|---|
| 2 | Structure and off switch | No | Unit tests and both builds pass |
| 3 | JioSaavn adapter, small cache, Worker deploy files (not deployed) | No | Mocked tests pass; live check script provided |
| 4 | Gaana adapter; ask before adding hls.js | No | Same as Phase 3 |
| 5 | YouTube duration lookup for matching | No | Cross-provider matching works from a YouTube track |
| 6 | One `<audio>` engine behind existing controls; off-switch button | Yes | Dock regression tests pass; switching off stops external audio at once |
| 7 | Combined search, badges, filters, stored IDs | Yes | Old saved YouTube IDs still play |
| 8 | Together Mode (inspect schema read-only first) | Yes | Two-client test passes |
| 9 | Final verification | No | Automated, browser and device results reported separately |

## Still to do in Phase 6

- The off switch is checked between steps. Audio already playing, or a start still pending,
  must be stopped by the engine when the button is tapped.
- The engine must report `autoplay_blocked` and `stream_expired` as `ProviderError` codes.

## Phases 3 and 4 are blocked

Both candidate APIs get their stream links by decrypting protected fields with hardcoded
keys (source read on 2026-12-13; not run live):

| API | Where | What it does |
|---|---|---|
| `shnwazdev/shnwazdev-jiosaavn-api` | `src/common/helpers/link.helper.ts` | DES decryption of `encrypted_media_url` |
| `notdeltaxd/Gaana-API` | `src/utils/crypto.ts` | AES decryption of `stream_path` |

This breaks the brief's rule against bypassing encryption of protected media, so neither
is to be used for playback. Hosting the decryption on a Worker instead of in the browser
does not change that. No adapter, deploy files or `AGENTS.md` exception were added.
A replacement source has to provide playback through an official API or player.

## Official embeds (checked 2026-12-13)

- **JioSaavn:** no public embed player or developer sign-up was found. Its
  [API policy](https://www.jiosaavn.com/corporate/api-policy) (updated 11.08.2026) limits
  the API to JioSaavn and partners with issued credentials. It also forbids combining its
  content with another service and playing one source to several simultaneous listeners,
  which rules out the YouTube fallback and Together Mode even with access.
- **Gaana:** not verified. Its site blocks the tools used for this check, and searches
  found no embed documentation.

## Free alternatives (checked 2026-12-13)

- **Audius:** searched its public API for ten mainstream songs (seven from the app's list,
  three Hindi). None of the top four results for any song was an upload by the original
  artist; those seen were covers, remixes or third-party re-uploads. Re-uploads may be
  unlicensed, so they are not a substitute. API terms: not verified (page returned 403).
- **Jamendo:** not searched, because the API needs a registered client ID. Its
  [API terms](https://devportal.jamendo.com/api_terms_of_use) say all API content is under
  Creative Commons licences and non-commercial use is free, so major-label releases are not
  expected.

Neither is a replacement for mainstream music. Staying with YouTube is the recommendation.

## Admin provider switches (Admin work, Phases 1–4, December 2026)

These phases are separate from the numbered phases above.

| Phase | Work | Status |
|---|---|---|
| 1 | `globalProviderSettings.js`: shared switches, saved copy, fail-safe | Done |
| 2 | Supabase proposal `supabase/proposals/20261214_admin_provider_switches*.sql` | Applied to Test_purplewave only |
| 3 | `AdminSettings.jsx`: Admin-only switches, verified by `pw_is_admin` | Done; browser-checked with 4 accounts |
| 4 | Switches gate the real search and playback path | Done; see below |

### How the switches reach playback

A provider is usable only when it is configured, its shared Admin switch is on, and (for JioSaavn
and Gaana) its device switch is on. `App.jsx` asks `providerManager.activeProviderIds()`, in the
fixed order JioSaavn → Gaana → YouTube. JioSaavn and Gaana report "not configured", so today the
answer is either `['youtube']` or nothing.

When YouTube is not usable, song taps, play/pause, Next/Previous, queue, autoplay, search and
incoming room updates do not start YouTube, and nothing is published to the room. When it is
usable, the existing YouTube path runs unchanged.

Shared switches load on sign-in, when the tab becomes visible, and after an Admin change. If a
load fails, the last saved copy is used; with no saved copy every provider stays off.

### Why real song taps do not use `play()`

Browsers only let a page start media during **user activation**: inside the click or tap handler,
or for a short time after it. iOS Safari is the strictest. `playTrack`, `togglePlay` and
`startRemotePlayback` therefore call the official player's `loadVideoById()` / `playVideo()`
synchronously in the handler.

`providerManager.play()` awaits `resolvePlayback()` and, for providers other than the track's own,
a network search before it calls `startPlayback()`. Playback would start after one or more awaits,
and after a network round trip the activation may have expired, leaving a blocked start on phones.
With YouTube the only playable provider there is also nothing to fall back to. The synchronous path
is kept deliberately; `play()` (fallback, timeouts, cooldowns, cancellation) is used only by its
own tests and the preview test panel.

### Future design: `playFromGesture()`

Needed once a second provider can really play. Not built.

1. **Decide synchronously.** In the tap handler, take the first usable provider in priority order
   that can start **without a network call**: the track's own provider, or a match already cached
   from search (Phase 7 stored IDs). Resolution must be cached ahead of time; nothing is awaited.
2. **Start synchronously.** Call that provider's start function inside the handler: `audio.play()`
   on one shared `<audio>` element, or `loadVideoById()` on the YouTube player.
3. **Unlock the other engine in the same handler.** If the start can fail over to another engine,
   prime it during the same gesture (for example `audio.play()` then `audio.pause()` on the shared
   element) so a later asynchronous start is allowed. YouTube iframe playback cannot be primed this
   way; a fallback *to* YouTube may still need one more tap, which the existing tap-to-start prompt
   already covers.
4. **Fall back asynchronously.** Hand the started attempt to the manager's existing loop
   (`step()`, timeouts, cooldowns, `AbortController`) as attempt one. If it fails, continue with
   the next usable provider exactly as `play()` does today.
5. **Report honestly.** If the browser refuses a start (`autoplay_blocked`), stop and show the
   tap-to-start prompt instead of trying other providers.
6. **Together Mode.** Publish the room command only after a provider confirms playback, and publish
   only provider-independent state (the shared song), so both devices can choose providers locally.

### Known blocker for Together Mode tests on Test_purplewave

`src/roomAuthorization.js` hard-codes the two **production** account IDs. Test_purplewave's room
policies and `pw_publish_room_command` allow its own two tester accounts, whose IDs differ. Against
Test_purplewave the app therefore shows "Not authorized for this room" for both testers, and
Together Mode cannot be tested end to end from a test build. This is a test-environment mismatch,
not a production defect; it was left unchanged. Fixing it (for example, an environment-specific
allowlist) needs separate owner approval.


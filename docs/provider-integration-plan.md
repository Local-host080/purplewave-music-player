# Provider integration plan: JioSaavn → Gaana → YouTube

## Off switch

One setting covers JioSaavn and Gaana together. YouTube cannot be switched off.

| Layer | How to stop | Effect | Status |
|---|---|---|---|
| In the app | One tap (`setExternalEnabled(false)`) | Per device, no redeploy | Logic built; button comes in Phase 6 |
| Build | Leave `VITE_JIOSAAVN_API_BASE` / `VITE_GAANA_API_BASE` unset | All users, needs redeploy | Phase 3–4 |
| Hosting | Disable the Cloudflare Worker | All users, no redeploy; the app falls back | Phase 3 |

A switch that stops **both people's** devices with one tap needs shared state in Supabase.
That is a migration proposal for owner review, not part of the current structure.

## Structure (`src/providers/`)

| File | Role |
|---|---|
| `providerManager.js` | Priority order, fallback, timeouts, outage cooldown, cancellation |
| `providerSettings.js` | Off switch |
| `trackModel.js` | Track shape, ID parsing, matching, de-duplication |
| `providerError.js` | Shared error with `code` and `provider` |
| `youtubeAdapter.js` | Wraps the existing `youtubeProvider.js` |
| `jiosaavnProvider.js`, `gaanaProvider.js` | Placeholders that report "not configured" |

Nothing in the UI imports the manager yet, so the app behaves as before.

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

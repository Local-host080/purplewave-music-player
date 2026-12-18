# Preview diagnostics

Diagnostics start automatically on Git branch preview hosts containing `-git-` under `*.vercel.app`. The production hostname `purplewave-music-player.vercel.app` is excluded. Local development is off by default; enable it with `VITE_PW_DIAGNOSTICS=1` and restart Vite. To disable diagnostics on a preview, append `?pwDiagnostics=0` and reload.

Events are sanitized and held in memory only; there is no telemetry and nothing is uploaded automatically. The logger retains at most 1,000 events and 256 KiB of serialized event data, trims long strings and nested payloads, and throttles pointer movement. The report includes a random QA session ID and random per-app client ID, browser/platform, viewport/orientation/timezone, playback and room-command state, runtime errors, and dock pointer/bounds events. It does not include account IDs, form values, tokens, authorization headers, emails, room credentials, or request query strings.

> **Exported reports can identify a tester.** Redaction removes credentials and contact details, but a report still contains listening and device context that can be linked back to a person: YouTube video IDs and playback/seek history (listening activity), Together Mode room state, command IDs and sequence numbers, browser and platform, screen and viewport size, orientation, language, and timezone offset. Raw identifiers in free-form values (for example a room UUID outside a URL) are not redacted. Review a report before sharing it, share it only with the people doing QA, and delete it when the QA task is done.

On a preview, open **Settings → Preview diagnostics → Export QA report**. This downloads a JSON report (schema version 2) with a readable single-client timeline and structured events to the tester's device. Nothing is uploaded; closing/reloading the page clears the in-memory buffer. Local development can be disabled by unsetting `VITE_PW_DIAGNOSTICS` and restarting Vite.

Testers can also open the side menu and choose **Report a problem**, which saves the same report. The report includes the build's commit, and failed sign-ins are recorded by error code only.

## Current limits

This PR does not add an ingestion endpoint, durable private report storage, upload batching/retry, cross-device pairing/merged timelines, or a GitHub Actions artifact index. Those require an authenticated, preview-only private destination and retention policy; browser code must not contain a GitHub or Vercel write token, and no production database is used. Until that destination and pairing flow exist, QA reports require an explicit local download and cannot be retrieved automatically by reviewers.

The automated tests cover browser-family detection, redaction (including whole-word form-data key matching, so `platform`/`formFactor` are kept), size/count bounds, pointer sampling/ownership, runtime listener cleanup, and the mounted dock event wiring. They do not substitute for Playwright/Brave Shields or physical iOS/Android testing.

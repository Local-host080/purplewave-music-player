# PurpleWave Music Player

A responsive React + Vite music-player frontend with a Spotify-inspired dark-purple design.

## Run locally

1. Install Node.js 18 or newer.
2. Unzip the project and open a terminal in this folder.
3. Run:

   ```bash
   npm install
   npm run dev
   ```

4. Open the local URL printed by Vite (usually http://localhost:5173).

## YouTube search setup (optional)

The app includes a small demo catalogue so the interface works immediately. To search all of YouTube:

1. Create a project in Google Cloud Console.
2. Enable **YouTube Data API v3** and create an API key.
3. Copy `.env.example` to `.env`.
4. Add your key:

   ```env
   VITE_YOUTUBE_API_KEY=your_api_key_here
   ```

5. Restart the Vite dev server.

For a public deployment, do not expose an unrestricted API key. Restrict it by HTTP referrer in Google Cloud Console or proxy search requests through a backend.

## Playback notes

Playback uses the official YouTube embedded player (`youtube-nocookie.com`). YouTube controls its playback rules and any ads shown in the player; this app does not remove or bypass YouTube ads. The compact embedded player is kept visually unobtrusive, but the official player may require visible controls or user interaction depending on browser and YouTube policies.

The current UI includes demo tracks, search, likes, recently played, local playlists, queue, shuffle/repeat toggles, volume UI, keyboard shortcuts (Space / arrow keys), and responsive layouts. Some playback controls are frontend controls and are not yet synchronized with the embedded iframe's actual playback state; a follow-up integration step can wire these through the YouTube IFrame Player API.


## Automated Together Mode tests

Run `npm test` to execute the deterministic transition tests used by the production room synchronization flow. These tests do not require Supabase credentials, network access, or a YouTube iframe. Two-device integration checks remain necessary for real Realtime/RPC ordering and playback.
The `npm test` script runs all Node.js regression tests in the repository.

When a local playback action happens before the Together room finishes reconnecting, PurpleWave keeps the latest intent and publishes it after the authoritative room row is observed. This avoids silently dropping the action during initial room setup.

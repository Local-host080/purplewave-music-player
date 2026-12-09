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

## Automated tests

Run the deterministic Together Mode transition tests with `npm test`. They use Node's built-in test runner and do not require Supabase credentials, network access, or a YouTube iframe.

The tests cover the pure transition rules and FIFO command queue. Integration checks still need two signed-in devices and the configured Together room: duplicate real YouTube `ENDED` callbacks, server-assigned sequence ordering between devices, stale RPC/Realtime delivery, Personal-to-Together switching, and Personal Mode isolation against live room updates.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { isAllowedRoomUser } from './roomAuthorization.js';
import { resolveYoutubePlaybackEvent, getPlaybackDisplayState, AUTOPLAY_CONFIRM_MS } from './youtubePlaybackEvents.js';
import { claimRoomEndedEvent, checkRoom, nextRoomRetryDelay, ROOM_STATUS_TEXT } from './togetherMode.js';
import { createYouTubeProvider } from './providers/youtubeProvider.js';
import YoutubeDock from './YoutubeDock.jsx';
import DemoSources from './DemoSources.jsx';
import { useBackToClose } from './useBackToClose.js';

import { createDiagnostics, createPointerDiagnostics, detectBrowser, installBrowserDiagnostics, attachDiagnosticsDownload, shouldEnableDiagnostics } from './diagnostics.js';

import {
  Search, Home, Compass, Library, Heart, Clock3, Plus, Play, Pause,
  SkipBack, SkipForward, Shuffle, Repeat, Volume2, VolumeX, ListMusic,
  MoreHorizontal, Music2, Headphones, X, Youtube, Disc3, Menu
} from 'lucide-react';

const demoTracks = [
  { id: 'JGwWNGJdvx8', title: 'Shape of You', artist: 'Ed Sheeran', duration: '4:23' },
  { id: 'fHI8X4OXluQ', title: 'Blinding Lights', artist: 'The Weeknd', duration: '3:20' },
  { id: 'TUVcZfQe-Kw', title: 'Levitating', artist: 'Dua Lipa', duration: '3:23' },
  { id: 'kJQP7kiw5Fk', title: 'Despacito', artist: 'Luis Fonsi', duration: '4:41' },
  { id: '2Vv-BfVoq4g', title: 'Perfect', artist: 'Ed Sheeran', duration: '4:39' },
  { id: 'CevxZvSJLk8', title: 'Roar', artist: 'Katy Perry', duration: '3:43' },
  { id: 'YQHsXMglC9A', title: 'Hello', artist: 'Adele', duration: '4:55' },
  { id: 'OPf0YbXqDm0', title: 'Uptown Funk', artist: 'Mark Ronson ft. Bruno Mars', duration: '4:30' },
];

const ROOM_ID = 'purplewave-private';
const thumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const readStore = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const formatTime = seconds => {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
};
const parseDuration = value => {
  if (!value || !String(value).includes(':')) return 0;
  const [minutes, seconds] = String(value).split(':').map(Number);
  return minutes * 60 + seconds;
};

const APP_SNAPSHOT_KEY = 'purplewave-session-recovery-v1';
const readAppSnapshot = () => readStore(APP_SNAPSHOT_KEY, {});
// Older saves left the first song played out of the queue, which sent Previous to the wrong song.
const restoreQueue = saved => {
  if (!Array.isArray(saved)) return [];
  const missing = demoTracks.filter(t => !saved.some(s => s.id === t.id));
  return saved.length && missing.length === 1 ? [...saved.slice(0, demoTracks.indexOf(missing[0])), missing[0], ...saved.slice(demoTracks.indexOf(missing[0]))] : saved;
};

function App() {
  const [session, setSession] = useState(null);
const [loginEmail, setLoginEmail] = useState('');
const [loginPassword, setLoginPassword] = useState('');
const [loginError, setLoginError] = useState('');
  const [tracks] = useState(demoTracks);
  const [current, setCurrent] = useState(() => readAppSnapshot().current || demoTracks[0]);
  const [playing, setPlaying] = useState(() => Boolean(readAppSnapshot().playing));
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [error, setError] = useState('');
  const [liked, setLiked] = useState(() => readStore('pw-liked', []));
  const [recent, setRecent] = useState(() => readStore('pw-recent', []));
  const [playlists, setPlaylists] = useState(() => readStore('pw-playlists', [{ id: 'mix', name: 'My Playlist', ids: [] }]));
  const [activeView, setActiveView] = useState(() => readAppSnapshot().activeView || 'Home');
  const [queueOpen, setQueueOpen] = useState(false);
  const [queue, setQueue] = useState(() => restoreQueue(readAppSnapshot().queue));
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(70);
  const [mobileNav, setMobileNav] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  useBackToClose(playerExpanded, () => setPlayerExpanded(false));
  const [toast, setToast] = useState('');
  const [playlistTrack, setPlaylistTrack] = useState(null);
  const [roomStatus, setRoomStatus] = useState('Connecting room...');
  const [roomReady, setRoomReady] = useState(false);
  const [playbackMode, setPlaybackMode] = useState('together');
  const [shareActivity, setShareActivity] = useState(true);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [playbackPosition, setPlaybackPosition] = useState(() => Math.max(0, Number(readAppSnapshot().position) || 0));
  const [currentTime, setCurrentTime] = useState(() => Math.max(0, Number(readAppSnapshot().position) || 0));
  const [trackDuration, setTrackDuration] = useState(0);
  const [playerReady, setPlayerReady] = useState(false);
  const [videoDisplayMode, setVideoDisplayMode] = useState('compact');
  const [youtubeDock, setYoutubeDock] = useState(() => readStore('pw-youtube-dock-v1', { left: null, top: null, hidden: false, side: 'right' }));
  const [playerError, setPlayerError] = useState('');
  const [needsUserPlay, setNeedsUserPlay] = useState(false);
  const playbackDisplay = getPlaybackDisplayState({ playing, needsUserPlay });
  const [remoteSeekRequest, setRemoteSeekRequest] = useState(null);
  const playerRef = useRef(null);
  const youtubePlayerRef = useRef(null);
  const lastLoadedVideoRef = useRef(null);
  // Keep the latest requested track/play intent available to asynchronous YouTube events.
  // A delayed PAUSED event from the previous video must not cancel a new track load.
  const activeVideoIdRef = useRef(current?.id || null);
  const playbackIntentRef = useRef(Boolean(readAppSnapshot().playing));
  const recoveryStateRef = useRef({});
  const lastRoomCommandSeqRef = useRef(-1);
  const roomControllerIdRef = useRef(null);
  const roomPlaybackCommandRef = useRef(null);
  const endedTransitionRef = useRef(new Set());
  const handleTrackEndedRef = useRef(null);
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY;
  const searchRequestRef = useRef(0);
  const youtubeProvider = useMemo(() => createYouTubeProvider({ apiKey }), [apiKey]);
  const diagnosticsRef = useRef(null);
  const pointerDiagnosticsRef = useRef(null);
  const diagnosticsDownloadRef = useRef(null);
  const localDiagnosticsOptIn = import.meta.env.DEV && import.meta.env.VITE_PW_DIAGNOSTICS === '1';
  const isVercelPreview = import.meta.env.PROD && /\.vercel\.app$/i.test(window.location.hostname) && window.location.hostname !== 'purplewave-music-player.vercel.app';
  const previewDiagnosticsEnabled = shouldEnableDiagnostics({ isProduction: import.meta.env.PROD, hostname: window.location.hostname, search: window.location.search, localOptIn: localDiagnosticsOptIn });
  // Test panel only: local development and Git branch previews, never the live sites.
  const demoSourcesEnabled = import.meta.env.DEV || (isVercelPreview && window.location.hostname.includes('-git-'));
  if (previewDiagnosticsEnabled && !diagnosticsRef.current) {
    const browser = detectBrowser(navigator.userAgent, navigator);
    const gitRef = import.meta.env.VITE_GIT_COMMIT_REF;
    const gitSha = import.meta.env.VITE_GIT_COMMIT_SHA;
    diagnosticsRef.current = createDiagnostics({ environment: {
      browser: browser.browser,
      platform: browser.platform,
      deployment: isVercelPreview ? 'vercel-preview' : 'local-opt-in',
      deploymentOrigin: window.location.origin,
      branch: typeof gitRef === 'string' && /^[A-Za-z0-9._/-]{1,100}$/.test(gitRef) ? gitRef : undefined,
      commit: typeof gitSha === 'string' && /^[0-9a-f]{7,40}$/i.test(gitSha) ? gitSha : undefined,
      appVersion: import.meta.env.MODE,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      screen: { width: window.screen?.width || 0, height: window.screen?.height || 0 },
      orientation: window.screen?.orientation?.type || (window.innerWidth > window.innerHeight ? 'landscape' : 'portrait'),
      timezoneOffsetMinutes: new Date().getTimezoneOffset(),
      online: navigator.onLine,
      language: navigator.language,
    } });
    pointerDiagnosticsRef.current = createPointerDiagnostics(diagnosticsRef.current);
  }
  useEffect(() => {
    const logger = diagnosticsRef.current; if (!logger) return;
    const removeRuntimeListeners = installBrowserDiagnostics(logger, window);
    const visibility = () => logger.record('runtime', 'visibility', { state: document.visibilityState });
    const network = () => logger.record('network', navigator.onLine ? 'online' : 'offline');
    const resize = () => logger.record('viewport', 'resize', { width: window.innerWidth, height: window.innerHeight, orientation: window.screen?.orientation?.type || (window.innerWidth > window.innerHeight ? 'landscape' : 'portrait') });
    const focus = () => logger.record('runtime', 'focus');
    const blur = () => logger.record('runtime', 'blur');
    document.addEventListener('visibilitychange', visibility); window.addEventListener('online', network); window.addEventListener('offline', network); window.addEventListener('resize', resize); window.visualViewport?.addEventListener('resize', resize); window.addEventListener('orientationchange', resize); window.addEventListener('focus', focus); window.addEventListener('blur', blur);
    logger.record('app', 'mounted');
    return () => { removeRuntimeListeners(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('online', network); window.removeEventListener('offline', network); window.removeEventListener('resize', resize); window.visualViewport?.removeEventListener('resize', resize); window.removeEventListener('orientationchange', resize); window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); };
  }, []);
  useEffect(() => {
    if (!diagnosticsRef.current || !diagnosticsDownloadRef.current) return;
    return attachDiagnosticsDownload(diagnosticsRef.current, diagnosticsDownloadRef.current, () => ({ playbackMode, roomReady, roomStatus, playerReady, currentVideoId: current?.id || null, playing, viewport: { width: window.innerWidth, height: window.innerHeight }, dock: { hidden: youtubeDock.hidden, side: youtubeDock.side, left: youtubeDock.left, top: youtubeDock.top } }));
  }, [settingsOpen, playbackMode, roomReady, roomStatus, playerReady, current?.id, playing, youtubeDock]);



useEffect(() => {
  let active = true;
  supabase.auth.getSession().then(({ data }) => {
    if (active) setSession(data.session);
  });

  const { data: listener } = supabase.auth.onAuthStateChange(
    (_event, session) => {
      if (active) setSession(session);
    }
  );

  return () => {
    active = false;
    listener.subscription.unsubscribe();
  };
}, []);

useEffect(() => {
  if (!session?.user?.id) {
    setRoomReady(false);
    setRoomStatus('Sign in to join the room');
    return;
  }
  if (!isAllowedRoomUser(session.user.id)) {
    setRoomStatus('Not authorized for this room');
    setRoomReady(false);
    return;
  }

  let active = true;
  let retryTimer = null;
  let retryAttempt = 0;

  // Bounded: a hung lookup times out, and failures retry on a fixed schedule before reporting unavailable.
  const refreshRoomState = async () => {
    clearTimeout(retryTimer);
    const result = await checkRoom(supabase.from('pw_room').select('*').eq('id', ROOM_ID).maybeSingle());
    if (!active) return;
    diagnosticsRef.current?.record('together', 'room-check', { result: result.kind, attempt: retryAttempt });
    if (result.kind === 'connected') {
      retryAttempt = 0;
      applyRoomState(result.row);
      return;
    }
    // A live Realtime subscription is not proof that the room row exists.
    // Keep Together Mode closed until an authoritative row is observed.
    setRoomReady(false);
    if (result.kind === 'error') console.error('Could not reload PurpleWave room:', result.message);
    const delay = nextRoomRetryDelay(result.kind, retryAttempt);
    if (delay === null) {
      setRoomStatus(result.kind === 'unprovisioned' ? ROOM_STATUS_TEXT.unprovisioned : ROOM_STATUS_TEXT.unavailable);
      return;
    }
    setRoomStatus(result.kind === 'timeout' ? ROOM_STATUS_TEXT.timeout : ROOM_STATUS_TEXT.error);
    retryAttempt += 1;
    retryTimer = setTimeout(refreshRoomState, delay);
  };

  const applyRoomState = (row) => {
    diagnosticsRef.current?.record('together', 'room-state-received', { commandId: row?.command_id || null, sequence: Number(row?.command_seq ?? 0), commandType: row?.command_type || null, videoId: row?.current_video_id || null, isPlaying: Boolean(row?.is_playing), updatedAt: row?.updated_at || null });
    if (!row || !active || playbackMode !== 'together') return;
    // Any authoritative row proves the room is reachable, including a duplicate of the row already
    // applied. Setting this only after the sequence checks left a reconnect's refresh stuck on
    // "Checking Together room..." until the next room command (#36).
    setRoomStatus(ROOM_STATUS_TEXT.connected);
    setRoomReady(true);

    // Ignore duplicate or out-of-order room events. The database assigns each
    // command an atomic sequence number, so older realtime deliveries cannot
    // roll the player back.
    const incomingSeq = Number(row.command_seq ?? 0);
    if (incomingSeq < lastRoomCommandSeqRef.current) {
      diagnosticsRef.current?.record('together', 'room-state-ignored', { reason: 'stale-sequence', sequence: incomingSeq, latestSequence: lastRoomCommandSeqRef.current });
      return;
    }
    if (incomingSeq === lastRoomCommandSeqRef.current && lastRoomCommandSeqRef.current !== -1) {
      diagnosticsRef.current?.record('together', 'room-state-ignored', { reason: 'duplicate-sequence', sequence: incomingSeq });
      return;
    }
    lastRoomCommandSeqRef.current = incomingSeq;
    roomControllerIdRef.current = row.command_by || null;
    roomPlaybackCommandRef.current = {
      videoId: row.current_video_id || null,
      commandSeq: incomingSeq,
      commandId: row.command_id || null,
    };

    if (row.current_video_id) {
      activeVideoIdRef.current = row.current_video_id;
      const knownTrack = [...demoTracks, ...results].find(
        (track) => track.id === row.current_video_id
      );
      setCurrent(knownTrack || {
        id: row.current_video_id,
        title: 'Shared YouTube song',
        artist: 'PurpleWave Together',
        duration: 'YouTube',
      });
    }

    const savedPosition = Math.max(0, Number(row.playback_position) || 0);
    const updatedAtMs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
    const elapsedSinceUpdate = row.is_playing && updatedAtMs
      ? Math.max(0, (Date.now() - updatedAtMs) / 1000)
      : 0;
    const targetPosition = savedPosition + elapsedSinceUpdate;
    setPlaybackPosition(targetPosition);
    // A room update can change the position without changing the video ID.
    // Keep an explicit remote seek request so the already-loaded player seeks too.
    if (row.current_video_id) {
      setRemoteSeekRequest({
        videoId: row.current_video_id,
        position: targetPosition,
        eventId: row.command_id || `${incomingSeq}-${row.updated_at || ''}`, 
      });
    }
    playbackIntentRef.current = Boolean(row.is_playing);
    setPlaying(Boolean(row.is_playing));
  };

  const connectRoom = async () => {
    const initial = await checkRoom(supabase.from('pw_room').select('*').eq('id', ROOM_ID).maybeSingle());

    if (!active) return;

    if (initial.kind === 'error' || initial.kind === 'timeout') {
      if (initial.kind === 'error') console.error('Could not load PurpleWave room:', initial.message);
      setRoomStatus(initial.kind === 'timeout' ? ROOM_STATUS_TEXT.timeout : ROOM_STATUS_TEXT.error);
      // Subscribe anyway; SUBSCRIBED triggers a bounded refresh that retries the lookup.
    }

    if (initial.row) applyRoomState(initial.row);

    const channel = supabase
      .channel('purplewave-room-changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'pw_room',
          filter: `id=eq.${ROOM_ID}`,
        },
        (payload) => applyRoomState(payload.new)
      )
      .subscribe((status) => {
        diagnosticsRef.current?.record('together', 'channel-status', { status });
        if (status === 'SUBSCRIBED') {
          // Subscription success only confirms the channel, not that the room
          // exists or that we loaded its authoritative playback state.
          setRoomReady(false);
          setRoomStatus(ROOM_STATUS_TEXT.checking);
          retryAttempt = 0;
          // Close the read-before-subscribe gap and recover state after reconnects.
          refreshRoomState();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRoomReady(false);
          setRoomStatus(ROOM_STATUS_TEXT.error);
        } else if (status === 'CLOSED' && active) {
          setRoomReady(false);
          setRoomStatus(ROOM_STATUS_TEXT.disconnected);
        }
      });

    return channel;
  };

  let roomChannel = null;
  connectRoom().then((channel) => {
    roomChannel = channel;
    if (!active && roomChannel) supabase.removeChannel(roomChannel);
  });

  return () => {
    active = false;
    clearTimeout(retryTimer);
    if (roomChannel) supabase.removeChannel(roomChannel);
  };
}, [session?.user?.id, playbackMode]);

function makeRoomCommandId() {
  try { return window.crypto?.randomUUID?.() || `pw-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  catch { return `pw-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

async function publishRoomCommand(track, position, shouldPlay, commandType) {
  const commandId = makeRoomCommandId();
  const authorized = isAllowedRoomUser(session?.user?.id);
  if (!authorized || !roomReady) {
    diagnosticsRef.current?.record('together', 'command-skipped', { commandId, commandType, reason: authorized ? 'room-not-ready' : 'not-authorized' });
    return;
  }
  const requestStartedAt = performance.now();
  diagnosticsRef.current?.record('together', 'command-send', { commandId, commandType, videoId: track?.id || null, shouldPlay: Boolean(shouldPlay), position: Math.round(Number(position) || 0), roomReady });
  const { data, error } = await supabase.rpc('pw_publish_room_command', {
    p_room_id: ROOM_ID,
    p_video_id: track?.id || null,
    p_position: Math.max(0, Number(position) || 0),
    p_is_playing: Boolean(shouldPlay),
    p_command_type: commandType,
    p_command_id: commandId,
  });
  if (error) {
    diagnosticsRef.current?.record('together', 'command-failed', { commandId, commandType, message: error.message });
    console.error(`Could not sync PurpleWave ${commandType}:`, error.message);
    setToast('Could not sync with Cuttu');
    return;
  }
  const row = Array.isArray(data) ? data[0] : data;
  diagnosticsRef.current?.record('together', 'command-ack', {
    commandId: row?.command_id || commandId,
    sequence: row?.command_seq == null ? null : Number(row.command_seq),
    commandType,
    latencyMs: Math.max(0, Math.round(performance.now() - requestStartedAt)),
    isPlaying: row?.is_playing == null ? Boolean(shouldPlay) : Boolean(row.is_playing),
  });
  if (row?.command_seq != null) {
    lastRoomCommandSeqRef.current = Math.max(lastRoomCommandSeqRef.current, Number(row.command_seq));
    roomControllerIdRef.current = row.command_by || session.user.id;
    roomPlaybackCommandRef.current = {
      videoId: row.current_video_id || track?.id || null,
      commandSeq: Number(row.command_seq),
      commandId: row.command_id || null,
    };
  }
}

async function publishRoomState(track, shouldPlay, commandType = 'playback') {
  if (!session?.user?.id) return;
  const position = track?.id === current?.id && youtubePlayerRef.current
    ? Number(youtubePlayerRef.current.getCurrentTime?.() || 0) : 0;
  if (playbackMode === 'personal') {
    const { error } = await supabase.from('pw_personal_playback').upsert({
      user_id: session.user.id, current_video_id: track?.id || null,
      title: track?.title || null, artist: track?.artist || null,
      thumbnail: track?.thumbnail || (track?.id ? thumb(track.id) : null),
      playback_position: position, is_playing: Boolean(shouldPlay), updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) { console.error('Could not save personal playback:', error.message); setToast('Could not save personal playback'); }
    return;
  }
  await publishRoomCommand(track, position, shouldPlay, commandType);
}

function sendYouTubeCommand(command) {
  const player = youtubePlayerRef.current;
  if (!player) return;
  if (command === 'playVideo') player.playVideo?.();
  if (command === 'pauseVideo') player.pauseVideo?.();
}

// Load YouTube's official IFrame Player API and create one player per device.
useEffect(() => {
  if (!session) return;

  const createPlayer = () => {
    if (!window.YT?.Player || !playerRef.current || youtubePlayerRef.current) return;
    youtubePlayerRef.current = new window.YT.Player('purplewave-youtube-player', {
      videoId: current?.id || demoTracks[0].id,
      playerVars: {
        enablejsapi: 1,
        origin: window.location.origin,
        playsinline: 1,
        rel: 0,
      },
      events: {
        onReady: (event) => {
          diagnosticsRef.current?.record('youtube', 'player-ready', { videoId: current?.id || null });
          setPlayerReady(true);
          setPlayerError('');
          event.target.setVolume(muted ? 0 : volume);
          // The load effect below cues the current track. Cueing here used the track from when the player was
          // created, which could be older than the one restored since.
        },
        onStateChange: (event) => {
          diagnosticsRef.current?.record('youtube', 'player-state', { state: event.data, actualPlaying: event.data === window.YT.PlayerState.PLAYING, desiredPlaying: playbackIntentRef.current, videoId: event.target?.getVideoData?.()?.video_id || null, currentVideoId: activeVideoIdRef.current });
          const eventVideoId = event.target?.getVideoData?.()?.video_id || null;
          const action = resolveYoutubePlaybackEvent({
            state: event.data,
            playingState: window.YT.PlayerState,
            activeVideoId: activeVideoIdRef.current,
            eventVideoId,
            playbackIntent: playbackIntentRef.current,
          });
          if (action === 'ignore') return;
          if (action === 'playing') {
            playbackIntentRef.current = true;
            setPlaying(true);
            setNeedsUserPlay(false);
            setPlayerError('');
          } else if (action === 'paused' || action === 'ended') {
            playbackIntentRef.current = false;
            setPlaying(false);
            if (action === 'ended') handleTrackEndedRef.current?.(event.target);
          }
        },
        onAutoplayBlocked: () => {
          diagnosticsRef.current?.record('youtube', 'autoplay-blocked', { videoId: activeVideoIdRef.current, intent: playbackIntentRef.current });
          setNeedsUserPlay(true);
        },
        onError: (event) => {
          diagnosticsRef.current?.record('youtube', 'player-error', { code: event.data, videoId: event.target?.getVideoData?.()?.video_id || null });
          const messages = {
            2: 'This YouTube video ID is invalid.',
            5: 'YouTube could not play this video in the embedded player.',
            100: 'This video is unavailable, private, or has been removed.',
            101: 'The video owner does not allow playback on other websites.',
            150: 'The video owner does not allow playback on other websites.'
          };
          const message = messages[event.data] || `YouTube player error (${event.data}).`;
          setPlayerError(message);
          setNeedsUserPlay(false);
          console.error('YouTube player error:', event.data, message);
        },
      },
    });
  };

  if (window.YT?.Player) {
    createPlayer();
  } else {
    let script = document.querySelector('script[data-purplewave-youtube-api]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.dataset.purplewaveYoutubeApi = 'true';
      document.head.appendChild(script);
    }
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      createPlayer();
    };
  }

  return () => {
    youtubePlayerRef.current?.destroy?.();
    youtubePlayerRef.current = null;
    lastLoadedVideoRef.current = null;
    setPlayerReady(false);
  };
}, [Boolean(session)]);

// Load a changed track. Remote playback may need one local tap on mobile.
useEffect(() => {
  const player = youtubePlayerRef.current;
  if (!playerReady || !player || !current?.id) return;
  if (lastLoadedVideoRef.current === current.id) return;

  const startSeconds = Math.max(0, Number(playbackPosition) || 0);
  lastLoadedVideoRef.current = current.id;
  setPlayerError('');
  if (playing && typeof player.loadVideoById === 'function') {
    // Leave needsUserPlay alone: the play/pause effect below re-runs for the new video and flags a
    // blocked start only if PLAYING has not arrived after its grace period. Setting it here marked every
    // next-track load as blocked and flashed Play in the bar until the iframe reported PLAYING.
    player.loadVideoById({ videoId: current.id, startSeconds });
  } else if (typeof player.cueVideoById === 'function') {
    player.cueVideoById({ videoId: current.id, startSeconds });
    setNeedsUserPlay(false);
  }
}, [playerReady, current?.id, playbackPosition, playing]);

// Apply a remote seek even when this device already has the same YouTube video loaded.
// This uses the official IFrame API and does not alter or hide the YouTube player.
useEffect(() => {
  if (!remoteSeekRequest || !playerReady || !youtubePlayerRef.current) return;
  if (remoteSeekRequest.videoId !== current?.id) return;

  const player = youtubePlayerRef.current;
  if (lastLoadedVideoRef.current === remoteSeekRequest.videoId) {
    player.seekTo?.(Math.max(0, Number(remoteSeekRequest.position) || 0), true);
  }
  setRemoteSeekRequest(null);
}, [remoteSeekRequest, playerReady, current?.id]);

// Keep remote play/pause changes in sync. A blocked mobile autoplay shows a tap-to-start prompt.
useEffect(() => {
  const player = youtubePlayerRef.current;
  if (!playerReady || !player || !current?.id) return;
  if (playing) {
    player.playVideo?.();
    // getPlayerState() is still UNSTARTED/BUFFERING right after playVideo(), so checking it immediately
    // flagged every start as blocked. Ask for a tap only if PLAYING has not arrived after a grace period.
    const confirmTimer = setTimeout(() => {
      if (player.getPlayerState?.() !== window.YT?.PlayerState?.PLAYING) setNeedsUserPlay(true);
    }, AUTOPLAY_CONFIRM_MS);
    return () => clearTimeout(confirmTimer);
  } else {
    player.pauseVideo?.();
    setNeedsUserPlay(false);
  }
}, [playerReady, playing, current?.id]);

// Keep the local time display fresh without writing to the database every second.
useEffect(() => {
  const timer = window.setInterval(() => {
    const player = youtubePlayerRef.current;
    if (player?.getCurrentTime) setCurrentTime(player.getCurrentTime() || 0);
    if (player?.getDuration) setTrackDuration(player.getDuration() || 0);
  }, 500);
  return () => window.clearInterval(timer);
}, []);


useEffect(() => {
  youtubePlayerRef.current?.setVolume?.(muted ? 0 : volume);
}, [muted, volume]);

const handleLogin = async (e) => {
  e.preventDefault();
  setLoginError('');

  const { error } = await supabase.auth.signInWithPassword({
    email: loginEmail,
    password: loginPassword,
  });

  if (error) setLoginError(error.message);
  else setLoginPassword('');
};

const handleLogout = async () => {
  await supabase.auth.signOut();
};
// Load this account's private preferences and favourites from Supabase.
useEffect(() => {
  if (!session?.user?.id || !isAllowedRoomUser(session.user.id)) return;
  let cancelled = false;
  const loadAccountData = async () => {
    setPreferencesReady(false);
    const [prefsResult, favoritesResult] = await Promise.all([
      supabase.from('pw_user_preferences').select('playback_mode, share_activity').eq('user_id', session.user.id).maybeSingle(),
      supabase.from('pw_favorites').select('video_id, title, artist, thumbnail').eq('user_id', session.user.id).order('created_at', { ascending: false })
    ]);
    if (cancelled) return;
    if (prefsResult.error) console.error('Could not load PurpleWave preferences:', prefsResult.error.message);
    if (prefsResult.data) {
      setPlaybackMode(prefsResult.data.playback_mode || 'together');
      setShareActivity(prefsResult.data.share_activity ?? true);
    }
    if (favoritesResult.error) console.error('Could not load favourites:', favoritesResult.error.message);
    else setLiked((favoritesResult.data || []).map(row => ({ id: row.video_id, title: row.title, artist: row.artist || '', duration: 'YouTube', thumbnail: row.thumbnail || thumb(row.video_id) })));
    setPreferencesReady(true);
  };
  loadAccountData();
  return () => { cancelled = true; };
}, [session?.user?.id]);

async function savePreferences(next = {}) {
  if (!session?.user?.id) return;
  const values = {
    user_id: session.user.id,
    playback_mode: next.playback_mode ?? playbackMode,
    share_activity: next.share_activity ?? shareActivity,
    updated_at: new Date().toISOString()
  };
  const { error } = await supabase.from('pw_user_preferences').upsert(values, { onConflict: 'user_id' });
  if (error) { console.error('Could not save preferences:', error.message); setToast('Could not save your settings'); return false; }
  return true;
}

async function changePlaybackMode(mode) {
  if (mode === playbackMode) return;
  diagnosticsRef.current?.record('mode', 'change-request', { from: playbackMode, to: mode });
  const ok = await savePreferences({ playback_mode: mode });
  if (!ok) return;
  setPlaybackMode(mode);
  diagnosticsRef.current?.record('mode', 'changed', { to: mode });
  if (mode === 'personal' && session?.user?.id) {
    const { data, error } = await supabase.from('pw_personal_playback').select('*').eq('user_id', session.user.id).maybeSingle();
    if (error) console.error('Could not load personal playback:', error.message);
    if (data?.current_video_id) {
      activeVideoIdRef.current = data.current_video_id;
      playbackIntentRef.current = Boolean(data.is_playing);
      setCurrent({ id: data.current_video_id, title: data.title || 'Saved song', artist: data.artist || '', duration: 'YouTube', thumbnail: data.thumbnail || thumb(data.current_video_id) });
      setPlaybackPosition(Number(data.playback_position) || 0);
      setPlaying(Boolean(data.is_playing));
    } else {
      playbackIntentRef.current = false;
      setPlaying(false);
      setPlaybackPosition(0);
    }
  } else if (mode === 'together') {
    const { data, error } = await supabase.from('pw_room').select('*').eq('id', ROOM_ID).maybeSingle();
    if (error) console.error('Could not reload Together Room:', error.message);
    if (data?.current_video_id) {
      const found = [...demoTracks, ...results].find(t => t.id === data.current_video_id);

      // The shared room is authoritative in Together Mode. If Cuttu is
      // currently playing, estimate the live position from the last room
      // update rather than using this account's Personal Mode position.
      const savedPosition = Math.max(0, Number(data.playback_position) || 0);
      const updatedAtMs = data.updated_at ? new Date(data.updated_at).getTime() : 0;
      const elapsedSinceUpdate = data.is_playing && updatedAtMs
        ? Math.max(0, (Date.now() - updatedAtMs) / 1000)
        : 0;
      const sharedPosition = savedPosition + elapsedSinceUpdate;

      // Force the YouTube player to load the shared timestamp even when
      // the shared video has the same ID as the previous personal video.
      lastLoadedVideoRef.current = null;
      activeVideoIdRef.current = data.current_video_id;
      playbackIntentRef.current = Boolean(data.is_playing);
      setCurrent(found || {
        id: data.current_video_id,
        title: 'Shared YouTube song',
        artist: 'PurpleWave Together',
        duration: 'YouTube'
      });
      setPlaybackPosition(sharedPosition);
      setPlaying(Boolean(data.is_playing));
    } else {
      lastLoadedVideoRef.current = null;
      setPlaying(false);
      setPlaybackPosition(0);
    }
  }
  setToast(mode === 'together' ? 'Together Mode enabled' : 'Personal Mode enabled');
}

async function changeActivityPrivacy(share) {
  const ok = await savePreferences({ share_activity: share });
  if (ok) { setShareActivity(share); setToast(share ? 'Listening activity is shared' : 'Listening activity is private'); }
}

useEffect(() => {
  const checkSupabase = async () => {
    try {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/auth/v1/health`,
        {
          headers: {
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          },
        }
      );

      console.log(
        'Supabase connection:',
        response.ok ? 'Connected!' : 'Not connected'
      );
    } catch (error) {
      console.error('Supabase connection error:', error);
    }
  };

  checkSupabase();
}, []);
  useEffect(() => localStorage.setItem('pw-recent', JSON.stringify(recent)), [recent]);
  useEffect(() => localStorage.setItem('pw-playlists', JSON.stringify(playlists)), [playlists]);

  // Keep the latest state in a ref so the recovery timer itself stays alive.
  useEffect(() => {
    recoveryStateRef.current = { current, playing, activeView, queue, currentTime, playbackPosition };
  });

  // Keep a small recovery snapshot so Android tab discard/reload does not
  // send the user back to the default screen or forget the selected track.
  useEffect(() => {
    const saveSnapshot = () => {
      const state = recoveryStateRef.current;
      const livePosition = Number(youtubePlayerRef.current?.getCurrentTime?.());
      const fallbackPosition = state.currentTime || state.playbackPosition || 0;
      const position = Number.isFinite(livePosition) && livePosition >= 0 ? livePosition : fallbackPosition;
      try {
        localStorage.setItem(APP_SNAPSHOT_KEY, JSON.stringify({
          current: state.current, playing: state.playing, activeView: state.activeView,
          queue: state.queue, position, savedAt: Date.now()
        }));
      } catch (error) { console.warn('Could not save PurpleWave recovery state:', error); }
    };
    const onVisibilityChange = () => { if (document.visibilityState === 'hidden') saveSnapshot(); };
    window.addEventListener('pagehide', saveSnapshot);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = window.setInterval(saveSnapshot, 2000);
    return () => { saveSnapshot(); window.removeEventListener('pagehide', saveSnapshot); document.removeEventListener('visibilitychange', onVisibilityChange); window.clearInterval(timer); };
  }, []);

  // A restored tab may have lost its YouTube iframe while Android was locked.
  // Never force background autoplay; offer a user-gesture resume instead.
  useEffect(() => {
    const onPageShow = () => {
      if (playing) setNeedsUserPlay(true);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [playing]);

  useEffect(() => {
    const onKey = e => {
      if (e.target.matches('input')) return;
      if (e.code === 'Space') { if (e.target.closest?.('button, a, select')) return; e.preventDefault(); togglePlay(); }
      if (e.code === 'ArrowRight') nextTrack();
      if (e.code === 'ArrowLeft') previousTrack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A short screen is left scrolled down to the Sign in button; open the app at the top.
  useEffect(() => { if (session?.user?.id) window.scrollTo?.(0, 0); }, [session?.user?.id]);

  useEffect(() => {
    if (!current) return;
    setRecent(prev => [current, ...prev.filter(t => t.id !== current.id)].slice(0, 20));
  }, [current?.id]);

  useEffect(() => {
    if (!session?.user?.id || !current?.id || !preferencesReady) return;
    supabase.from('pw_listening_history').insert({ user_id: session.user.id, video_id: current.id, title: current.title, artist: current.artist || '', thumbnail: current.thumbnail || thumb(current.id) })
      .then(({ error }) => { if (error) console.error('Could not save listening history:', error.message); });
  }, [current?.id, session?.user?.id, preferencesReady]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 2200);
    return () => clearTimeout(timer);
  }, [toast]);

  const visibleTracks = useMemo(() => {
    if (activeView === 'Liked Songs') return liked;
    if (activeView === 'Recently Played') return recent;
    if (activeView === 'Your Library') return [...new Map([...liked, ...recent].map(t => [t.id, t])).values()];
    return tracks;
  }, [activeView, liked, recent, tracks]);

  function playTrack(track) {
    diagnosticsRef.current?.record('playback', 'track-request', { videoId: track?.id || null, source: 'local' });
    activeVideoIdRef.current = track.id;
    playbackIntentRef.current = true;
    setPlaybackPosition(0);
    setCurrent(track);
    setCurrentTime(0);
    setPlayerError('');
    setPlaying(true);
    // Start from the actual tap handler; this is important on iOS and Android.
    const player = youtubePlayerRef.current;
    if (playerReady && player && typeof player.loadVideoById === 'function') {
      diagnosticsRef.current?.record('youtube', 'autoplay-attempt', { videoId: track.id, source: 'track-selection' });
      lastLoadedVideoRef.current = track.id;
      player.loadVideoById({ videoId: track.id, startSeconds: 0 });
      setNeedsUserPlay(false);
    } else {
      setNeedsUserPlay(true);
    }
    publishRoomState(track, true, 'track');
    setQueue(prev => prev.length ? prev : tracks);
  }
  function pauseForDemo() {
    playbackIntentRef.current = false;
    youtubePlayerRef.current?.pauseVideo?.();
    setPlaying(false);
  }
  // Plays the current song and resolves only once the iframe reports PLAYING.
  function playForDemo(signal) {
    playTrack(current);
    return new Promise(resolve => {
      const timer = setInterval(() => {
        const player = youtubePlayerRef.current;
        const videoId = player?.getVideoData?.()?.video_id;
        if (player?.getPlayerState?.() !== window.YT?.PlayerState?.PLAYING || (videoId && videoId !== current.id)) return;
        clearInterval(timer);
        resolve();
      }, 250);
      signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    });
  }
  function togglePlay() {
    if (!current) return;
    // Desired state is already "playing" but the browser blocked the start: this tap starts it.
    if (getPlaybackDisplayState({ playing, needsUserPlay }).toggleAction === 'start') {
      diagnosticsRef.current?.record('playback', 'play-pause-request', { videoId: current.id, nextPlaying: true, mode: playbackMode, awaitingTap: true });
      startRemotePlayback();
      return;
    }
    diagnosticsRef.current?.record('playback', 'play-pause-request', { videoId: current.id, nextPlaying: !playing, mode: playbackMode });
    const nextPlaying = !playing;
    playbackIntentRef.current = nextPlaying;
    activeVideoIdRef.current = current.id;
    const player = youtubePlayerRef.current;
    // Keep the command inside the real button click, not only in a React effect.
    if (nextPlaying) {
      if (playerReady && player) {
        diagnosticsRef.current?.record('youtube', 'autoplay-attempt', { videoId: current.id, source: 'user-action', userGesture: true });
        if (lastLoadedVideoRef.current !== current.id) {
          lastLoadedVideoRef.current = current.id;
          player.loadVideoById?.({ videoId: current.id, startSeconds: Math.max(0, currentTime || playbackPosition || 0) });
          setNeedsUserPlay(false);
        } else {
          player.playVideo?.();
        }
        setNeedsUserPlay(false);
      } else {
        setNeedsUserPlay(true);
      }
    } else {
      player?.pauseVideo?.();
      setNeedsUserPlay(false);
    }
    setPlaying(nextPlaying);
    publishRoomState(current, nextPlaying, 'play_pause');
  }
  function startRemotePlayback() {
    const player = youtubePlayerRef.current;
    // Before onReady the player ignores commands; marking the track as loaded then would leave the old video up.
    if (!playerReady || !player || !current?.id) return;
    activeVideoIdRef.current = current.id;
    playbackIntentRef.current = true;
    diagnosticsRef.current?.record('youtube', 'autoplay-attempt', { videoId: current.id, source: 'together-remote', userGesture: true });
    // This function is called directly from the visible button click.
    if (lastLoadedVideoRef.current !== current.id) {
      lastLoadedVideoRef.current = current.id;
      player.loadVideoById?.({ videoId: current.id, startSeconds: Math.max(0, Number(playbackPosition) || 0) });
    } else {
      player.playVideo?.();
    }
    setNeedsUserPlay(false);
    setPlaying(true);
  }
  function seekToPosition(value) {
    const seconds = Math.max(0, Number(value) || 0);
    diagnosticsRef.current?.record('playback', 'seek-intent', { videoId: current?.id || null, position: Math.round(seconds), mode: playbackMode });
    setCurrentTime(seconds);
    youtubePlayerRef.current?.seekTo?.(seconds, true);
  }

  async function publishSeekPosition(value) {
    const seconds = Math.max(0, Number(value) || 0);
    diagnosticsRef.current?.record('playback', 'seek-publish', { videoId: current?.id || null, position: Math.round(seconds), mode: playbackMode });
    if (!session?.user?.id) return;
    if (playbackMode === 'personal') {
      const { error } = await supabase.from('pw_personal_playback').upsert({ user_id: session.user.id, current_video_id: current?.id || null, title: current?.title || null, artist: current?.artist || null, thumbnail: current?.thumbnail || (current?.id ? thumb(current.id) : null), playback_position: seconds, is_playing: playing, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      if (error) console.error('Could not save personal seek position:', error.message);
      return;
    }
    if (!roomReady) return;
    await publishRoomCommand(current, seconds, playing, 'seek');
  }

  function nextTrack() {
    diagnosticsRef.current?.record('playback', 'next-request', { videoId: current?.id || null, mode: playbackMode, playing });
    const source = queue.length ? queue : tracks;
    const index = source.findIndex(t => t.id === current?.id);
    const next = shuffle ? source[Math.floor(Math.random() * source.length)] : source[(index + 1 + source.length) % source.length];
    if (next) playTrack(next);
  }

  // Only the member who issued the latest room command advances the shared
  // queue. Duplicate YouTube ENDED events for the same room command are ignored.
  handleTrackEndedRef.current = (player) => {
    if (playbackMode === 'personal') { repeat ? playTrack(current) : nextTrack(); return; }
    if (!session?.user?.id || !roomReady) return;
    if (roomControllerIdRef.current !== session.user.id) return;
    const command = roomPlaybackCommandRef.current;
    const playerVideoId = player?.getVideoData?.().video_id;
    if (!command?.videoId || playerVideoId !== command.videoId) return;
    const eventKey = command.commandId || `${command.commandSeq}:${command.videoId}`;
    if (!claimRoomEndedEvent(endedTransitionRef.current, {
      commandId: eventKey,
      commandSeq: command.commandSeq,
      videoId: command.videoId,
    })) return;
    if (endedTransitionRef.current.size > 100) {
      endedTransitionRef.current.delete(endedTransitionRef.current.values().next().value);
    }
    repeat ? playTrack(current) : nextTrack();
  };
  function previousTrack() {
    diagnosticsRef.current?.record('playback', 'previous-request', { videoId: current?.id || null, mode: playbackMode, playing });
    const source = queue.length ? queue : tracks;
    const index = source.findIndex(t => t.id === current?.id);
    playTrack(source[index < 0 ? source.length - 1 : (index - 1 + source.length) % source.length]);
  }
  async function toggleLike(track) {
    if (!session?.user?.id) return;
    const alreadyLiked = liked.some(t => t.id === track.id);
    const request = alreadyLiked
      ? supabase.from('pw_favorites').delete().eq('user_id', session.user.id).eq('video_id', track.id)
      : supabase.from('pw_favorites').upsert({ user_id: session.user.id, video_id: track.id, title: track.title, artist: track.artist || '', thumbnail: track.thumbnail || thumb(track.id) }, { onConflict: 'user_id,video_id' });
    const { error } = await request;
    if (error) { console.error('Could not update favourites:', error.message); setToast('Could not update favourites'); return; }
    setLiked(prev => alreadyLiked ? prev.filter(t => t.id !== track.id) : [track, ...prev]);
    setToast(alreadyLiked ? 'Removed from Liked Songs' : 'Added to Liked Songs');
  }
  function addToQueue(track) {
    setQueue(prev => [...prev.filter(t => t.id !== track.id), track]);
    setToast('Added to queue');
  }
  function addToPlaylist(playlistId, track) {
    setPlaylists(prev => prev.map(p => p.id !== playlistId || p.ids.includes(track.id) ? p
      : { ...p, ids: [...p.ids, track.id], tracks: [...(p.tracks || []), track] }));
    setPlaylistTrack(null);
    setToast('Added to playlist');
  }
  async function searchYouTube(e) {
    e?.preventDefault();
    const term = query.trim();
    if (!term) return;
    setActiveView('Search');
    setError('');
    setHasSearched(true);
    const requestId = ++searchRequestRef.current;
    setSearching(true);
    const requestStartedAt = performance.now();
    try {
      const matches = await youtubeProvider.searchTracks(term);
      diagnosticsRef.current?.record('search', 'complete', { provider: 'youtube', resultCount: matches.length, durationMs: Math.round(performance.now() - requestStartedAt) });
      if (requestId === searchRequestRef.current) setResults(matches);
    } catch (err) {
      diagnosticsRef.current?.record('search', 'failed', { provider: 'youtube', code: err?.code || 'unexpected', durationMs: Math.max(0, Math.round(performance.now() - requestStartedAt)) });
      if (requestId === searchRequestRef.current) {
        setError(err?.provider ? err.message : 'Could not search YouTube. Please try again.');
        setResults([]);
      }
    } finally {
      if (requestId === searchRequestRef.current) setSearching(false);
    }
  }

  const TrackRow = ({ track, index }) => (
    <div className={`track-row ${current?.id === track.id ? 'selected' : ''}`} key={track.id}>
      <div className="track-index" onClick={() => playTrack(track)}>{current?.id === track.id && playbackDisplay.showPause ? <span className="playing-bars">▮▮</span> : index + 1}</div>
      <button className="track-art" aria-label={`Play ${track.title}`} onClick={() => playTrack(track)}><img src={track.thumbnail || thumb(track.id)} alt="" /></button>
      <button className="track-name" onClick={() => playTrack(track)}>
        <strong>{track.title}</strong><span>{track.artist}</span>
      </button>
      <span className="track-duration">{track.duration}</span>
      <button className={`icon-button like-button ${liked.some(t => t.id === track.id) ? 'liked' : ''}`} aria-label="Like song" onClick={() => toggleLike(track)}><Heart size={17} fill={liked.some(t => t.id === track.id) ? 'currentColor' : 'none'} /></button>
      <button className="icon-button" aria-label="Add to queue" title="Add to queue" onClick={() => addToQueue(track)}><MoreHorizontal size={19} /></button>
      <button className="icon-button" aria-label="Add to playlist" title="Add to playlist" onClick={() => setPlaylistTrack(track)}><Plus size={18} /></button>
    </div>
  );
if (!session) {
  return (
    <main className="login-screen">
      <div className="login-glow login-glow-one" />
      <div className="login-glow login-glow-two" />
      <section className="login-card">
        <div className="login-brand-mark"><Disc3 size={30} /></div>
        <p className="login-eyebrow">YOUR PRIVATE LISTENING ROOM</p>
        <h1>Welcome to <span>PurpleWave</span></h1>
        <p className="login-subtitle">Sign in to tune in, share songs, and enjoy your own little music space.</p>
        <form className="login-form" onSubmit={handleLogin}>
          <label htmlFor="login-email">Email address</label>
          <input id="login-email" type="email" placeholder="you@example.com" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} autoComplete="username" required />
          <label htmlFor="login-password">Password</label>
          <input id="login-password" type="password" placeholder="Enter your password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} autoComplete="current-password" required />
          {loginError && <p className="login-error" role="alert">{loginError}</p>}
          <button className="login-submit" type="submit">Sign in to PurpleWave</button>
        </form>
        <p className="login-footer"><span>♫</span> Just you, your music, and good vibes.</p>
      </section>
    </main>
  );
}
  return (
    <div className="app-shell" data-view={activeView} data-player-expanded={playerExpanded ? 'true' : 'false'}>
      <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
        <div className="brand"><div className="brand-mark"><Disc3 size={23}/></div><span>Purple<span>Wave</span></span><button className="mobile-close icon-button" aria-label="Close navigation" title="Close navigation" onClick={() => setMobileNav(false)}><X/></button></div>
        <div className="side-label">MENU</div>
        <nav>
          {[['Home', Home], ['Explore', Compass], ['Search', Search], ['Your Library', Library]].map(([label, Icon]) =>
            <button key={label} className={`nav-link ${activeView === label ? 'active' : ''}`} onClick={() => { setActiveView(label); setMobileNav(false); }}><Icon size={19}/>{label}</button>
          )}
        </nav>
        <div className="side-label collection-label">YOUR COLLECTION</div>
        <nav>
          <button className={`nav-link ${activeView === 'Liked Songs' ? 'active' : ''}`} onClick={() => { setActiveView('Liked Songs'); setMobileNav(false); }}><Heart size={19}/>Liked Songs</button>
          <button className={`nav-link ${activeView === 'Recently Played' ? 'active' : ''}`} onClick={() => { setActiveView('Recently Played'); setMobileNav(false); }}><Clock3 size={19}/>Recently Played</button>
        </nav>
        <div className="playlist-heading"><span>PLAYLISTS</span><button className="icon-button" aria-label="Create playlist" title="Create playlist" onClick={() => { const name = prompt('Name your playlist'); if (name?.trim()) setPlaylists(p => [...p, { id: crypto.randomUUID(), name: name.trim(), ids: [] }]); }}><Plus size={18}/></button></div>
        <nav className="playlist-nav">
          {playlists.map(p => <button className="nav-link" key={p.id} onClick={() => { setActiveView(`playlist:${p.id}`); setMobileNav(false); }}><ListMusic size={18}/>{p.name}</button>)}
        </nav>
        <div className="sidebar-bottom"><div className="sound-orb"><Headphones size={22}/></div><strong>Your sound, your space.</strong><span>Find your next favorite.</span></div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu/></button>
          <div className="top-greeting"><span>YOUR PERSONAL MUSIC SPACE</span><strong>Good vibes, on repeat.</strong></div>
          <form className="search-box" onSubmit={searchYouTube}><Search size={18}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search songs, artists, albums..." /><button type="submit" disabled={searching}>{searching ? '...' : 'Search'}</button></form>
          <span style={{ fontSize: '11px', color: roomReady ? '#a77bff' : '#9c94ac', whiteSpace: 'nowrap' }}>{playbackMode === 'personal' ? 'Personal playback' : roomStatus}</span>
          <div className="avatar">PW</div>
          <button onClick={handleLogout} className="sign-out-button">Sign Out</button>
          <button className="sign-out-button" onClick={() => setSettingsOpen(v => !v)}>Settings</button>
        </header>

        {settingsOpen && <section className="pw-settings-panel">
          <div className="pw-settings-heading"><div><span className="eyebrow">YOUR LISTENING SPACE</span><h2>Playback & privacy</h2></div><button className="icon-button" onClick={() => setSettingsOpen(false)} aria-label="Close settings"><X size={18}/></button></div>
          <div className="pw-setting-row"><div><strong>Listening mode</strong><span>Together shares playback with Cuttu. Personal keeps your playback separate.</span></div><div className="pw-mode-buttons"><button className={playbackMode === 'together' ? 'active' : ''} onClick={() => changePlaybackMode('together')}>Together</button><button className={playbackMode === 'personal' ? 'active' : ''} onClick={() => changePlaybackMode('personal')}>Personal</button></div></div>
          <div className="pw-setting-row"><div><strong>Share listening activity</strong><span>{shareActivity ? 'Allow PurpleWave to show your current song when listening presence is added.' : 'Keep your current song hidden from shared listening presence.'}</span></div><button className={`pw-toggle ${shareActivity ? 'on' : ''}`} role="switch" aria-checked={shareActivity} onClick={() => changeActivityPrivacy(!shareActivity)}><span/></button></div>
          <p className="pw-settings-note">Your favourites and listening history are stored in your own account. This privacy choice will be respected when shared listening presence is enabled.</p>
          {previewDiagnosticsEnabled && <div className="pw-setting-row"><div><strong>Preview diagnostics</strong><span>Session-only report. Export it to share QA evidence; no telemetry is uploaded automatically.</span></div><button ref={diagnosticsDownloadRef} className="sign-out-button" type="button">Export QA report</button></div>}
          {demoSourcesEnabled && <DemoSources track={current} playing={playing} personal={playbackMode === 'personal'} pauseYouTube={pauseForDemo} playYouTube={playForDemo}/>}
        </section>}

        <div className="content-scroll">
          {activeView === 'Home' ? <>
            <section className="hero-card">
              <div className="hero-copy"><span className="eyebrow"><span className="pulse-dot"/> MADE FOR YOUR MOMENT</span><h1>Find your<br/><em>frequency.</em></h1><p>All the sounds you love, in one place. Press play and let the day unfold.</p><button className="primary-button" onClick={() => playTrack(tracks[0])}><Play size={17} fill="currentColor"/> Start listening</button></div>
              <div className="hero-visual"><div className="visual-ring ring-one"/><div className="visual-ring ring-two"/><div className="visual-disc"><Disc3 size={112} strokeWidth={1.1}/><span/></div><div className="floating-note note-one">♫</div><div className="floating-note note-two">♪</div><div className="visual-caption">SOUND ON <span>●</span></div></div>
            </section>
            <section className="section-block"><div className="section-heading"><div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Made for you</h2></div><button className="text-button" onClick={() => setActiveView('Your Library')}>See your library</button></div>
              <div className="album-grid">{tracks.slice(0, 4).map((t, i) => <button className="album-card" key={t.id} onClick={() => playTrack(t)}><div className="album-image"><img src={thumb(t.id)} alt=""/><span className="album-play"><Play size={20} fill="currentColor"/></span></div><strong>{t.title}</strong><span>{t.artist}</span></button>)}</div>
            </section>
            <section className="section-block"><div className="section-heading"><div><span className="eyebrow">A LITTLE MORE YOU</span><h2>Popular right now</h2></div></div><div className="track-list">{tracks.slice(4).map((t, i) => <TrackRow track={t} index={i + 4} key={t.id}/>)}</div></section>
          </> : activeView === 'Explore' ? <section className="section-block page-section"><div className="section-heading"><div><span className="eyebrow">DISCOVER SOMETHING NEW</span><h2>Explore music</h2></div></div><p className="explore-intro">A handpicked mix to get you started. Search above to find more on YouTube.</p><div className="track-list">{tracks.map((t, i) => <TrackRow track={t} index={i} key={t.id}/>)}</div></section> : activeView === 'Search' ? <section className="section-block page-section"><div className="section-heading"><div><span className="eyebrow">FIND YOUR NEXT FAVORITE</span><h2>Search results</h2></div></div>{error && <div className="notice" role="status"><Youtube size={17}/>{error}</div>}{searching ? <div className="empty-state" role="status">Searching YouTube...</div> : results.length ? <div className="track-list">{results.map((t, i) => <TrackRow track={t} index={i} key={t.id}/>)}</div> : <div className="empty-state"><Search size={32}/><strong>{hasSearched && !error ? 'No results found' : hasSearched ? 'Search unavailable' : 'What do you want to hear?'}</strong><span>{hasSearched && !error ? 'Try another song, artist, or album.' : hasSearched ? 'Search could not be completed. Try again later.' : 'Search for a song, artist, or album above.'}</span></div>}</section> :
            <section className="section-block page-section"><div className="section-heading"><div><span className="eyebrow">YOUR MUSIC, YOUR WAY</span><h2>{activeView.startsWith('playlist:') ? playlists.find(p => `playlist:${p.id}` === activeView)?.name : activeView}</h2></div></div>
              {activeView.startsWith('playlist:') ? (() => { const p = playlists.find(x => `playlist:${x.id}` === activeView); const items = p?.ids.map(id => [...(p.tracks || []), ...tracks, ...liked, ...recent].find(t => t.id === id)).filter(Boolean) || []; return items.length ? <div className="track-list">{items.map((t,i)=><TrackRow track={t} index={i} key={t.id}/>)}</div> : <div className="empty-state"><ListMusic size={32}/><strong>This playlist is ready for a soundtrack.</strong><span>Use the add-to-playlist button on any song.</span></div>; })() :
              visibleTracks.length ? <div className="track-list">{visibleTracks.map((t,i)=><TrackRow track={t} index={i} key={t.id}/>)}</div> : <div className="empty-state"><Music2 size={32}/><strong>Nothing here just yet.</strong><span>Play a song or save one to build your collection.</span></div>}
            </section>}
          <footer>Made for listening <span>✦</span> PurpleWave</footer>
        </div>
      </main>

      {queueOpen && <div className="queue-panel"><div className="queue-header"><strong>Up next</strong><button className="icon-button" aria-label="Close queue" onClick={() => setQueueOpen(false)}><X/></button></div><div className="now-playing-label">NOW PLAYING</div>{current && <div className="queue-current"><img src={thumb(current.id)} alt=""/><div><strong>{current.title}</strong><span>{current.artist}</span></div></div>}<div className="now-playing-label">NEXT IN QUEUE</div>{queue.filter(t => t.id !== current?.id).map(t=><button className="queue-item" key={t.id} onClick={() => playTrack(t)}><img src={thumb(t.id)} alt=""/><span>{t.title}<small>{t.artist}</small></span><Play size={15}/></button>)}</div>}

      <YoutubeDock dock={youtubeDock} setDock={setYoutubeDock} mode={videoDisplayMode} setMode={setVideoDisplayMode} activeView={activeView} playerExpanded={playerExpanded} playerRef={playerRef} playerError={playerError} current={current} needsUserPlay={needsUserPlay} playing={playing} startRemotePlayback={startRemotePlayback} pointerDiagnostics={pointerDiagnosticsRef.current} diagnostics={diagnosticsRef.current} />

      <div className={`player-bar ${playerExpanded ? 'expanded' : ''}`}>
        <div className="player-track" onClick={() => setPlayerExpanded(v => !v)}><img src={current ? thumb(current.id) : ''} alt=""/><div><strong>{current?.title || 'Choose a track'}</strong><span>{current?.artist || 'Your music is waiting'}</span></div><button className={`icon-button like-button ${liked.some(t => t.id === current?.id) ? 'liked' : ''}`} aria-label="Like current song" onClick={e => { e.stopPropagation(); current && toggleLike(current); }}><Heart size={18} fill={liked.some(t => t.id === current?.id) ? 'currentColor' : 'none'}/></button></div>
        <div className="player-controls"><div className="control-buttons"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => setShuffle(v => !v)}><Shuffle size={16}/></button><button className="icon-button" aria-label="Previous" onClick={previousTrack}><SkipBack size={19} fill="currentColor"/></button><button className="play-button" aria-label={playbackDisplay.showPause ? 'Pause' : 'Play'} onClick={togglePlay}>{playbackDisplay.showPause ? <Pause size={19} fill="currentColor"/> : <Play size={19} fill="currentColor"/>}</button><button className="icon-button" aria-label="Next" onClick={nextTrack}><SkipForward size={19} fill="currentColor"/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} aria-label="Repeat" aria-pressed={repeat} onClick={() => setRepeat(v => !v)}><Repeat size={16}/></button></div><div className="progress-line"><span>{formatTime(currentTime)}</span><input className="seek-slider" aria-label="Seek song" type="range" min="0" max={Math.max(1, trackDuration || parseDuration(current?.duration) || 1)} step="1" value={Math.min(currentTime, Math.max(1, trackDuration || parseDuration(current?.duration) || 1))} onChange={e => seekToPosition(e.target.value)} onPointerUp={e => publishSeekPosition(e.currentTarget.value)} /><span>{formatTime(trackDuration || parseDuration(current?.duration))}</span></div></div>
        <div className="player-extras"><button className={`icon-button ${queueOpen ? 'control-active' : ''}`} aria-label="Queue" onClick={() => setQueueOpen(v => !v)}><ListMusic size={19}/></button><button className="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/><span className="youtube-mark"><Youtube size={18}/></span></div>
      </div>

      {playerExpanded && <div className="mobile-player-overlay">
        <button className="icon-button close-expanded" aria-label="Close Now Playing" onClick={() => setPlayerExpanded(false)}><X/></button>
        <div className="expanded-actions">
          <button className={`icon-button like-button ${liked.some(t => t.id === current?.id) ? 'liked' : ''}`} aria-label="Like current song" onClick={() => current && toggleLike(current)}><Heart size={18} fill={liked.some(t => t.id === current?.id) ? 'currentColor' : 'none'}/></button>
          <button className={`icon-button ${queueOpen ? 'control-active' : ''}`} aria-label="Queue" onClick={() => setQueueOpen(v => !v)}><ListMusic size={18}/></button>
        </div>
        <span className="eyebrow">NOW PLAYING</span>
        <img className="expanded-art" src={current ? thumb(current.id) : ''} alt=""/>
        <h2>{current?.title}</h2><p>{current?.artist}</p>
        <div className="expanded-progress"><span>{formatTime(currentTime)}</span><input className="seek-slider" aria-label="Seek song" type="range" min="0" max={Math.max(1, trackDuration || parseDuration(current?.duration) || 1)} step="1" value={Math.min(currentTime, Math.max(1, trackDuration || parseDuration(current?.duration) || 1))} onChange={e => seekToPosition(e.target.value)} onPointerUp={e => publishSeekPosition(e.currentTarget.value)}/><span>{formatTime(trackDuration || parseDuration(current?.duration))}</span></div>
        <div className="expanded-controls"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => setShuffle(v => !v)}><Shuffle/></button><button className="icon-button" aria-label="Previous" onClick={previousTrack}><SkipBack/></button><button className="play-button" aria-label={playbackDisplay.showPause ? 'Pause' : 'Play'} onClick={togglePlay}>{playbackDisplay.showPause ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button><button className="icon-button" aria-label="Next" onClick={nextTrack}><SkipForward/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} aria-label="Repeat" aria-pressed={repeat} onClick={() => setRepeat(v => !v)}><Repeat/></button></div>
        <div className="expanded-volume"><button className="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/></div>
        <p className="embed-note">Use the visible YouTube player panel to watch the video or keep it compact.</p>
      </div>}
      {playlistTrack && <div className="playlist-picker" role="dialog" aria-label="Add to playlist"><div className="queue-header"><strong>Add to playlist</strong><button className="icon-button" aria-label="Close playlist picker" onClick={() => setPlaylistTrack(null)}><X/></button></div>{playlists.map(p => <button className="nav-link" key={p.id} onClick={() => addToPlaylist(p.id, playlistTrack)}><ListMusic size={18}/>{p.name}</button>)}</div>}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

export default App;

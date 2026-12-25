import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { isAllowedRoomUser, getRoomIdForUser, getRoomMemberIds } from './roomAuthorization.js';
import { displayNameFor, cleanDisplayName, timeGreeting, pickFreshQuote, pickNickname, partnerFromPresence, activityFromPresence, cleanSong, NICKNAME_ROOM_ID, MAX_NAME_LENGTH } from './greeting.js';
import { loadPlaylists, createPlaylist as insertPlaylist, addPlaylistTrack, removePlaylistTrack, renamePlaylist, deletePlaylist, setPlaylistRoom, migrateLocalPlaylists } from './playlists.js';
import { resolveYoutubePlaybackEvent, getPlaybackDisplayState, AUTOPLAY_CONFIRM_MS } from './youtubePlaybackEvents.js';
import { recordPendingLoad, requestTrackedPlayerVideo, settlePendingLoad, classifyPlayerSample, readSampleVideoId } from './youtubeIframeSelection.js';
import { choosePromptPlacement } from './iframePromptPlacement.js';
import { claimRoomEndedEvent, checkRoom, nextRoomRetryDelay, isCurrentRoomAcknowledgement, createRoomCommandQueue, createDriftMonitor, readRoomPlayback, roomPositionAt, serverClock,
  ROOM_STATUS_TEXT, ROOM_COMMAND_TYPES, ROOM_COMMAND_TIMEOUT_MS, ROOM_POLL_MS, ROOM_REOPEN_MS, ROOM_TAKEOVER_MS, SEEK_TOLERANCE_S, PARTNER_NEWS_MS, PARTNER_AWAY_MS, SONG_END_S } from './togetherMode.js';
import { createYouTubeProvider } from './providers/youtubeProvider.js';
import { createYouTubeAdapter } from './providers/youtubeAdapter.js';
import { createJioSaavnProvider } from './providers/jiosaavnProvider.js';
import { createGaanaProvider } from './providers/gaanaProvider.js';
import { createProviderManager } from './providers/providerManager.js';
import { createProviderSettings } from './providers/providerSettings.js';
import { createGlobalProviderSettings } from './providers/globalProviderSettings.js';
import YoutubeDock from './YoutubeDock.jsx';
import DemoSources from './DemoSources.jsx';
import AdminSettings from './AdminSettings.jsx';
import { useBackToClose } from './useBackToClose.js';
import { STYLES, DISCOVERY, tasteFor, buildTasteProfile, isPlaceholder, buildHomeSections, planHomeQueries, planMixes, buildMix, groupUploads, matchOwnSongs, pickNext, hasRelatedCandidates, uniqueTracks, artistKey, artistQuery, createSearchCache } from './recommendations.js';

import { createDiagnostics, createPointerDiagnostics, detectBrowser, installBrowserDiagnostics, attachDiagnosticsDownload, shouldEnableDiagnostics } from './diagnostics.js';

import {
  Search, Home, Compass, Library, Heart, Clock3, Plus, Play, Pause,
  SkipBack, SkipForward, Shuffle, Repeat, Volume2, VolumeX, ListMusic,
  ListPlus, MoreHorizontal, Music2, X, Youtube, Disc3, Menu, Users, Pencil, Minus, Trash2
} from 'lucide-react';

// Starter picks: shown only as clearly labelled starter content (never as personalised recommendations)
// and never added to a queue unless the user starts playing from them.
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

// The recovery snapshot (current song, queue, played list, page) is saved per account, and only the
// signed-in account's snapshot is ever read. Signed out, nothing is restored.
const APP_SNAPSHOT_KEY = 'purplewave-session-recovery-v1';
const snapshotKey = userId => `${APP_SNAPSHOT_KEY}:${userId}`;
const readAppSnapshot = userId => userId ? readStore(snapshotKey(userId), {}) : {};
// Device-wide stores from before per-account isolation. Their owner is unknown, so they are dropped
// unread: the un-keyed snapshot, the old Recently Played list and the old liked songs.
const LEGACY_DEVICE_KEYS = [APP_SNAPSHOT_KEY, 'pw-recent', 'pw-liked'];
// Whether the YouTube player has begun the loaded video (a seekTo is only safe from then on).
const hasVideoStarted = player => {
  const states = window.YT?.PlayerState || {};
  return [states.PLAYING ?? 1, states.PAUSED ?? 2, states.ENDED ?? 0].includes(player?.getPlayerState?.());
};
// Saves before queue version 2 kept the whole demo library as the "queue"; only manual entries count now.
const QUEUE_VERSION = 2;
const readSaved = (snapshot, field, fallback) =>
  snapshot.queueVersion === QUEUE_VERSION && snapshot[field] ? snapshot[field] : fallback;
// How long YouTube's script or player may take before it counts as failed; a slow phone connection needs a while.
const PLAYER_LOAD_LIMIT_MS = 20000;
// Time for a stream that still had a connection to carry on by itself before the song is loaded again.
const RECONNECT_GRACE_MS = 2000;
const AUTO_SKIP_ERRORS = new Set([5, 100, 101, 150]);
const STARTER_IDS = demoTracks.map(t => t.id);

function App() {
  const [session, setSession] = useState(null);
  const [authChecked, setAuthChecked] = useState(false); // whether a saved sign-in has been looked for
  const ROOM_ID = getRoomIdForUser(session?.user?.id);
const [loginEmail, setLoginEmail] = useState('');
const [loginPassword, setLoginPassword] = useState('');
const [loginError, setLoginError] = useState('');
  // Personal state starts neutral; the signed-in account's own snapshot is restored once its ID is known.
  const [current, setCurrent] = useState(demoTracks[0]);
  const [playing, setPlaying] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchedTerm, setSearchedTerm] = useState('');
  const [showUploads, setShowUploads] = useState(false); // other uploads of songs already in the results
  const [error, setError] = useState('');
  const [liked, setLiked] = useState([]); // from pw_favorites once signed in
  // Playlists come from Supabase once signed in; shared ones belong to the Together room.
  const [playlists, setPlaylists] = useState([]);
  const [playlistsLoad, setPlaylistsLoad] = useState({ userId: null, status: 'loading' }); // loading | ready | error, per account
  const reloadPlaylistsRef = useRef(null);
  const playlistsVersionRef = useRef(0); // bumped by each load: only the latest load's answer is used
  const playlistsEditsRef = useRef(0); // bumped by each edit saved here: a load that started before it is out of date
  const [activeView, setActiveViewState] = useState('Home');
  const [queueOpen, setQueueOpen] = useState(false);
  // queue: songs the user added (played first). played: this session's songs in order, for Previous.
  // playContext: the list the current song was picked from, one source of recommendations.
  const [queue, setQueue] = useState([]);
  // The room's queue, shared by its two members: { rev, items: [{ entryId, addedBy, track }] }, null until it is
  // loaded. It is used instead of this account's own queue in Together Mode, and never saved on the device.
  const [roomQueue, setRoomQueue] = useState(null);
  const [roomQueueFailed, setRoomQueueFailed] = useState(false);
  const [roomHasQueue, setRoomHasQueue] = useState(true); // false: this database has no shared queue
  const roomQueueRef = useRef(null);
  const leavingEntriesRef = useRef(new Set()); // entries this device is playing or removing, not confirmed yet
  const roomSongsRef = useRef(new Map()); // titles of songs seen in the room's queue; the room row has only the ID
  const loadRoomQueueRef = useRef(null);
  const nextTrackRef = useRef(null);
  const partnerTitleRef = useRef('');
  // Songs the room has played since the queue was last read, and whether some commands were not seen here.
  const roomPlayedRef = useRef({ ids: new Set(), missed: false });
  const [played, setPlayed] = useState({ list: [], pos: -1 });
  const [playContext, setPlayContext] = useState([]);
  const [accountHistory, setAccountHistory] = useState([]); // this account's pw_listening_history, newest first
  const [seedRecs, setSeedRecs] = useState({ forArtist: '', tracks: [] });
  const [homeSearched, setHomeSearched] = useState({});
  const [homeStatus, setHomeStatus] = useState('idle');
  const [homeAttempt, setHomeAttempt] = useState(0);
  const [mix, setMix] = useState(null); // the open mix: { id, title, why, status, tracks }
  const [songMenu, setSongMenu] = useState(null); // song whose actions are shown
  const [accountLoad, setAccountLoad] = useState({ failed: false, attempt: 0 }); // favourites or history could not be read
  const unavailableIdsRef = useRef(new Set());
  const autoPickedRef = useRef({ videoId: null, skips: 0 });
  const playSerialRef = useRef(0);
  const endedSerialRef = useRef(-1);
  const knownTracksRef = useRef([]);
  const searchCache = useMemo(() => createSearchCache(), []);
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
  // The account whose saved mode is loaded. Until then the mode is a guess, and the room must stay closed: a
  // Personal Mode account used to pick up, and play, the room's song while its settings were on the way. The
  // recovery snapshot remembers the mode, so only an account's first sign-in on a device has to wait.
  const [modeOwner, setModeOwner] = useState(null);
  const modeKnown = Boolean(session?.user?.id) && modeOwner === session.user.id;
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Going to any page (even the one already open) closes Settings, so the page is what you see.
  // Opening a page adds a browser history entry, so Back returns to the page before it instead of leaving
  // the app. A new page opens at its top; Back, and going back to Search, return to where you were.
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const viewScrollRef = useRef({}); // view -> scroll position when it was last left
  const nextScrollRef = useRef(null); // where the page being opened should start
  const jumpTo = top => window.scrollTo?.({ top, behavior: 'instant' }); // the page's own smooth scrolling would show the old place first
  const openView = (view, scrollTop) => {
    viewScrollRef.current[activeViewRef.current] = window.scrollY;
    nextScrollRef.current = scrollTop;
    setSettingsOpen(false);
    setActiveViewState(view);
  };
  const setActiveView = (view, { fresh = false } = {}) => {
    if (view !== activeViewRef.current) window.history.pushState({ pwView: view, pwAccount: accountRef.current }, '');
    openView(view, view === 'Search' && !fresh ? viewScrollRef.current.Search || 0 : 0);
    if (view === activeViewRef.current && window.scrollY) jumpTo(0); // already open: nothing else moves it
  };
  useLayoutEffect(() => {
    if (nextScrollRef.current !== null && nextScrollRef.current !== window.scrollY) jumpTo(nextScrollRef.current);
    nextScrollRef.current = null;
  }, [activeView]);
  useEffect(() => {
    const onPop = e => {
      const { pwView: view, pwAccount } = e.state || {};
      if (!view || !accountRef.current || pwAccount !== accountRef.current || view === activeViewRef.current) return;
      openView(view, viewScrollRef.current[view] || 0);
      setMobileNav(false); setPlaylistTrack(null); setSongMenu(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [playbackPosition, setPlaybackPosition] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [trackDuration, setTrackDuration] = useState(0);
  const [playerReady, setPlayerReady] = useState(false);
  const [videoDisplayMode, setVideoDisplayMode] = useState('compact');
  const [youtubeDock, setYoutubeDock] = useState(() => readStore('pw-youtube-dock-v1', { left: null, top: null, hidden: false, side: 'right' }));
  const [playerError, setPlayerError] = useState('');
  // The IFrame API script itself failed to load; kept apart from playerError, which each song tap clears.
  const [playerApiFailed, setPlayerApiFailed] = useState(false);
  const [needsUserPlay, setNeedsUserPlay] = useState(false);
  const playbackDisplay = getPlaybackDisplayState({ playing, needsUserPlay });
  const [remoteSeekRequest, setRemoteSeekRequest] = useState(null);
  const playerRef = useRef(null);
  const youtubePlayerRef = useRef(null);
  const lastLoadedVideoRef = useRef(null);
  const lastLoadStartRef = useRef(null); // the latest load or cue: which video, from where, and when
  const startedVideoRef = useRef(null); // the loaded video, once it has played: buffering later on is not a first load
  // The latest YouTube load or cue this app asked for (Phase D.3). Recorded only; nothing reads it yet.
  const pendingLoadRef = useRef(null);
  // A different video steadily playing in the YouTube player (Phase D.3) is only ever offered to the user:
  // YouTube does not say whether the user or the player chose it, so nothing changes until they confirm.
  const iframeSampleRef = useRef(null); // the classifier's candidate from the previous clock sample
  const dismissedIframeVideoRef = useRef(null); // not offered again while it keeps playing
  const iframeCandidateTokenRef = useRef(0);
  const [iframeCandidate, setIframeCandidate] = useState(null);
  const iframeCandidateRef = useRef(null);
  iframeCandidateRef.current = iframeCandidate;
  const iframePromptRef = useRef(null);
  const [iframePromptPlace, setIframePromptPlace] = useState(null); // null: the usual CSS placement
  // When the offer goes away with keyboard focus inside it, focus moves to the bar's Play/Pause button
  // instead of being dropped to the page.
  const hideIframeOffer = () => {
    if (document.activeElement?.closest?.('.iframe-candidate')) document.querySelector('.player-bar .play-button')?.focus();
    iframeCandidateRef.current = null;
    setIframeCandidate(null);
  };
  const clearIframeCandidate = () => {
    iframeSampleRef.current = null;
    if (iframeCandidateRef.current) hideIframeOffer();
  };
  // Every app-requested load or cue goes through here: it records the load, then calls the player in the
  // same call, so a tap still starts playback directly. A new load also withdraws any offered video.
  const requestPlayerVideo = (player, method, videoId, startSeconds) => {
    clearIframeCandidate();
    dismissedIframeVideoRef.current = null;
    startedVideoRef.current = null;
    lastLoadStartRef.current = { videoId, startSeconds, at: Date.now() };
    return requestTrackedPlayerVideo(pendingLoadRef, player, method, videoId, startSeconds, Date.now());
  };
  // The slider press in progress ({ moved }), or null: while held, the slider only previews until it is let go.
  const seekDragRef = useRef(null);
  // Keep the latest requested track/play intent available to asynchronous YouTube events.
  // A delayed PAUSED event from the previous video must not cancel a new track load.
  const activeVideoIdRef = useRef(current?.id || null);
  const playbackIntentRef = useRef(false);
  const recoveryStateRef = useRef({});
  const lastRoomCommandSeqRef = useRef(-1);
  // Room commands this device has made and not yet seen come back. Their Realtime echo can arrive before
  // the publish answer; this device has already applied them, so applying them again re-seeked (Phase 5).
  const ownRoomCommandsRef = useRef(new Set());
  // The newest partner row that arrived meanwhile. Only the server knows which came last, so it waits for
  // this device's own answer and is applied only if it is the newer one.
  const deferredRoomRowRef = useRef(null);
  const [roomCommandQueue] = useState(createRoomCommandQueue); // one at a time, so they reach the server in order
  // This device did something the room did not take (offline, a failed command, Personal Mode): the next
  // room row is applied even if its sequence number is not new.
  const roomOutOfSyncRef = useRef(false);
  // Where the room's song is, from the latest command; null while a command of our own is on its way.
  const roomPlaybackRef = useRef(null);
  const applyRoomStateRef = useRef(null);
  const reloadRoomRef = useRef(null);
  const roomContextRef = useRef({});
  // Which queue this account uses now: the room's in Together Mode, its own otherwise.
  const sharedQueue = Boolean(ROOM_ID) && playbackMode === 'together' && roomHasQueue;
  roomContextRef.current = { mode: playbackMode, userId: session?.user?.id, ready: roomReady };
  const [driftMonitor] = useState(createDriftMonitor);
  const roomTickRef = useRef(null);
  const pausedTickRef = useRef(null);
  const pausedTicksRef = useRef(0); // clock ticks in a row that the song was found paused
  const [heard, setHeard] = useState(false); // the player is really playing, give or take a short gap between songs
  const heardTickRef = useRef(null);
  const titleTickRef = useRef(null);
  const silentTicksRef = useRef(0);
  const endedWaitRef = useRef(null); // a song ended here and another device, or a reconnect, should move on
  const roomControllerIdRef = useRef(null);
  const roomPlaybackCommandRef = useRef(null);
  const endedTransitionRef = useRef(new Set());
  const handleTrackEndedRef = useRef(null);
  const handlePlayerErrorRef = useRef(null);
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY;
  const searchRequestRef = useRef(0);
  const youtubeProvider = useMemo(() => createYouTubeProvider({ apiKey }), [apiKey]);
  // Which providers may play, in the fixed order JioSaavn → Gaana → YouTube: each needs its
  // Admin switch (shared, from Supabase) and its device switch on, and must be configured.
  // JioSaavn and Gaana report "not configured", so only the official YouTube player can be
  // chosen today. Unknown shared settings leave every provider off.
  const [globalProviders] = useState(() => createGlobalProviderSettings({ client: supabase }));
  const [providerSnapshot, setProviderSnapshot] = useState(() => globalProviders.snapshot());
  const providerManager = useMemo(() => createProviderManager({
    // The official player needs no key; search reports a missing key on its own.
    providers: [createJioSaavnProvider(), createGaanaProvider(), createYouTubeAdapter(youtubeProvider, { configured: true })],
    settings: createProviderSettings({ global: globalProviders }),
  }), [youtubeProvider, globalProviders]);
  const youtubeAllowed = providerManager.activeProviderIds().includes('youtube');
  const providersUnknown = providerSnapshot.source === 'none';
  const PROVIDERS_UNLOADED_TEXT = 'Music providers could not be loaded. Check your connection and try again.';
  const playbackBlockedText = providersUnknown ? PROVIDERS_UNLOADED_TEXT : 'Playback is unavailable: an Admin has turned off YouTube, the only provider that can play songs right now.';
  const searchBlockedText = providersUnknown ? PROVIDERS_UNLOADED_TEXT : 'Search is unavailable: an Admin has turned off YouTube, the only provider that can search right now.';
  const refreshProviders = () => globalProviders.load().then(() => setProviderSnapshot(globalProviders.snapshot()));
  const youtubeAllowedBeforeRef = useRef(youtubeAllowed);
  const iframeSelectionTickRef = useRef(null);
  const diagnosticsRef = useRef(null);
  const pointerDiagnosticsRef = useRef(null);
  const diagnosticsDownloadRef = useRef(null);
  const reportProblemRef = useRef(null);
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
    if (!diagnosticsRef.current) return;
    const buttons = [diagnosticsDownloadRef.current, reportProblemRef.current].filter(Boolean);
    const context = () => ({ playbackMode, roomReady, roomStatus, playerReady, currentVideoId: current?.id || null, playing, viewport: { width: window.innerWidth, height: window.innerHeight }, dock: { hidden: youtubeDock.hidden, side: youtubeDock.side, left: youtubeDock.left, top: youtubeDock.top } });
    const detach = buttons.map(button => attachDiagnosticsDownload(diagnosticsRef.current, button, context));
    return () => detach.forEach(remove => remove());
  }, [session?.user?.id, settingsOpen, playbackMode, roomReady, roomStatus, playerReady, current?.id, playing, youtubeDock]);



useEffect(() => {
  let active = true;
  // An expired sign-in is renewed over the network first. Without a connection that takes long, so the
  // sign-in form does not wait for it for ever.
  const checked = () => { if (active) setAuthChecked(true); };
  const timer = setTimeout(checked, 8000);
  supabase.auth.getSession().then(({ data }) => {
    if (active) setSession(data.session);
  }).finally(checked);

  const { data: listener } = supabase.auth.onAuthStateChange(
    (_event, session) => {
      if (active) setSession(session);
    }
  );

  return () => {
    active = false;
    clearTimeout(timer);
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
  // Personal Mode has no use for the room: nothing from it is applied or shown.
  if (!modeKnown || playbackMode !== 'together') { setRoomReady(false); setRoomStatus(ROOM_STATUS_TEXT.checking); return; }

  let active = true;
  let retryTimer = null;
  let retryAttempt = 0;
  // Set when Supabase rejects the live room subscription; room reloads must not report "connected" then.
  let liveUpdatesFailed = false;
  let subscribed = false;

  // The shared queue. Every change raises queue_rev on the room row, so it arrives, is polled and recovers
  // after a reconnect like any other room row. The queue is then read together with its revision, one read
  // at a time, so an older answer never replaces a newer one.
  const showQueue = (row) => {
    const before = roomQueueRef.current;
    const items = (row.pw_shared_queue || []).map(e => ({ entryId: e.id, addedBy: e.added_by, track: { id: e.video_id, title: e.title, artist: e.artist || '', duration: 'YouTube', thumbnail: thumb(e.video_id) } })).sort((a, b) => a.entryId - b.entryId);
    const missingFrom = (list, others) => list.filter(i => i.addedBy !== session.user.id && !others.some(o => o.entryId === i.entryId));
    const added = before ? missingFrom(items, before.items) : [];
    // A song that left the queue was removed only if it was not played. After missed commands that is not known.
    const { ids: playedIds, missed } = roomPlayedRef.current;
    const removed = before && !missed && Number(row.command_seq) <= lastRoomCommandSeqRef.current + 1
      ? missingFrom(before.items, items).filter(i => i.track.id !== row.current_video_id && !playedIds.has(i.track.id) && !leavingEntriesRef.current.has(i.entryId)) : [];
    roomPlayedRef.current = { ids: new Set(), missed: false };
    items.forEach(i => roomSongsRef.current.set(i.track.id, i.track));
    leavingEntriesRef.current.forEach(id => { if (!items.some(i => i.entryId === id)) leavingEntriesRef.current.delete(id); });
    roomQueueRef.current = { rev: Number(row.queue_rev), items };
    setRoomQueue(roomQueueRef.current);
    const [news, verb] = added.length ? [added, 'added'] : [removed, 'removed'];
    if (news.length) setToast(`${partnerTitleRef.current} ${verb} ${news.length > 1 ? `${news.length} songs` : news[0].track.title} ${verb === 'added' ? 'to' : 'from'} the queue`);
  };
  let queueRead = null;
  let queueReadAfter = null;
  let queueRevAsked = -1;
  const loadQueue = () => {
    if (queueRead) return queueReadAfter ||= queueRead.then(() => { queueReadAfter = null; return loadQueue(); });
    queueRead = checkRoom(supabase.from('pw_room').select('id, queue_rev, command_seq, current_video_id, pw_shared_queue(id, added_by, video_id, title, artist)').eq('id', ROOM_ID).maybeSingle()).then(({ row, message }) => {
      queueRead = null;
      if (!active) return;
      setRoomQueueFailed(!row);
      if (row) showQueue(row);
      else { queueRevAsked = -1; console.error('Could not load the shared queue:', message || 'no answer'); } // the next room row asks again
    });
    return queueRead;
  };
  loadRoomQueueRef.current = loadQueue;
  const noteQueueRev = (row) => {
    setRoomHasQueue(row.queue_rev != null);
    const rev = Number(row.queue_rev);
    if (row.queue_rev == null || rev <= queueRevAsked || rev <= (roomQueueRef.current?.rev ?? -1)) return;
    queueRevAsked = rev;
    loadQueue();
  };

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

  // What the partner just did, in a few words, or nothing when a song simply follows the one before.
  const partnerNews = (row, track) => {
    const player = youtubePlayerRef.current;
    const who = partnerTitleRef.current;
    if (row.current_video_id && activeVideoIdRef.current !== row.current_video_id) {
      const duration = Number(player?.getDuration?.());
      if (player?.getPlayerState?.() === window.YT?.PlayerState?.ENDED || (duration > 0 && duration - Number(player.getCurrentTime?.()) <= SONG_END_S)) return '';
      return track ? `${who} played ${track.title}` : `${who} changed the song`;
    }
    if (Boolean(row.is_playing) !== playbackIntentRef.current) return row.is_playing ? `${who} pressed play` : `${who} paused`;
    return row.command_type === 'seek' ? `${who} moved to ${formatTime(Number(row.playback_position))}` : '';
  };
  let joined = false; // the first row says how the room is, not what the partner just did

  const applyRoomState = (row) => {
    diagnosticsRef.current?.record('together', 'room-state-received', { commandId: row?.command_id || null, sequence: Number(row?.command_seq ?? 0), commandType: row?.command_type || null, videoId: row?.current_video_id || null, isPlaying: Boolean(row?.is_playing), updatedAt: row?.updated_at || null });
    if (!row || !active || playbackMode !== 'together') return;
    if (row.id !== ROOM_ID || (row.command_type && !ROOM_COMMAND_TYPES.includes(row.command_type))) {
      diagnosticsRef.current?.record('together', 'room-state-ignored', { reason: 'not-a-room-command' });
      return;
    }
    // Any authoritative row proves the room is reachable, including a duplicate of the row already
    // applied. Setting this only after the sequence checks left a reconnect's refresh stuck on
    // "Checking Together room..." until the next room command (#36).
    setRoomStatus(liveUpdatesFailed ? ROOM_STATUS_TEXT.liveUnavailable : ROOM_STATUS_TEXT.connected);
    setRoomReady(true);
    noteQueueRev(row);
    const justJoined = !joined;
    joined = true;

    // Ignore duplicate or out-of-order room events. The database assigns each
    // command an atomic sequence number, so older realtime deliveries cannot
    // roll the player back.
    const incomingSeq = Number(row.command_seq ?? 0);
    if (incomingSeq < lastRoomCommandSeqRef.current) {
      diagnosticsRef.current?.record('together', 'room-state-ignored', { reason: 'stale-sequence', sequence: incomingSeq, latestSequence: lastRoomCommandSeqRef.current });
      return;
    }
    if (incomingSeq === lastRoomCommandSeqRef.current && lastRoomCommandSeqRef.current !== -1 && !roomOutOfSyncRef.current) {
      diagnosticsRef.current?.record('together', 'room-state-ignored', { reason: 'duplicate-sequence', sequence: incomingSeq });
      return;
    }
    const ownEcho = Boolean(row.command_id) && ownRoomCommandsRef.current.has(row.command_id);
    if (!ownEcho && ownRoomCommandsRef.current.size) {
      diagnosticsRef.current?.record('together', 'room-state-deferred', { sequence: incomingSeq });
      if (!(Number(deferredRoomRowRef.current?.command_seq) > incomingSeq)) deferredRoomRowRef.current = row;
      return;
    }
    const isNew = incomingSeq > lastRoomCommandSeqRef.current;
    noteRoomCommand(row);
    if (ownEcho) {
      diagnosticsRef.current?.record('together', 'room-state-ignored', { reason: 'own-command-echo', sequence: incomingSeq });
      settleOwnCommand(row.command_id);
      return;
    }

    const knownTrack = [...demoTracks, ...knownTracksRef.current].find(
      (track) => track.id === row.current_video_id
    ) || roomSongsRef.current.get(row.current_video_id);
    if (isNew && !justJoined && row.command_by !== session.user.id && serverClock.now() - new Date(row.updated_at).getTime() < PARTNER_NEWS_MS) {
      const news = partnerNews(row, knownTrack);
      if (news) setToast(news);
    }

    if (row.current_video_id) {
      if (activeVideoIdRef.current !== row.current_video_id) {
        // A new song, as if picked here: a next-song search still running is out of date, and a slider
        // press begun on the old song is not a seek in this one.
        playSerialRef.current += 1;
        if (seekDragRef.current) seekDragRef.current.cancelled = true;
      }
      activeVideoIdRef.current = row.current_video_id;
      // A song the partner chose is not this account's own listening (an echo of our own pick keeps it).
      if (localPickRef.current !== row.current_video_id) localPickRef.current = null;
      // The room carries only the video ID, so keep the details already showing for that video.
      setCurrent((shown) => knownTrack || (shown?.id === row.current_video_id ? shown : {
        id: row.current_video_id,
        title: 'Shared YouTube song',
        artist: 'PurpleWave Together',
        duration: 'YouTube',
      }));
    }

    const targetPosition = roomPositionAt(readRoomPlayback(row), serverClock.now());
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
  applyRoomStateRef.current = applyRoomState;
  // Without a live channel the reload waits: SUBSCRIBED does it.
  reloadRoomRef.current = () => { if (active && subscribed) { retryAttempt = 0; refreshRoomState(); } };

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
      // Supabase confirms the channel join first and reports a rejected postgres_changes subscription
      // (for example, pw_room missing from the supabase_realtime publication) only as a system message.
      .on('system', {}, (payload) => {
        if (!active || payload?.extension !== 'postgres_changes') return;
        diagnosticsRef.current?.record('together', 'live-updates', { status: payload.status || null });
        if (payload.status === 'error') {
          liveUpdatesFailed = true;
          setRoomStatus(ROOM_STATUS_TEXT.liveUnavailable);
        } else if (payload.status === 'ok' && liveUpdatesFailed) {
          liveUpdatesFailed = false;
          setRoomStatus(ROOM_STATUS_TEXT.connected);
        }
      })
      .subscribe((status) => {
        diagnosticsRef.current?.record('together', 'channel-status', { status });
        subscribed = status === 'SUBSCRIBED';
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
          setRoomStatus(navigator.onLine === false ? ROOM_STATUS_TEXT.offline : ROOM_STATUS_TEXT.error);
        } else if (status === 'CLOSED' && active) {
          setRoomReady(false);
          setRoomStatus(ROOM_STATUS_TEXT.disconnected);
          clearTimeout(reopenTimer);
          reopenTimer = setTimeout(openRoom, ROOM_REOPEN_MS);
        }
      });

    return channel;
  };

  let roomChannel = null;
  let reopenTimer = null;
  const openRoom = () => connectRoom().then((channel) => {
    roomChannel = channel;
    if (!active && roomChannel) supabase.removeChannel(roomChannel);
  });
  openRoom();

  const pollTimer = setInterval(async () => {
    if (!subscribed) return;
    const result = await checkRoom(supabase.from('pw_room').select('*').eq('id', ROOM_ID).maybeSingle());
    if (active && subscribed && result.row) applyRoomState(result.row);
  }, ROOM_POLL_MS);
  const onOffline = () => { setRoomReady(false); setRoomStatus(ROOM_STATUS_TEXT.offline); };
  const onOnline = () => { setRoomStatus(ROOM_STATUS_TEXT.disconnected); onBack(); };
  const onBack = () => { if (document.visibilityState !== 'hidden') reloadRoomRef.current(); };
  window.addEventListener('offline', onOffline);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onBack);

  return () => {
    active = false;
    clearTimeout(retryTimer);
    clearTimeout(reopenTimer);
    clearInterval(pollTimer);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onBack);
    if (roomChannel) supabase.removeChannel(roomChannel);
    // The room's queue goes with the room: not into Personal Mode, nor to another account.
    loadRoomQueueRef.current = null;
    clearRoomQueue();
  };
}, [session?.user?.id, playbackMode, modeKnown]);

function clearRoomQueue() {
  roomQueueRef.current = null;
  leavingEntriesRef.current.clear();
  roomSongsRef.current.clear();
  roomPlayedRef.current = { ids: new Set(), missed: false };
  setRoomQueue(null);
  setRoomQueueFailed(false);
}
// The songs waiting in the room's queue, in order, without those this device has just played or removed.
const waitingInRoom = () => (roomQueueRef.current?.items || []).filter(i => !leavingEntriesRef.current.has(i.entryId));
function markLeaving(entryId, leaving) {
  if (leaving) leavingEntriesRef.current.add(entryId); else leavingEntriesRef.current.delete(entryId);
  setRoomQueue(shown => shown && { ...shown });
}

// Adds to or removes from the room's queue. Answers what the server did, or null when it did nothing.
async function changeRoomQueue(fn, args) {
  if (!roomReady) { setToast('Not connected to your room. Try again in a moment.'); return null; }
  const userId = session.user.id;
  const send = async () => {
    const request = supabase.rpc(fn, { p_room_id: ROOM_ID, ...args });
    return request.abortSignal && AbortSignal.timeout ? request.abortSignal(AbortSignal.timeout(ROOM_COMMAND_TIMEOUT_MS)) : request;
  };
  let { data, error } = await send();
  // No answer from the database (its errors have a code of five characters or more): ask once more. If the
  // first request did arrive, its ID makes the second one do nothing.
  if (error && !/^\w{5,}$/.test(error.code || '') && roomContextRef.current.userId === userId) ({ data, error } = await send());
  if (roomContextRef.current.userId !== userId || roomContextRef.current.mode !== 'together') return null;
  if (error) {
    console.error('Could not change the shared queue:', error.message);
    setToast('Could not change the shared queue. Try again.');
    return null;
  }
  loadRoomQueueRef.current?.();
  return data;
}
async function addToRoomQueue(track) {
  const slow = setTimeout(() => setToast('Adding to the shared queue...'), 800);
  const answer = await changeRoomQueue('pw_add_to_room_queue', { p_request_id: makeRoomCommandId(), p_video_id: track.id, p_title: track.title || 'YouTube song', p_artist: track.artist || '' });
  clearTimeout(slow);
  if (answer) setToast({ already: 'Already in the shared queue', full: 'The shared queue is full' }[answer] || 'Added to the shared queue');
}
async function removeFromRoomQueue(item) {
  markLeaving(item.entryId, true);
  const answer = await changeRoomQueue('pw_remove_from_room_queue', { p_entry_id: item.entryId });
  if (!answer) markLeaving(item.entryId, false);
  else setToast(answer === 'gone' ? 'That song had already left the queue' : 'Removed from the shared queue');
}

function makeRoomCommandId() {
  try { return window.crypto?.randomUUID?.() || `pw-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  catch { return `pw-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

// The latest command the server has put in order, whoever sent it.
function noteRoomCommand(row) {
  if (Number(row.command_seq ?? 0) > lastRoomCommandSeqRef.current + 1) roomPlayedRef.current.missed = true;
  if (row.current_video_id) roomPlayedRef.current.ids.add(row.current_video_id);
  lastRoomCommandSeqRef.current = Number(row.command_seq ?? 0);
  roomControllerIdRef.current = row.command_by || null;
  roomPlaybackCommandRef.current = { videoId: row.current_video_id || null, commandSeq: lastRoomCommandSeqRef.current, commandId: row.command_id || null };
  roomPlaybackRef.current = readRoomPlayback(row);
  roomOutOfSyncRef.current = false;
}

// A command of this device was answered, came back or was dropped. After the last one, a partner row that
// was waiting is applied if it is newer, and a device the room did not follow loads the room again.
function settleOwnCommand(commandId) {
  ownRoomCommandsRef.current.delete(commandId);
  if (ownRoomCommandsRef.current.size) return;
  const waiting = deferredRoomRowRef.current;
  deferredRoomRowRef.current = null;
  if (waiting) applyRoomStateRef.current?.(waiting);
  if (roomOutOfSyncRef.current) reloadRoomRef.current?.();
}

// Where the room's song is now, or null when the room is not playing this video.
function roomPositionFor(videoId) {
  const room = roomPlaybackRef.current;
  return playbackMode === 'together' && room && videoId && room.videoId === videoId ? roomPositionAt(room, serverClock.now()) : null;
}

// entry: { entryId, required } when the song is waiting in the room's queue. required (Next and the end of a
// song): the server refuses the command if the entry is gone by then.
async function publishRoomCommand(track, position, shouldPlay, commandType, entry = null) {
  const commandId = makeRoomCommandId();
  const authorized = isAllowedRoomUser(session?.user?.id);
  if (!authorized || !roomReady) {
    diagnosticsRef.current?.record('together', 'command-skipped', { commandId, commandType, reason: authorized ? 'room-not-ready' : 'not-authorized' });
    roomOutOfSyncRef.current = true;
    if (entry) markLeaving(entry.entryId, false);
    // Before the first connection the room's own song is about to appear anyway.
    if (authorized && lastRoomCommandSeqRef.current !== -1) setToast('Not connected to your room. This plays only on your device until it is back.');
    return;
  }
  const userId = session.user.id;
  const serial = playSerialRef.current;
  const requestedAt = Date.now();
  ownRoomCommandsRef.current.add(commandId);
  roomPlaybackRef.current = null;
  const sent = await roomCommandQueue.enqueue({ userId, getContext: () => roomContextRef.current }, () => {
    // The song played on while an earlier command was being sent.
    const waited = shouldPlay ? (Date.now() - requestedAt) / 1000 : 0;
    return sendRoomCommand(commandId, track, position + (waited < SEEK_TOLERANCE_S ? 0 : waited), shouldPlay, commandType, entry);
  });
  if (roomContextRef.current.userId !== userId) return; // signed out meanwhile: this is another account's room
  if (sent.skipped) roomOutOfSyncRef.current = true;
  if (entry && (sent.skipped || sent.failed)) markLeaving(entry.entryId, false);
  if (sent.entryGone) {
    // If the room is on a newer command, the partner's device moved on first: follow it. Otherwise the song
    // was removed just before it was to play: go on to the next one, unless something else was started here.
    const seen = lastRoomCommandSeqRef.current;
    const [{ row }] = await Promise.all([checkRoom(supabase.from('pw_room').select('*').eq('id', ROOM_ID).maybeSingle()), loadRoomQueueRef.current?.()]);
    if (roomContextRef.current.userId !== userId) return;
    if (roomContextRef.current.mode === 'together' && row && Number(row.command_seq) === seen && lastRoomCommandSeqRef.current === seen && playSerialRef.current === serial) nextTrackRef.current();
    else roomOutOfSyncRef.current = true;
  }
  settleOwnCommand(commandId);
}

async function sendRoomCommand(commandId, track, position, shouldPlay, commandType, entry) {
  const userId = session.user.id;
  const requestStartedAt = performance.now();
  const sentAt = Date.now();
  diagnosticsRef.current?.record('together', 'command-send', { commandId, commandType, videoId: track?.id || null, shouldPlay: Boolean(shouldPlay), position: Math.round(Number(position) || 0), roomReady });
  const request = supabase.rpc('pw_publish_room_command', {
    p_room_id: ROOM_ID,
    p_video_id: track?.id || null,
    p_position: Math.max(0, Number(position) || 0),
    p_is_playing: Boolean(shouldPlay),
    p_command_type: commandType,
    p_command_id: commandId,
    ...(entry?.required && { p_queue_entry_id: entry.entryId }),
  });
  const { data, error } = await (request.abortSignal && AbortSignal.timeout ? request.abortSignal(AbortSignal.timeout(ROOM_COMMAND_TIMEOUT_MS)) : request);
  if (roomContextRef.current.userId !== userId) return {};
  if (error) {
    diagnosticsRef.current?.record('together', 'command-failed', { commandId, commandType, message: error.message });
    if (error.code === 'PW001') return { entryGone: true };
    console.error(`Could not sync PurpleWave ${commandType}:`, error.message);
    setToast('Could not sync with your room partner');
    // Later commands were made on top of this one: drop them too and go back to what the room has.
    roomCommandQueue.invalidate();
    roomOutOfSyncRef.current = true;
    return { failed: true };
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
    serverClock.observe(Date.parse(row.updated_at), sentAt, Date.now());
    // An answer older than a row already seen must not hand the queue back to this device.
    if (isCurrentRoomAcknowledgement(row.command_seq, lastRoomCommandSeqRef.current)) noteRoomCommand(row);
  }
  return {};
}

// positionOverride: a known start position (a confirmed YouTube video keeps playing where it was).
async function publishRoomState(track, shouldPlay, commandType = 'playback', positionOverride = null, entry = null) {
  if (!session?.user?.id) return;
  const position = positionOverride !== null ? positionOverride
    : track?.id === current?.id && youtubePlayerRef.current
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
  await publishRoomCommand(track, position, shouldPlay, commandType, entry);
}

function sendYouTubeCommand(command) {
  const player = youtubePlayerRef.current;
  if (!player) return;
  if (command === 'playVideo') player.playVideo?.();
  if (command === 'pauseVideo') player.pauseVideo?.();
}

// Load the shared provider switches on sign-in and when the tab comes back into view.
useEffect(() => {
  if (!session) return undefined;
  let active = true;
  const refresh = () => globalProviders.load().then(() => { if (active) setProviderSnapshot(globalProviders.snapshot()); });
  refresh();
  const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
  document.addEventListener('visibilitychange', onVisible);
  return () => { active = false; document.removeEventListener('visibilitychange', onVisible); };
}, [Boolean(session), globalProviders]);

// YouTube switched off while in use: stop locally. Nothing is published, so one device
// cannot pause the room for the other member.
useEffect(() => {
  const wasAllowed = youtubeAllowedBeforeRef.current;
  youtubeAllowedBeforeRef.current = youtubeAllowed;
  if (!wasAllowed || youtubeAllowed) return;
  diagnosticsRef.current?.record('playback', 'provider-disabled', { provider: 'youtube', source: providerSnapshot.source });
  playbackIntentRef.current = false;
  youtubePlayerRef.current?.pauseVideo?.();
  setPlaying(false);
  setToast(playbackBlockedText);
}, [youtubeAllowed]);

// Load YouTube's official IFrame Player API and create one player per device.
useEffect(() => {
  if (!session) return;

  let ready = false;
  let frameFailed = false;
  let readyTimer = null;
  const createPlayer = () => {
    if (!window.YT?.Player || !playerRef.current || youtubePlayerRef.current) return;
    frameFailed = false;
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => { frameFailed = true; setPlayerApiFailed(true); }, PLAYER_LOAD_LIMIT_MS);
    const initialVideoId = current?.id || demoTracks[0].id;
    clearIframeCandidate();
    recordPendingLoad(pendingLoadRef, initialVideoId, Date.now());
    youtubePlayerRef.current = new window.YT.Player('purplewave-youtube-player', {
      videoId: initialVideoId,
      playerVars: {
        enablejsapi: 1,
        origin: window.location.origin,
        playsinline: 1,
        rel: 0,
      },
      events: {
        onReady: (event) => {
          ready = true;
          clearTimeout(readyTimer);
          diagnosticsRef.current?.record('youtube', 'player-ready', { videoId: current?.id || null });
          setPlayerReady(true);
          setPlayerError('');
          setPlayerApiFailed(false);
          event.target.setVolume(muted ? 0 : volume);
          // The load effect below cues the current track. Cueing here used the track from when the player was
          // created, which could be older than the one restored since.
        },
        onStateChange: (event) => {
          diagnosticsRef.current?.record('youtube', 'player-state', { state: event.data, actualPlaying: event.data === window.YT.PlayerState.PLAYING, desiredPlaying: playbackIntentRef.current, videoId: event.target?.getVideoData?.()?.video_id || null, currentVideoId: activeVideoIdRef.current });
          const eventVideoId = event.target?.getVideoData?.()?.video_id || null;
          if (event.data === window.YT.PlayerState.PLAYING) startedVideoRef.current = eventVideoId;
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
          handlePlayerErrorRef.current?.(event.data);
        },
      },
    });
  };

  // A script that fails to load (offline, blocked) left no player and no message, for good: it is now
  // removed and loaded again when the connection returns, the tab is shown, or after a short wait.
  // That script only adds a second one, which can fail or hang by itself. YouTube's loader does nothing
  // while its own YT.loading mark is set, so the mark goes too.
  let script = null;
  let retryTimer = null;
  const widgetScript = () => document.getElementById('www-widgetapi-script');
  const onScriptError = () => {
    if (window.YT?.Player) return;
    diagnosticsRef.current?.record('youtube', 'api-load-failed');
    script?.remove();
    script = null;
    widgetScript()?.remove();
    window.YT = undefined;
    setPlayerApiFailed(true);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(loadApiScript, 15000);
  };
  const onScriptLoad = () => widgetScript()?.addEventListener('error', onScriptError);
  function loadApiScript() {
    if (window.YT?.Player || youtubePlayerRef.current) return;
    clearTimeout(retryTimer);
    script?.removeEventListener('error', onScriptError);
    script = document.querySelector('script[data-purplewave-youtube-api]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.dataset.purplewaveYoutubeApi = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('error', onScriptError);
    script.addEventListener('load', onScriptLoad);
    retryTimer = setTimeout(onScriptError, PLAYER_LOAD_LIMIT_MS);
  }
  const retryWhenVisible = () => { if (document.visibilityState !== 'hidden' && !script) loadApiScript(); };
  // The player's own page can fail too, and YouTube reports nothing then. After a while say so; make a new
  // player when the connection returns, or when the tab is shown again after that.
  const recreatePlayer = event => {
    const player = youtubePlayerRef.current;
    if (!player || ready || document.visibilityState === 'hidden' || (event.type !== 'online' && !frameFailed)) return;
    diagnosticsRef.current?.record('youtube', 'player-recreated');
    player.destroy?.();
    youtubePlayerRef.current = null;
    lastLoadedVideoRef.current = null;
    createPlayer();
  };
  window.addEventListener('online', recreatePlayer);
  document.addEventListener('visibilitychange', recreatePlayer);

  if (window.YT?.Player) {
    createPlayer();
  } else {
    loadApiScript();
    window.addEventListener('online', retryWhenVisible);
    document.addEventListener('visibilitychange', retryWhenVisible);
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      createPlayer();
    };
  }

  return () => {
    clearTimeout(retryTimer);
    clearTimeout(readyTimer);
    script?.removeEventListener('error', onScriptError);
    script?.removeEventListener('load', onScriptLoad);
    widgetScript()?.removeEventListener('error', onScriptError);
    window.removeEventListener('online', recreatePlayer);
    document.removeEventListener('visibilitychange', recreatePlayer);
    window.removeEventListener('online', retryWhenVisible);
    document.removeEventListener('visibilitychange', retryWhenVisible);
    youtubePlayerRef.current?.destroy?.();
    youtubePlayerRef.current = null;
    lastLoadedVideoRef.current = null;
    clearIframeCandidate();
    setPlayerReady(false);
  };
}, [Boolean(session)]);

// Load a changed track. Remote playback may need one local tap on mobile.
useEffect(() => {
  const player = youtubePlayerRef.current;
  if (!playerReady || !player || !current?.id || !youtubeAllowed) return;
  if (lastLoadedVideoRef.current === current.id) return;

  // The player can become ready long after the room answered, so ask where the song is now.
  const startSeconds = roomPositionFor(current.id) ?? Math.max(0, Number(playbackPosition) || 0);
  lastLoadedVideoRef.current = current.id;
  setPlayerError('');
  if (playing && typeof player.loadVideoById === 'function') {
    // Leave needsUserPlay alone: the play/pause effect below re-runs for the new video and flags a
    // blocked start only if PLAYING has not arrived after its grace period. Setting it here marked every
    // next-track load as blocked and flashed Play in the bar until the iframe reported PLAYING.
    requestPlayerVideo(player, 'load', current.id, startSeconds);
  } else if (typeof player.cueVideoById === 'function') {
    requestPlayerVideo(player, 'cue', current.id, startSeconds);
    setNeedsUserPlay(false);
  }
}, [playerReady, current?.id, playbackPosition, playing, youtubeAllowed]);

// Apply a remote seek even when this device already has the same YouTube video loaded.
// This uses the official IFrame API and does not alter or hide the YouTube player.
useEffect(() => {
  if (!remoteSeekRequest || !playerReady || !youtubePlayerRef.current) return;
  if (remoteSeekRequest.videoId !== current?.id) return;

  const player = youtubePlayerRef.current;
  if (lastLoadedVideoRef.current === remoteSeekRequest.videoId) {
    const position = roomPositionFor(remoteSeekRequest.videoId) ?? Math.max(0, Number(remoteSeekRequest.position) || 0);
    const started = hasVideoStarted(player) || startedVideoRef.current === remoteSeekRequest.videoId;
    const load = lastLoadStartRef.current?.videoId === remoteSeekRequest.videoId ? lastLoadStartRef.current : null;
    // How far off the load began. After a refresh the saved song starts to load before the room answers, behind
    // it by as long as the refresh took; the loading time then comes on top, and the song had to be corrected
    // with an audible seek. Time spent loading since then is not a wrong start.
    const loadingFor = load && playbackIntentRef.current ? (Date.now() - load.at) / 1000 : 0;
    if (started) {
      // A seek interrupts the sound, so a small difference is left alone unless the song is paused.
      const away = Math.abs(position - Number(player.getCurrentTime?.()));
      if (!(away < (playbackIntentRef.current ? SEEK_TOLERANCE_S : 0.1))) player.seekTo?.(position, true);
    } else if (!load || Math.abs(position - load.startSeconds) >= 2 || Math.abs(position - loadingFor - load.startSeconds) >= SEEK_TOLERANCE_S) {
      // A seekTo sent before the video has started throws the load away and YouTube plays from 0:00,
      // which restarted a device that rejoined after a refresh. Reload at the room position instead.
      if (playbackIntentRef.current) requestPlayerVideo(player, 'load', remoteSeekRequest.videoId, position);
      else requestPlayerVideo(player, 'cue', remoteSeekRequest.videoId, position);
    }
  }
  setRemoteSeekRequest(null);
}, [remoteSeekRequest, playerReady, current?.id]);

// Keep remote play/pause changes in sync. A blocked mobile autoplay shows a tap-to-start prompt.
useEffect(() => {
  const player = youtubePlayerRef.current;
  if (!playerReady || !player || !current?.id) return;
  // A room update can ask to play while YouTube is off here: stay silent and do not prompt.
  if (playing && !youtubeAllowed) return;
  if (playing) {
    player.playVideo?.();
    // getPlayerState() is still UNSTARTED/BUFFERING right after playVideo(), so checking it immediately
    // flagged every start as blocked. Ask for a tap only if PLAYING has not arrived after a grace period.
    // A song still buffering was not blocked, only slow: a tap would not help, so look again later.
    let confirmTimer = null;
    const confirm = () => {
      const state = player.getPlayerState?.();
      if (state === window.YT?.PlayerState?.BUFFERING) confirmTimer = setTimeout(confirm, AUTOPLAY_CONFIRM_MS);
      else if (state !== window.YT?.PlayerState?.PLAYING) setNeedsUserPlay(true);
    };
    confirmTimer = setTimeout(confirm, AUTOPLAY_CONFIRM_MS);
    return () => clearTimeout(confirmTimer);
  } else {
    player.pauseVideo?.();
    setNeedsUserPlay(false);
  }
}, [playerReady, playing, current?.id, youtubeAllowed]);

// Keep the local time display fresh without writing to the database every second.
useEffect(() => {
  const timer = window.setInterval(() => {
    const player = youtubePlayerRef.current;
    if (player?.getCurrentTime && !seekDragRef.current) setCurrentTime(player.getCurrentTime() || 0);
    if (player?.getDuration) setTrackDuration(player.getDuration() || 0);
    iframeSelectionTickRef.current?.();
    roomTickRef.current?.();
    pausedTickRef.current?.();
    heardTickRef.current?.();
    titleTickRef.current?.();
  }, 500);
  return () => window.clearInterval(timer);
}, []);

// Together upkeep on the clock above: move on from a song that ended with nobody else doing it, and seek
// back to the room position when this device has drifted from it. Nothing is published for a drift seek.
roomTickRef.current = () => {
  const player = youtubePlayerRef.current;
  const room = roomPlaybackRef.current;
  const commandSeq = lastRoomCommandSeqRef.current;
  if (playbackMode !== 'together' || !player || !playerReady || !room || roomOutOfSyncRef.current) { driftMonitor.skip(); return; }
  const now = Date.now();
  const ended = endedWaitRef.current;
  if (ended && (ended.commandSeq !== commandSeq || player.getPlayerState?.() === window.YT?.PlayerState?.PLAYING)) endedWaitRef.current = null;
  else if (ended) {
    if (!roomReady) ended.readySince = null;
    else if (now - (ended.readySince ??= now) >= (roomControllerIdRef.current === session?.user?.id ? 0 : ROOM_TAKEOVER_MS)) {
      endedWaitRef.current = null;
      handleTrackEndedRef.current?.(player, true);
    }
    return;
  }
  const following = youtubeAllowed && room.playing && playbackIntentRef.current && !seekDragRef.current
    && player.getPlayerState?.() === window.YT?.PlayerState?.PLAYING && player.getVideoData?.()?.video_id === room.videoId;
  if (!following) { driftMonitor.skip(); return; }
  const expected = roomPositionAt(room, serverClock.now());
  const actual = Number(player.getCurrentTime?.());
  if (!driftMonitor.shouldCorrect({ commandSeq, expected, actual, duration: Number(player.getDuration?.()), now })) return;
  diagnosticsRef.current?.record('together', 'drift-corrected', { videoId: room.videoId, seconds: Math.round((expected - actual) * 10) / 10 });
  player.seekTo?.(expected, true);
};

// After a dropped connection YouTube waits longer and longer before it tries again by itself. If the song has
// not moved shortly after the connection is back, load it again where it stopped (or where the room is now).
useEffect(() => {
  let timer = null;
  const onOnline = () => {
    clearTimeout(timer);
    const player = youtubePlayerRef.current;
    const videoId = activeVideoIdRef.current;
    if (!player || !playerReady || !youtubeAllowed || !playbackIntentRef.current) return;
    const stoppedAt = Number(player.getCurrentTime?.()) || 0;
    timer = setTimeout(() => {
      const states = window.YT?.PlayerState || {};
      if (!playbackIntentRef.current || activeVideoIdRef.current !== videoId || ![states.BUFFERING, states.UNSTARTED].includes(player.getPlayerState?.())) return;
      if (Math.abs((Number(player.getCurrentTime?.()) || 0) - stoppedAt) > 0.5) return;
      const loadStart = lastLoadStartRef.current?.videoId === videoId ? lastLoadStartRef.current.startSeconds : 0;
      diagnosticsRef.current?.record('youtube', 'reloaded-after-reconnect', { videoId });
      setPlayerError('');
      requestPlayerVideo(player, 'load', videoId, roomPositionFor(videoId) ?? (stoppedAt || loadStart));
    }, RECONNECT_GRACE_MS);
  };
  window.addEventListener('online', onOnline);
  return () => { clearTimeout(timer); window.removeEventListener('online', onOnline); };
}, [playerReady, youtubeAllowed, playbackMode]);

// Personal Mode: a song paused in the YouTube player itself, or by a phone hiding the tab, is paused here too,
// or the bar would go on showing Pause and need two taps. The event alone is not enough (a late one can belong
// to the song before), so it has to stay paused for a while.
pausedTickRef.current = () => {
  const player = youtubePlayerRef.current;
  const pausedHere = playbackMode === 'personal' && playerReady && playbackIntentRef.current && !needsUserPlay && document.visibilityState !== 'hidden'
    && player?.getPlayerState?.() === window.YT?.PlayerState?.PAUSED && startedVideoRef.current === activeVideoIdRef.current && player.getVideoData?.()?.video_id === activeVideoIdRef.current;
  pausedTicksRef.current = pausedHere ? pausedTicksRef.current + 1 : 0;
  if (pausedTicksRef.current < 3) return;
  pausedTicksRef.current = 0;
  playbackIntentRef.current = false;
  setPlaying(false);
  publishRoomState(current, false, 'play_pause');
};

// The room row carries only the video ID. A partner's song that is not known here gets its title from the player.
titleTickRef.current = () => {
  if (!current?.id || !isPlaceholder(current)) return;
  const { video_id: videoId, title, author } = youtubePlayerRef.current?.getVideoData?.() || {};
  if (videoId === current.id && title) setCurrent({ ...current, title, artist: author || '' });
};

heardTickRef.current = () => {
  const sounding = youtubePlayerRef.current?.getPlayerState?.() === window.YT?.PlayerState?.PLAYING && Boolean(window.YT?.PlayerState);
  silentTicksRef.current = sounding ? 0 : silentTicksRef.current + 1;
  if (sounding !== heard && (sounding || silentTicksRef.current >= 6)) setHeard(sounding);
};

// Phones pause YouTube in a hidden tab without the app asking. Back in view, a Together song that was
// playing resumes (the check above then catches it up), or asks for a tap if the browser refuses.
useEffect(() => {
  let wasPlaying = false;
  let confirmTimer = null;
  const onVisibility = () => {
    const player = youtubePlayerRef.current;
    const states = window.YT?.PlayerState || {};
    if (document.visibilityState === 'hidden') { wasPlaying = player?.getPlayerState?.() === states.PLAYING; return; }
    const resume = wasPlaying && playbackMode === 'together' && playbackIntentRef.current && player?.getPlayerState?.() === states.PAUSED;
    wasPlaying = false;
    if (!resume) return;
    player.playVideo?.();
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => { if (playbackIntentRef.current && player.getPlayerState?.() === states.PAUSED) setNeedsUserPlay(true); }, AUTOPLAY_CONFIRM_MS);
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => { clearTimeout(confirmTimer); document.removeEventListener('visibilitychange', onVisibility); };
}, [playbackMode]);

// Samples the player on the clock above. Two consecutive samples of the same other video, playing and
// moving forward, outside any app-requested load, make it a candidate; it is then offered, not adopted.
const IFRAME_SAMPLE_MAX_GAP_MS = 1500;
iframeSelectionTickRef.current = () => {
  const player = youtubePlayerRef.current;
  const allowed = youtubeAllowed === true && !providersUnknown;
  if (!player || !playerReady || !allowed || document.visibilityState === 'hidden') { clearIframeCandidate(); return; }
  const data = player.getVideoData?.() || {};
  const sample = { at: Date.now(), state: player.getPlayerState?.(), dataVideoId: data.video_id, videoUrl: player.getVideoUrl?.(), currentTime: Number(player.getCurrentTime?.()) };
  const playingState = window.YT?.PlayerState;
  pendingLoadRef.current = settlePendingLoad(pendingLoadRef.current, sample, { playingState });
  const { result, candidate } = classifyPlayerSample(iframeSampleRef.current, sample, {
    youtubeAllowed: allowed, activeVideoId: activeVideoIdRef.current, pendingLoad: pendingLoadRef.current,
    playingState, maxSampleGapMs: IFRAME_SAMPLE_MAX_GAP_MS,
  });
  iframeSampleRef.current = candidate;
  const sampledId = readSampleVideoId(sample).videoId;
  if (sampledId && sampledId !== dismissedIframeVideoRef.current) dismissedIframeVideoRef.current = null;
  const shown = iframeCandidateRef.current;
  // An offer is withdrawn once the player shows anything else, including the app's own song.
  if (shown && (sampledId !== shown.videoId || shown.forActiveVideoId !== activeVideoIdRef.current)) {
    hideIframeOffer();
    return;
  }
  if (result !== 'confirm' || shown || candidate.videoId === dismissedIframeVideoRef.current) return;
  // Offer it only with a title to show: from PurpleWave's own lists, or from the player for this same video.
  const id = candidate.videoId;
  const known = [...demoTracks, ...results, ...queue, ...liked, ...recent, ...knownTracksRef.current].find(t => t.id === id && t.title);
  const playerTitle = data.video_id === id && typeof data.title === 'string' ? data.title.trim() : '';
  if (!known && !playerTitle) return;
  const track = known || { id, title: playerTitle, artist: typeof data.author === 'string' ? data.author.trim() : '', duration: 'YouTube', thumbnail: thumb(id) };
  iframeCandidateTokenRef.current += 1;
  const next = { videoId: id, track, forActiveVideoId: activeVideoIdRef.current, token: iframeCandidateTokenRef.current };
  iframeCandidateRef.current = next;
  setIframeCandidate(next);
};

// Withdraw any offer, and require fresh samples, when the tab is hidden or shown again, when the app's
// song changes, and when YouTube is switched off or its settings are unknown.
useEffect(() => {
  const onVisibility = () => clearIframeCandidate();
  document.addEventListener('visibilitychange', onVisibility);
  return () => document.removeEventListener('visibilitychange', onVisibility);
}, []);
useEffect(() => { clearIframeCandidate(); dismissedIframeVideoRef.current = null; }, [current?.id]);
// While the offer shows, keep it clear of a dock the user has moved (the dock publishes its box on the
// shell). A hidden dock or one in its default place keeps the usual CSS placement.
useLayoutEffect(() => {
  const prompt = iframePromptRef.current;
  const shell = prompt?.closest('.app-shell');
  if (!iframeCandidate || !prompt || !shell) { setIframePromptPlace(null); return undefined; }
  const update = () => {
    if (shell.dataset.dockPlacement !== 'moved') { setIframePromptPlace(null); return; }
    const px = name => parseFloat(shell.style.getPropertyValue(name));
    const clearance = Number.isFinite(px('--pw-dock-bar-clearance')) ? px('--pw-dock-bar-clearance') : 108;
    const area = { left: parseFloat(getComputedStyle(prompt).getPropertyValue('--pw-prompt-left')) || 16, top: 16, right: window.innerWidth - 16, bottom: window.innerHeight - clearance - 4 };
    const dock = { left: px('--pw-dock-box-left'), top: px('--pw-dock-box-top'), right: px('--pw-dock-box-right'), bottom: px('--pw-dock-box-bottom') };
    const next = choosePromptPlacement(area, dock, { width: Math.min(340, window.innerWidth - 32), height: prompt.scrollHeight }, window.innerHeight);
    setIframePromptPlace(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
  };
  update();
  const observer = new MutationObserver(update);
  observer.observe(shell, { attributes: true, attributeFilter: ['style', 'data-dock-placement'] });
  window.addEventListener('resize', update);
  return () => { observer.disconnect(); window.removeEventListener('resize', update); };
}, [iframeCandidate?.token]);
useEffect(() => { if (!youtubeAllowed || providersUnknown) clearIframeCandidate(); }, [youtubeAllowed, providersUnknown]);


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

  if (error) {
    diagnosticsRef.current?.record('auth', 'sign-in-failed', { code: error.code || null, status: error.status || null });
    setLoginError(error.message);
  }
  else { setLoginEmail(''); setLoginPassword(''); }
};

const handleLogout = async () => {
  const { error } = await supabase.auth.signOut();
  // Without a connection the server cannot be told, and Supabase keeps the session: sign this device out anyway.
  if (error) await supabase.auth.signOut({ scope: 'local' });
};
// Load this account's private preferences and favourites from Supabase. These tables are owner-scoped
// by RLS, so every signed-in account loads its own; Together room access is gated separately.
useEffect(() => {
  if (!session?.user?.id) return;
  // Only room members can use Together Mode, so everyone else starts in Personal Mode.
  const defaultMode = isAllowedRoomUser(session.user.id) ? 'together' : 'personal';
  let cancelled = false;
  const loadAccountData = async () => {
    setPreferencesReady(false);
    setAccountHistory([]);
    setHomeSearched({});
    setHomeStatus('idle');
    // The mode is applied as soon as it is here: Together Mode waits for it.
    const loadPreferences = async () => {
      const prefsResult = await supabase.from('pw_user_preferences').select('playback_mode').eq('user_id', session.user.id).maybeSingle();
      if (cancelled) return;
      if (prefsResult.error) console.error('Could not load PurpleWave preferences:', prefsResult.error.message);
      setPlaybackMode(prefsResult.data?.playback_mode || defaultMode);
      setModeOwner(session.user.id);
    };
    const [, favoritesResult, historyResult] = await Promise.all([
      loadPreferences(),
      supabase.from('pw_favorites').select('video_id, title, artist, thumbnail').eq('user_id', session.user.id).order('created_at', { ascending: false }),
      // History only feeds recommendations: if it fails, preferences and favourites still load.
      Promise.resolve().then(() => supabase.from('pw_listening_history').select('video_id, title, artist, thumbnail, played_at').eq('user_id', session.user.id).order('played_at', { ascending: false }).limit(300)).catch(error => ({ error }))
    ]);
    if (cancelled) return;
    setAccountLoad(prev => ({ ...prev, failed: Boolean(favoritesResult.error || historyResult.error) }));
    if (favoritesResult.error) console.error('Could not load favourites:', favoritesResult.error.message);
    else setLiked((favoritesResult.data || []).map(row => ({ id: row.video_id, title: row.title, artist: row.artist || '', duration: 'YouTube', thumbnail: row.thumbnail || thumb(row.video_id) })));
    if (historyResult.error) console.error('Could not load listening history:', historyResult.error.message);
    else setAccountHistory((historyResult.data || []).map(row => ({ id: row.video_id, title: row.title, artist: row.artist || '', duration: 'YouTube', thumbnail: row.thumbnail || thumb(row.video_id), playedAt: row.played_at })));
    setPreferencesReady(true);
  };
  loadAccountData();
  return () => { cancelled = true; };
}, [session?.user?.id, accountLoad.attempt]);

// Load this account's playlists and the ones shared with its Together room, copying any older
// browser-only playlists in first. Reload when the tab regains focus, and when the Library or a
// playlist is opened, so a partner's changes show up.
useEffect(() => {
  const userId = session?.user?.id;
  setPlaylists([]);
  setPlaylistsLoad({ userId, status: 'loading' });
  if (!userId) return;
  let cancelled = false;
  let loaded = false;
  const refresh = async () => {
    const version = ++playlistsVersionRef.current;
    const edits = playlistsEditsRef.current;
    const { data, error } = await loadPlaylists(supabase);
    if (cancelled || version !== playlistsVersionRef.current) return; // a later load will answer
    if (edits !== playlistsEditsRef.current) { refresh(); return; } // an edit landed meanwhile: load it too
    if (error) {
      console.error('Could not load playlists:', error.message);
      if (!loaded) { setPlaylistsLoad({ userId, status: 'error' }); setToast('Could not load your playlists'); }
      return;
    }
    loaded = true;
    setPlaylists(data);
    setPlaylistsLoad({ userId, status: 'ready' });
  };
  reloadPlaylistsRef.current = refresh;
  migrateLocalPlaylists(supabase, userId).catch(() => false).then(refresh);
  // Coming back to the tab fires both events: load once for the two.
  let lastReturn = 0;
  const onFocus = () => {
    if (document.visibilityState === 'hidden' || Date.now() - lastReturn < 500) return;
    lastReturn = Date.now();
    refresh();
  };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onFocus);
  return () => { cancelled = true; reloadPlaylistsRef.current = null; window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
}, [session?.user?.id]);
useEffect(() => {
  if (activeView === 'Your Library' || activeView.startsWith('playlist:')) reloadPlaylistsRef.current?.();
}, [activeView]);
// An open playlist that is gone once the list has loaded (deleted, or no longer shared with this
// account) sends the page back to the Library.
const playlistsReady = playlistsLoad.status === 'ready' && playlistsLoad.userId === session?.user?.id;
useEffect(() => {
  if (!playlistsReady || !activeView.startsWith('playlist:') || playlists.some(p => `playlist:${p.id}` === activeView)) return;
  setActiveViewState('Your Library');
  setToast('That playlist is no longer available');
}, [playlistsReady, playlists, activeView]);

// Whatever could not be loaded without a connection loads when it is back, without a tap.
useEffect(() => {
  if (!session?.user?.id) return undefined;
  const onOnline = () => {
    if (providersUnknown) refreshProviders();
    if (accountLoad.failed) setAccountLoad(prev => ({ ...prev, attempt: prev.attempt + 1 }));
    if (playlistsLoad.status === 'error') reloadPlaylistsRef.current?.();
    if (homeStatus === 'error') setHomeAttempt(n => n + 1);
  };
  window.addEventListener('online', onOnline);
  return () => window.removeEventListener('online', onOnline);
}, [session?.user?.id, providersUnknown, accountLoad.failed, playlistsLoad.status, homeStatus]);

async function savePreferences(next = {}) {
  if (!session?.user?.id) return;
  const owner = session.user.id;
  const values = {
    user_id: session.user.id,
    playback_mode: next.playback_mode ?? playbackMode,
    updated_at: new Date().toISOString()
  };
  const { error } = await supabase.from('pw_user_preferences').upsert(values, { onConflict: 'user_id' });
  if (error) { console.error('Could not save preferences:', error.message); setToast('Could not save your settings'); return false; }
  return accountRef.current === owner; // saved, but not for the account now on screen: change nothing here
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
    if (accountRef.current !== session.user.id) return;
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
    // The room is authoritative, not this account's Personal position: the room effect loads and applies
    // it. (A second lookup here could answer late and put an older song back.)
    roomOutOfSyncRef.current = true;
  }
  setToast(mode === 'together' ? 'Together Mode enabled' : 'Personal Mode enabled');
}

// Your name: saved to this account's own auth metadata (display_name). Only the account itself can change it.
const [nameDraft, setNameDraft] = useState(null); // null: not being edited, shows the saved name
async function saveDisplayName(e) {
  e.preventDefault();
  const typed = String(nameDraft ?? '').trim();
  const name = typed ? cleanDisplayName(typed) : '';
  if (name === null) { setToast(typed.includes('@') ? 'Use a name, not an email address' : `Use up to ${MAX_NAME_LENGTH} characters`); return; }
  const { error } = await supabase.auth.updateUser({ data: { display_name: name || null } });
  if (error) { console.error('Could not save your name:', error.message); setToast('Could not save your name'); return; }
  setNameDraft(null);
  setToast(name ? 'Name saved' : 'Name removed');
}

// Music taste (styles and how much new music): the account's own choice, saved like the name. A tap shows
// at once; saves go one after another, each with the latest choice, and never to another account.
const [tasteDraft, setTasteDraft] = useState(null); // null: nothing unsaved, shows the saved choice
const tasteRef = useRef(null);
const tasteSaves = useRef(Promise.resolve());
const savedTaste = useMemo(() => tasteFor(session?.user), [session?.user]);
const taste = tasteDraft || savedTaste;
function changeTaste(change) {
  if (!session?.user?.id) return;
  const owner = session.user.id;
  const base = tasteRef.current || savedTaste;
  const next = { ...base, ...change(base) };
  tasteRef.current = next;
  setTasteDraft(next);
  tasteSaves.current = tasteSaves.current.then(async () => {
    if (accountRef.current !== owner || tasteRef.current !== next) return; // signed out, or a newer choice follows
    const { error } = await supabase.auth.updateUser({ data: { music_taste: next } }).catch(e => ({ error: e }));
    if (accountRef.current !== owner || tasteRef.current !== next) return;
    tasteRef.current = null;
    setTasteDraft(null);
    if (error) { console.error('Could not save music taste:', error.message); setToast('Could not save your music taste'); }
  });
}
const toggleStyle = name => changeTaste(({ styles }) => ({ styles: styles.includes(name) ? styles.filter(s => s !== name) : [...styles, name] }));

// Sharing listening activity: this account's own choice, saved like the name, and off until it is switched on
// here. The older pw_user_preferences.share_activity is not consent: it is true by default, and was saved as
// true along with every change of mode, so it is not read any more.
const [shareChoice, setShareChoice] = useState(null); // { owner, value, unsaved }: chosen here, newer than the session
const [shareSaving, setShareSaving] = useState(false);
const SHARING_OFF = 'pw-sharing-off:'; // + account ID: switched off here, but not saved to the account yet
async function changeActivityPrivacy(share) {
  const owner = session?.user?.id;
  if (!owner || shareSaving) return;
  // Switching off counts at once, and stays so on this device, also after a restart, even if it cannot be saved.
  if (!share) { setShareChoice({ owner, value: false, unsaved: true }); try { localStorage.setItem(SHARING_OFF + owner, '1'); } catch {} }
  setShareSaving(true);
  const { error } = await supabase.auth.updateUser({ data: { share_activity: share } }).catch(e => ({ error: e }));
  setShareSaving(false);
  if (!error) { try { localStorage.removeItem(SHARING_OFF + owner); } catch {} }
  if (accountRef.current !== owner) return;
  if (error) {
    console.error('Could not save the sharing choice:', error.message);
    setToast(share ? 'Could not save your settings' : 'Sharing is off on this device. It could not be saved yet; PurpleWave will try again.');
    return;
  }
  setShareChoice({ owner, value: share });
  setToast(share ? 'Listening activity is shared' : 'Listening activity is private');
}
const retrySharingOffRef = useRef(null);
retrySharingOffRef.current = () => { if (shareChoice?.unsaved && shareChoice.owner === session?.user?.id && document.visibilityState !== 'hidden') changeActivityPrivacy(false); };
useEffect(() => {
  const retry = () => retrySharingOffRef.current();
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', retry);
  return () => { window.removeEventListener('online', retry); document.removeEventListener('visibilitychange', retry); };
}, []);
useLayoutEffect(() => {
  const owner = session?.user?.id;
  try { if (owner && localStorage.getItem(SHARING_OFF + owner)) setShareChoice({ owner, value: false, unsaved: true }); } catch {}
}, [session?.user?.id]);
useEffect(() => { retrySharingOffRef.current(); }, [shareChoice?.unsaved, shareChoice?.owner]);

  // Account isolation. Whenever the signed-in account changes (sign-in, sign-out, a different account),
  // every piece of personal state is replaced before the browser paints: with the new account's own
  // recovery snapshot, or with neutral defaults. Supabase-backed lists start empty until that account's
  // rows load, so nothing from the previous account shows, even for one frame.
  const userId = session?.user?.id || null;
  const [accountId, setAccountId] = useState(null); // whose personal state is in memory
  const accountRef = useRef(null);
  // The song this device chose (a tap, Next, a confirmed video). Only such songs go into this account's
  // listening history: songs pushed by the Together room or restored after a reload are not counted.
  const localPickRef = useRef(null);
  const lastRecordedRef = useRef(null);
  // Saves the in-memory personal state under the account that owns it (never while signed out).
  function saveRecoverySnapshot() {
    const state = recoveryStateRef.current;
    if (!state.accountId) return;
    try {
      const livePosition = Number(youtubePlayerRef.current?.getCurrentTime?.());
      const fallbackPosition = state.currentTime || state.playbackPosition || 0;
      const position = Number.isFinite(livePosition) && livePosition >= 0 ? livePosition : fallbackPosition;
      localStorage.setItem(snapshotKey(state.accountId), JSON.stringify({
        current: state.current, playing: state.playing, activeView: state.activeView,
        queue: state.queue, played: state.played, playContext: state.playContext.slice(0, 30), search: state.search, mode: state.mode, queueVersion: QUEUE_VERSION, position, savedAt: Date.now()
      }));
    } catch (error) { console.warn('Could not save PurpleWave recovery state:', error); }
  }
  useLayoutEffect(() => {
    // Keep the previous account's latest state for its own next sign-in, before it is cleared here.
    if (recoveryStateRef.current.accountId && recoveryStateRef.current.accountId !== userId) saveRecoverySnapshot();
    try { LEGACY_DEVICE_KEYS.forEach(key => localStorage.removeItem(key)); } catch {}
    const snapshot = readAppSnapshot(userId);
    const position = Math.max(0, Number(snapshot.position) || 0);
    const restored = snapshot.current || demoTracks[0];
    accountRef.current = userId;
    setAccountId(userId);
    const savedMode = ['together', 'personal'].includes(snapshot.mode) ? snapshot.mode : null;
    if (savedMode) setPlaybackMode(savedMode);
    setModeOwner(savedMode ? userId : null);
    setCurrent(restored);
    setPlaying(Boolean(snapshot.playing));
    setActiveViewState(snapshot.activeView || 'Home');
    viewScrollRef.current = {};
    if (userId) window.history.replaceState({ ...window.history.state, pwView: snapshot.activeView || 'Home', pwAccount: userId }, '');
    setQueue(readSaved(snapshot, 'queue', []));
    setPlayed(readSaved(snapshot, 'played', { list: [], pos: -1 }));
    setPlayContext(readSaved(snapshot, 'playContext', []));
    setPlaybackPosition(position);
    setCurrentTime(position);
    setShuffle(false); setRepeat(false);
    setLiked([]);
    setAccountHistory([]);
    setPreferencesReady(false);
    setHeard(false);
    setPlaylists([]);
    setHomeSearched({});
    setSeedRecs({ forArtist: '', tracks: [] });
    // This account's last search comes back after a reload without asking YouTube again.
    const search = Date.now() - snapshot.savedAt < 12 * 3600 * 1000 && Array.isArray(snapshot.search?.results) ? snapshot.search : null;
    setQuery(search?.term || ''); setResults(search?.results || []); setHasSearched(Boolean(search)); setSearchedTerm(search?.term || ''); setError('');
    searchRequestRef.current += 1; setSearching(false); setShowUploads(false);
    setMix(null); setSongMenu(null); setWaitingPlay(null);
    setQueueOpen(false); setPlaylistTrack(null); setSettingsOpen(false);
    activeVideoIdRef.current = restored.id;
    playbackIntentRef.current = Boolean(snapshot.playing);
    // The restored song was already counted when it was first played.
    lastRecordedRef.current = snapshot.current?.id || null;
    localPickRef.current = null;
    // Room bookkeeping belongs to the previous account's room.
    lastRoomCommandSeqRef.current = -1;
    roomControllerIdRef.current = null;
    roomPlaybackCommandRef.current = null;
    roomPlaybackRef.current = null;
    roomOutOfSyncRef.current = false;
    deferredRoomRowRef.current = null;
    endedWaitRef.current = null;
    ownRoomCommandsRef.current.clear();
    roomCommandQueue.invalidate();
  }, [userId]);

  // Keep the latest state in a ref so the recovery timer itself stays alive. accountId is the owner of
  // this state, set in the same render as the state, so it is never saved under another account.
  useEffect(() => {
    recoveryStateRef.current = { accountId, mode: modeOwner === accountId ? playbackMode : undefined, current, playing, activeView, queue, played, playContext, currentTime, playbackPosition,
      search: results.length && !searching ? { term: searchedTerm, results: results.slice(0, 20) } : null };
  });

  // Keep a small recovery snapshot so Android tab discard/reload does not
  // send the user back to the default screen or forget the selected track.
  useEffect(() => {
    const saveSnapshot = saveRecoverySnapshot;
    const onVisibilityChange = () => { if (document.visibilityState === 'hidden') saveSnapshot(); };
    window.addEventListener('pagehide', saveSnapshot);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = window.setInterval(saveSnapshot, 2000);
    return () => { saveSnapshot(); window.removeEventListener('pagehide', saveSnapshot); document.removeEventListener('visibilitychange', onVisibilityChange); window.clearInterval(timer); };
  }, []);

  // Home greeting. The quote and the partner's nickname are picked once per sign-in (and so once per page
  // load) and stay the same through re-renders; they are display text only.
  const [greetingPicks, setGreetingPicks] = useState(null);
  useLayoutEffect(() => { setGreetingPicks(userId ? { quote: pickFreshQuote(), nickname: pickNickname() } : null); setNameDraft(null); setTasteDraft(null); tasteRef.current = null; }, [userId]);

  // Room presence. A room member joins the room's private Realtime channel, which RLS on realtime.messages
  // opens to that room's members only. The partner counts as connected only while Presence reports the
  // other member there: not from the Together setting, the room row or an earlier session. Leaving, errors
  // and account changes clear it. The same channel carries shared listening activity (below), so it is also
  // joined in Personal Mode, where this account stays invisible unless it shares.
  const [partnerPresence, setPartnerPresence] = useState(undefined); // null: known not to be there
  const [partnerActivity, setPartnerActivity] = useState(null);
  const [presenceJoin, setPresenceJoin] = useState(null); // a new object each time the channel is joined
  const [presenceAttempt, setPresenceAttempt] = useState(0);
  const presenceChannelRef = useRef(null);
  const myDisplayName = displayNameFor(session?.user);
  useEffect(() => {
    const clear = () => { presenceChannelRef.current = null; setPresenceJoin(null); setPartnerPresence(undefined); setPartnerActivity(null); };
    clear();
    if (!userId || !ROOM_ID || !modeKnown) return undefined;
    const memberIds = getRoomMemberIds(ROOM_ID).filter(id => id !== userId);
    let active = true;
    let reopenTimer = null;
    const channel = supabase.channel(`pw-presence:${ROOM_ID}`, { config: { private: true, presence: { key: userId } } });
    const sync = () => {
      if (!active) return;
      const state = channel.presenceState?.();
      setPartnerPresence(partnerFromPresence(state, { selfId: userId, memberIds }));
      setPartnerActivity(activityFromPresence(state, { selfId: userId, memberIds }));
    };
    channel.on('presence', { event: 'sync' }, sync).on('presence', { event: 'join' }, sync).on('presence', { event: 'leave' }, sync)
      .subscribe(status => {
        if (!active) return;
        diagnosticsRef.current?.record('together', 'presence-status', { status });
        clearTimeout(reopenTimer);
        if (status === 'SUBSCRIBED') { presenceChannelRef.current = channel; setPresenceJoin({ consent: false, tracked: false }); return; }
        clear();
        // A channel the server closed is not rejoined by the Realtime client.
        if (status === 'CLOSED') reopenTimer = setTimeout(() => setPresenceAttempt(n => n + 1), ROOM_REOPEN_MS);
      });
    return () => { active = false; clearTimeout(reopenTimer); clear(); supabase.removeChannel(channel); };
  }, [userId, ROOM_ID, modeKnown, presenceAttempt]);

  // Said once when the partner arrives, not when they were already there or after a short gap.
  const partnerAwaySinceRef = useRef(null);
  const partnerHere = playbackMode === 'together' && partnerPresence !== undefined ? Boolean(partnerPresence) : undefined;
  useEffect(() => {
    if (partnerHere === false) { partnerAwaySinceRef.current = Date.now(); return; }
    if (partnerHere && partnerAwaySinceRef.current && Date.now() - partnerAwaySinceRef.current >= PARTNER_AWAY_MS) setToast(`${partnerTitleRef.current} joined the room`);
    partnerAwaySinceRef.current = null;
  }, [partnerHere]);

  // What the partner sees of this account on that channel: the name in Together Mode and, only if this account
  // shares its listening activity, the song that is really playing. Nothing is stored. Each new song is sent
  // only after the server says that sharing is still on, as it may have been switched off on another device.
  const shareActivity = shareChoice && shareChoice.owner === userId ? shareChoice.value : session?.user?.user_metadata?.share_activity === true;
  const audible = accountId === userId && playerReady && youtubeAllowed && playing && heard && !needsUserPlay;
  const sharedSong = shareActivity && audible ? JSON.stringify(cleanSong(current)) : 'null';
  useEffect(() => {
    const channel = presenceChannelRef.current;
    if (!presenceJoin || !channel) return undefined;
    const together = playbackMode === 'together';
    const song = JSON.parse(sharedSong);
    const send = meta => {
      if (meta) channel.track?.(meta);
      else if (presenceJoin.tracked) channel.untrack?.();
      presenceJoin.tracked = Boolean(meta);
    };
    const withoutActivity = together ? { name: myDisplayName } : null;
    const withActivity = { name: myDisplayName, ...(!together && { personal: true }), sharing: true, ...(song && { song }) };
    if (!shareActivity) { presenceJoin.consent = false; send(withoutActivity); return undefined; }
    if (!song && presenceJoin.consent) { send(withActivity); return undefined; }
    if (together && !presenceJoin.tracked) send(withoutActivity);
    let cancelled = false;
    const timeout = new Promise(resolve => setTimeout(resolve, 5000, { error: true }));
    Promise.race([supabase.auth.getUser(), timeout]).catch(() => ({ error: true })).then(({ data, error }) => {
      if (cancelled) return;
      const asked = !error && data?.user?.id === userId;
      presenceJoin.consent = asked && data.user.user_metadata?.share_activity === true;
      send(presenceJoin.consent ? withActivity : withoutActivity);
      if (asked && !presenceJoin.consent) setShareChoice({ owner: userId, value: false });
    });
    return () => { cancelled = true; };
  }, [presenceJoin, playbackMode, myDisplayName, shareActivity, sharedSong]);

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
      if (e.target.matches('input') || e.ctrlKey || e.altKey || e.metaKey) return; // Alt+Left is the browser's Back
      if (e.code === 'Space') { if (e.target.closest?.('button, a, select')) return; e.preventDefault(); togglePlay(); }
      if (e.code === 'ArrowRight') nextTrack();
      if (e.code === 'ArrowLeft') previousTrack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A short screen is left scrolled down to the Sign in button; open the app at the top.
  useEffect(() => { if (session?.user?.id) window.scrollTo?.(0, 0); }, [session?.user?.id]);

  // Record a song once it is actually playing, not the song merely showing when the app opens, and only
  // when this device chose it.
  useEffect(() => {
    if (!session?.user?.id || accountId !== session.user.id || !current?.id || !preferencesReady || !playing) return;
    if (lastRecordedRef.current === current.id || localPickRef.current !== current.id) return;
    lastRecordedRef.current = current.id;
    const track = current;
    const owner = session.user.id;
    supabase.from('pw_listening_history').insert({ user_id: owner, video_id: track.id, title: track.title, artist: track.artist || '', thumbnail: track.thumbnail || thumb(track.id) })
      .then(({ error }) => {
        if (error) { console.error('Could not save listening history:', error.message); return; }
        // Recommendations follow new listening straight away, without reloading the history.
        if (accountRef.current === owner) setAccountHistory(prev => [{ ...track, playedAt: new Date().toISOString() }, ...prev].slice(0, 300));
      });
  }, [current?.id, session?.user?.id, accountId, preferencesReady, playing]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 2200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Recently Played, in the Library and on Home alike: this account's own listening history.
  const recent = useMemo(() => uniqueTracks(accountHistory.filter(row => !isPlaceholder(row))).slice(0, 20), [accountHistory]);
  const visibleTracks = useMemo(() => {
    if (activeView === 'Liked Songs') return liked;
    if (activeView === 'Recently Played') return recent;
    if (activeView === 'Your Library') return [...new Map([...liked, ...recent].map(t => [t.id, t])).values()];
    return demoTracks;
  }, [activeView, liked, recent]);

  // Personalisation uses only this account's own rows (owner-only RLS); nothing until they have loaded.
  const profile = useMemo(() => buildTasteProfile({ history: preferencesReady ? accountHistory : [], favorites: preferencesReady ? liked : [], ignoreHistoryIds: STARTER_IDS, taste }), [accountHistory, liked, preferencesReady, taste]);
  const lastPlayed = accountHistory.find(row => !isPlaceholder(row) && !STARTER_IDS.includes(row.id)) || null;
  const day = new Date().toDateString();
  const homeQueries = planHomeQueries(profile, lastPlayed || liked[0], day);
  const home = useMemo(() => buildHomeSections({ profile, history: accountHistory, favorites: liked, searched: homeSearched, lastPlayed, day }), [profile, accountHistory, liked, homeSearched, lastPlayed, day]);
  // Songs Next may choose from: related searches, the list the song came from, home recommendations and
  // this account's own favourites and history. Starter picks only enter through playContext.
  const recommendationPool = useMemo(() => uniqueTracks([
    ...(seedRecs.forArtist === artistKey(current) ? seedRecs.tracks : []), ...playContext,
    ...(homeSearched.because || []), ...(homeSearched.made || []), ...(homeSearched.discover || []), ...liked,
    ...accountHistory.filter(row => !isPlaceholder(row) && !STARTER_IDS.includes(row.id)),
  ]), [seedRecs, current?.artist, playContext, homeSearched, liked, accountHistory]);
  knownTracksRef.current = [...recommendationPool, ...results];
  const recentIds = [...played.list.slice(-20).map(t => t.id), ...profile.recentIds];
  const upNextPreview = useMemo(() => pickNext({ seed: current, pool: recommendationPool, profile, recentIds, unavailableIds: [...unavailableIdsRef.current] }),
    [current?.id, recommendationPool, profile, played]);

  // YouTube searches for recommendations go through a persistent cache: each search costs quota.
  const olderPicksRef = useRef(new Set()); // searches last answered from an expired copy
  async function recommendationSearch(query) {
    if (!query || !youtubeAllowed) return [];
    const cached = searchCache.get(query);
    if (cached) { olderPicksRef.current.delete(query); return cached; }
    olderPicksRef.current.delete(query);
    try {
      const tracks = await youtubeProvider.searchTracks(query);
      searchCache.set(query, tracks);
      return tracks;
    } catch (err) {
      // YouTube is down or out of quota: an older answer to the same search beats none.
      const older = searchCache.get(query, { stale: true });
      if (older?.length) { olderPicksRef.current.add(query); return older; }
      throw err;
    }
  }

  // Home recommendations: at most three cached searches, refreshed when the account's taste changes.
  const homeQueryKey = preferencesReady && session?.user?.id ? `${session.user.id}|${homeQueries.map(q => `${q.section}:${q.query}`).join('|')}` : '';
  useEffect(() => {
    if (!homeQueryKey) return;
    const queries = homeQueries;
    if (!queries.length) { setHomeSearched({}); setHomeStatus('ready'); return; }
    if (!youtubeAllowed) { setHomeStatus('unavailable'); return; }
    let cancelled = false;
    setHomeStatus('loading');
    Promise.allSettled(queries.map(q => recommendationSearch(q.query))).then(settled => {
      if (cancelled) return;
      const next = { sources: queries.filter((_, i) => settled[i].status === 'fulfilled') };
      settled.forEach((r, i) => { if (r.status === 'fulfilled') next[queries[i].section] = [...(next[queries[i].section] || []), ...r.value]; });
      setHomeSearched(next);
      setHomeStatus(settled.every(r => r.status === 'rejected') ? 'error' : queries.some(q => olderPicksRef.current.has(q.query)) ? 'older' : 'ready');
    });
    return () => { cancelled = true; };
  }, [homeQueryKey, youtubeAllowed, homeAttempt]);

  // Open a mix: its one search is made only now, and cached. What was found is kept as it is while the mix is
  // open, so its order does not change under the listener.
  const mixes = useMemo(() => planMixes(home, profile), [home, profile]);
  const openMixId = activeView.startsWith('mix:') ? activeView : null;
  const loadedMixId = mix?.status === 'ready' ? mix.id : null;
  const [mixAttempt, setMixAttempt] = useState(0);
  useEffect(() => {
    if (!openMixId || !preferencesReady || loadedMixId === openMixId) return;
    const plan = mixes.find(m => m.id === openMixId);
    if (!plan) { setActiveViewState('Home'); return; }
    let cancelled = false;
    setMix({ ...plan, status: 'loading', tracks: [] });
    const show = (searched, status) => {
      if (!cancelled) setMix({ ...plan, status, tracks: buildMix({ mix: plan, profile, favorites: liked, history: accountHistory, searched, day }) });
    };
    recommendationSearch(plan.query).then(tracks => show(tracks, youtubeAllowed ? 'ready' : 'error'), () => show([], 'error'));
    return () => { cancelled = true; };
  }, [openMixId, preferencesReady, mixAttempt, youtubeAllowed]);

  // Fetch same-artist songs for what is playing, only when nothing related is already at hand, and only
  // on the device that would choose the next song (Personal Mode, or the Together room's controller).
  useEffect(() => {
    const key = artistKey(current);
    const choosesNext = playbackMode === 'personal' || roomControllerIdRef.current === session?.user?.id;
    if (!key || !choosesNext || !played.list.some(t => t.id === current.id) || seedRecs.forArtist === key) return;
    if (hasRelatedCandidates({ seed: current, pool: recommendationPool, profile, recentIds })) return;
    let cancelled = false;
    recommendationSearch(artistQuery(current))
      .then(tracks => { if (!cancelled) setSeedRecs({ forArtist: key, tracks }); })
      .catch(err => diagnosticsRef.current?.record('recommendations', 'seed-search-failed', { code: err?.code || 'unexpected' }));
    return () => { cancelled = true; };
  }, [current?.id, playbackMode, youtubeAllowed]);

  // A song tapped before the provider switches were known; the last tap counts.
  const [waitingPlay, setWaitingPlay] = useState(null);
  useEffect(() => {
    if (!waitingPlay?.answered) return;
    setWaitingPlay(null);
    playTrack(waitingPlay.track, waitingPlay.startSeconds, waitingPlay.options);
  }, [waitingPlay]);

  // startSeconds is 0 for every song tap; only a confirmed YouTube video passes where it is playing.
  // options: context (the list it was picked from), historyPos (Previous/Next through played songs),
  // auto (chosen by the recommender, so an unavailable video is skipped), next (the room queue's next song).
  function playTrack(track, startSeconds = 0, options = {}) {
    diagnosticsRef.current?.record('playback', 'track-request', { videoId: track?.id || null, source: 'local' });
    if (!youtubeAllowed && providersUnknown && !options.asked) {
      // The provider switches are not here yet (first sign-in on this device) or failed: ask, then decide.
      const waiting = { track, startSeconds, options: { ...options, asked: true } };
      setWaitingPlay(waiting);
      refreshProviders().then(() => setWaitingPlay(prev => prev === waiting ? { ...waiting, answered: true } : prev));
      return;
    }
    if (!youtubeAllowed) {
      diagnosticsRef.current?.record('playback', 'provider-blocked', { videoId: track?.id || null, providers: providerManager.activeProviderIds() });
      setToast(playbackBlockedText);
      return;
    }
    activeVideoIdRef.current = track.id;
    localPickRef.current = track.id;
    playbackIntentRef.current = true;
    setPlaybackPosition(startSeconds);
    setCurrent(track);
    setCurrentTime(startSeconds);
    setPlayerError('');
    setPlaying(true);
    // Start from the actual tap handler; this is important on iOS and Android.
    const player = youtubePlayerRef.current;
    if (playerReady && player && typeof player.loadVideoById === 'function') {
      diagnosticsRef.current?.record('youtube', 'autoplay-attempt', { videoId: track.id, source: 'track-selection' });
      lastLoadedVideoRef.current = track.id;
      requestPlayerVideo(player, 'load', track.id, startSeconds);
    }
    // Not ready yet: the song starts with the player, so there is nothing to tap.
    setNeedsUserPlay(false);
    // The server takes a song that starts out of the room's queue; it leaves this screen at once.
    const waiting = sharedQueue && waitingInRoom().find(i => i.track.id === track.id);
    if (waiting) markLeaving(waiting.entryId, true);
    playSerialRef.current += 1;
    publishRoomState(track, true, 'track', startSeconds, waiting ? { entryId: waiting.entryId, required: Boolean(options.next) } : null);
    autoPickedRef.current = options.auto ? { videoId: track.id, skips: autoPickedRef.current.skips } : { videoId: null, skips: 0 };
    // A played song leaves the manual queue. Previous/Next through this session's songs move the
    // position; any other song is added after it (dropping anything that was ahead).
    if (!sharedQueue) setQueue(prev => prev.filter(t => t.id !== track.id));
    setPlayed(prev => {
      if (Number.isInteger(options.historyPos)) return { ...prev, pos: options.historyPos };
      if (prev.list[prev.pos]?.id === track.id) return prev;
      const list = [...prev.list.slice(0, prev.pos + 1), track].slice(-50);
      return { list, pos: list.length - 1 };
    });
    if (options.context) setPlayContext(uniqueTracks(options.context).slice(0, 50));
  }
  // The user chose the offered video: play it through the same path as tapping a song (provider gate,
  // queue, Personal saving or room command). Refused if the offer is stale: replaced, for an older song,
  // or no longer what the player shows.
  function confirmIframeCandidate(token) {
    const offer = iframeCandidateRef.current;
    const player = youtubePlayerRef.current;
    const showing = readSampleVideoId({ dataVideoId: player?.getVideoData?.()?.video_id, videoUrl: player?.getVideoUrl?.() }).videoId;
    const fresh = offer && offer.token === token && offer.forActiveVideoId === activeVideoIdRef.current && showing === offer.videoId;
    diagnosticsRef.current?.record('playback', 'iframe-video-confirm', { videoId: offer?.videoId || null, fresh: Boolean(fresh) });
    clearIframeCandidate();
    // Carry on from where the video is now, read in this same tap.
    const time = Number(player?.getCurrentTime?.());
    if (fresh) playTrack(offer.track, Number.isFinite(time) && time > 0 ? time : 0, { context: recommendationPool });
  }
  function dismissIframeCandidate(token) {
    const offer = iframeCandidateRef.current;
    if (offer && offer.token === token) dismissedIframeVideoRef.current = offer.videoId;
    clearIframeCandidate();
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
    // Nothing plays here while YouTube is off, so neither play nor pause is sent to the room.
    if (!youtubeAllowed) { setToast(playbackBlockedText); return; }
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
          requestPlayerVideo(player, 'load', current.id, Math.max(0, currentTime || playbackPosition || 0));
        } else {
          player.playVideo?.();
        }
      }
    } else player?.pauseVideo?.();
    setNeedsUserPlay(false);
    setPlaying(nextPlaying);
    publishRoomState(current, nextPlaying, 'play_pause');
  }
  function startRemotePlayback() {
    const player = youtubePlayerRef.current;
    // Before onReady the player ignores commands; marking the track as loaded then would leave the old video up.
    if (!playerReady || !player || !current?.id) return;
    if (!youtubeAllowed) { setToast(playbackBlockedText); return; }
    activeVideoIdRef.current = current.id;
    playbackIntentRef.current = true;
    diagnosticsRef.current?.record('youtube', 'autoplay-attempt', { videoId: current.id, source: 'together-remote', userGesture: true });
    // This function is called directly from the visible button click.
    if (lastLoadedVideoRef.current !== current.id) {
      lastLoadedVideoRef.current = current.id;
      requestPlayerVideo(player, 'load', current.id, Math.max(0, Number(playbackPosition) || 0));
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
    const player = youtubePlayerRef.current;
    if (!player || !current?.id || hasVideoStarted(player) || startedVideoRef.current === current.id) { player?.seekTo?.(seconds, true); return; }
    // Like a remote seek: a seekTo before the video has started plays it from 0:00 (and starts a cued one),
    // so load or cue the song again at the chosen position instead.
    lastLoadedVideoRef.current = current.id;
    if (playbackIntentRef.current) requestPlayerVideo(player, 'load', current.id, seconds);
    else requestPlayerVideo(player, 'cue', current.id, seconds);
  }
  function previewSeek(value) {
    seekDragRef.current.moved = true;
    setCurrentTime(Number(value) || 0);
  }
  // cancelled: the browser took the gesture over (a scroll that started on the slider).
  function finishSeekDrag(value, cancelled = false) {
    const drag = seekDragRef.current;
    if (!drag) return;
    seekDragRef.current = null;
    // A press that never moved the slider re-seeked to its whole second, repeating or skipping part of
    // a second; a cancelled one jumped to wherever the finger landed. Neither is a seek.
    if (!drag.moved || cancelled || drag.cancelled) {
      const time = Number(youtubePlayerRef.current?.getCurrentTime?.());
      if (Number.isFinite(time)) setCurrentTime(time);
      return;
    }
    seekToPosition(value);
    publishSeekPosition(value);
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
    await publishRoomCommand(current, seconds, playing, 'seek');
  }

  // Next: the manual queue first, then forward through songs already played this session (after
  // Previous), then the best recommendation for the current song. With nothing at hand it searches for
  // the current artist once; if that finds nothing it says so and leaves the player as it is.
  function nextTrack(queueLoaded) {
    diagnosticsRef.current?.record('playback', 'next-request', { videoId: current?.id || null, mode: playbackMode, playing });
    if (!youtubeAllowed) { setToast(playbackBlockedText); return; }
    if (sharedQueue) {
      // In the order it was added, also with shuffle on: both people see what comes next.
      const next = waitingInRoom()[0];
      if (next) { playTrack(next.track, 0, { next: true }); return; }
      if (!roomQueueRef.current && roomReady && queueLoaded !== true) {
        const serial = playSerialRef.current;
        loadRoomQueueRef.current?.().then(() => { if (serial === playSerialRef.current) nextTrackRef.current(true); });
        return;
      }
    } else if (queue.length) { playTrack(shuffle ? queue[Math.floor(Math.random() * queue.length)] : queue[0]); return; }
    if (played.pos >= 0 && played.pos < played.list.length - 1 && played.list[played.pos]?.id === current?.id) {
      playTrack(played.list[played.pos + 1], 0, { historyPos: played.pos + 1 });
      return;
    }
    const choose = pool => pickNext({ seed: current, pool, profile, recentIds, unavailableIds: [...unavailableIdsRef.current], shuffle });
    const pick = choose(recommendationPool);
    if (pick) { playTrack(pick, 0, { auto: true }); return; }
    const serial = playSerialRef.current;
    const seedKey = artistKey(current);
    recommendationSearch(artistQuery(current) || 'new music this week').then(tracks => {
      if (serial !== playSerialRef.current) return; // the user has moved on meanwhile
      if (waitingInRoom().length) { nextTrackRef.current(); return; } // a song was queued meanwhile
      setSeedRecs({ forArtist: seedKey, tracks });
      const found = choose(tracks);
      if (found) playTrack(found, 0, { auto: true });
      else setToast('No more recommendations right now. Search for something new.');
    }).catch(err => {
      diagnosticsRef.current?.record('recommendations', 'next-search-failed', { code: err?.code || 'unexpected' });
      if (serial === playSerialRef.current) setToast(err?.provider ? err.message : 'Could not find a next song. Search for something new.');
    });
  }
  nextTrackRef.current = nextTrack;
  const repeatCurrent = () => playTrack(current, 0, { historyPos: played.pos });

  // A recommended song YouTube cannot play is skipped (up to three in a row); a song the user chose
  // keeps showing the error so they know why.
  handlePlayerErrorRef.current = (code) => {
    const auto = autoPickedRef.current;
    if (navigator.onLine === false) return; // the connection failed, not the song
    if (!AUTO_SKIP_ERRORS.has(code) || !auto.videoId || auto.videoId !== activeVideoIdRef.current || auto.skips >= 3) return;
    if (playbackMode !== 'personal' && roomControllerIdRef.current !== session?.user?.id) return;
    unavailableIdsRef.current.add(auto.videoId);
    autoPickedRef.current = { ...auto, skips: auto.skips + 1 };
    setToast('Skipped a song YouTube cannot play here');
    nextTrack();
  };

  // The member who issued the latest room command advances the shared queue; the other one only takes over
  // (takeOver) if nothing has come ROOM_TAKEOVER_MS after the song ended, because that device has left.
  // Duplicate YouTube ENDED events for the same room command are ignored.
  handleTrackEndedRef.current = (player, takeOver = false) => {
    // One advance per song started, however many ENDED events YouTube sends for it.
    if (endedSerialRef.current === playSerialRef.current) return;
    if (playbackMode === 'personal') { endedSerialRef.current = playSerialRef.current; repeat ? repeatCurrent() : nextTrack(); return; }
    if (!session?.user?.id) return;
    if (!roomReady || (!takeOver && roomControllerIdRef.current !== session.user.id)) {
      endedWaitRef.current = { commandSeq: lastRoomCommandSeqRef.current, readySince: null };
      return;
    }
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
    endedSerialRef.current = playSerialRef.current;
    repeat ? repeatCurrent() : nextTrack();
  };
  function previousTrack() {
    diagnosticsRef.current?.record('playback', 'previous-request', { videoId: current?.id || null, mode: playbackMode, playing });
    // Back through this session's songs; at the first song (or none yet) it restarts the current one.
    const pos = played.list[played.pos]?.id === current?.id ? played.pos : played.list.length;
    if (pos > 0) playTrack(played.list[pos - 1], 0, { historyPos: pos - 1 });
    else if (current) playTrack(current, 0, { historyPos: played.pos });
  }
  async function toggleLike(track) {
    if (!session?.user?.id) return;
    const owner = session.user.id;
    const alreadyLiked = liked.some(t => t.id === track.id);
    const request = alreadyLiked
      ? supabase.from('pw_favorites').delete().eq('user_id', session.user.id).eq('video_id', track.id)
      : supabase.from('pw_favorites').upsert({ user_id: session.user.id, video_id: track.id, title: track.title, artist: track.artist || '', thumbnail: track.thumbnail || thumb(track.id) }, { onConflict: 'user_id,video_id' });
    const { error } = await request;
    if (accountRef.current !== owner) return; // another account signed in meanwhile
    if (error) { console.error('Could not update favourites:', error.message); setToast('Could not update favourites'); return; }
    setLiked(prev => [...(alreadyLiked ? [] : [track]), ...prev.filter(t => t.id !== track.id)]);
    setToast(alreadyLiked ? 'Removed from Liked Songs' : 'Added to Liked Songs');
  }
  function addToQueue(track) {
    if (sharedQueue) { addToRoomQueue(track); return; }
    setQueue(prev => [...prev.filter(t => t.id !== track.id), track]);
    setToast(queue.some(t => t.id === track.id) ? 'Moved to the end of the queue' : 'Added to queue');
  }
  async function addToPlaylist(playlistId, track) {
    setPlaylistTrack(null);
    const owner = accountRef.current;
    const { error } = await addPlaylistTrack(supabase, playlistId, track);
    if (accountRef.current !== owner) return; // another account signed in meanwhile
    if (error) { console.error('Could not add to playlist:', error.message); setToast('Could not add to playlist'); return; }
    const target = playlists.find(p => p.id === playlistId);
    playlistsEditsRef.current += 1;
    setPlaylists(prev => prev.map(p => p.id !== playlistId || p.ids.includes(track.id) ? p
      : { ...p, ids: [...p.ids, track.id], tracks: [...(p.tracks || []), track] }));
    setToast(!target ? 'Added to playlist' : target.ids.includes(track.id) ? `Already in ${target.name}` : `Added to ${target.name}`);
  }
  async function removeFromPlaylist(playlist, track) {
    const owner = accountRef.current;
    const { gone, error } = await removePlaylistTrack(supabase, playlist.id, track.id);
    if (accountRef.current !== owner) return; // another account signed in meanwhile
    if (error) { console.error('Could not remove from playlist:', error.message); setToast('Could not remove from playlist'); return; }
    if (gone) { playlistGone(playlist); return; }
    playlistsEditsRef.current += 1;
    setPlaylists(prev => prev.map(p => p.id !== playlist.id ? p
      : { ...p, ids: p.ids.filter(id => id !== track.id), tracks: (p.tracks || []).filter(t => t.id !== track.id) }));
    setToast('Removed from playlist');
  }
  // A change that touched no row: the playlist was deleted or stopped being shared with
  // this account since the list was loaded. The database allowed nothing, so say so and catch up.
  function playlistGone(playlist) {
    playlistsEditsRef.current += 1;
    setPlaylists(prev => prev.filter(p => p.id !== playlist.id));
    setActiveView('Your Library');
    setToast('That playlist is no longer available'); // opening the Library reloads the list
  }
  async function renamePlaylistTo(playlist) {
    const name = prompt('Rename playlist', playlist.name)?.trim();
    if (!name || name === playlist.name) return;
    const owner = accountRef.current;
    const { data, error } = await renamePlaylist(supabase, playlist.id, name);
    if (accountRef.current !== owner) return; // another account signed in meanwhile
    if (error) { console.error('Could not rename playlist:', error.message); setToast('Could not rename playlist'); return; }
    if (!data?.length) { playlistGone(playlist); return; }
    playlistsEditsRef.current += 1;
    setPlaylists(prev => prev.map(p => p.id === playlist.id ? { ...p, name } : p));
    setToast('Playlist renamed');
  }
  async function deletePlaylistNow(playlist) {
    const warning = playlist.roomId ? ' It is shared, so it will be deleted for your partner too.' : '';
    if (!confirm(`Delete "${playlist.name}"?${warning}`)) return;
    const owner = accountRef.current;
    const { data, error } = await deletePlaylist(supabase, playlist.id);
    if (accountRef.current !== owner) return; // another account signed in meanwhile
    if (error) { console.error('Could not delete playlist:', error.message); setToast('Could not delete playlist'); return; }
    if (!data?.length) { playlistGone(playlist); return; }
    playlistsEditsRef.current += 1;
    setPlaylists(prev => prev.filter(p => p.id !== playlist.id));
    setActiveView('Your Library');
    setToast('Playlist deleted');
  }
  async function togglePlaylistSharing(playlist) {
    const roomId = playlist.roomId ? null : ROOM_ID;
    const owner = accountRef.current;
    const { data, error } = await setPlaylistRoom(supabase, playlist.id, roomId);
    if (accountRef.current !== owner) return; // another account signed in meanwhile
    if (error) { console.error('Could not change playlist sharing:', error.message); setToast('Could not change sharing'); return; }
    if (!data?.length) { playlistGone(playlist); return; }
    playlistsEditsRef.current += 1;
    setPlaylists(prev => prev.map(p => p.id === playlist.id ? { ...p, roomId } : p));
    setToast(roomId ? 'Shared with your Together partner' : 'Playlist is private again');
  }
  async function searchYouTube(e, termOverride) {
    e?.preventDefault();
    if (termOverride) setQuery(termOverride);
    const term = (termOverride ?? query).trim();
    if (!term) return;
    setActiveView('Search', { fresh: true });
    setShowUploads(false);
    setError('');
    setHasSearched(true);
    setSearchedTerm(term);
    // Only YouTube can search today; JioSaavn and Gaana are not configured.
    if (!youtubeAllowed) {
      searchRequestRef.current += 1;
      setSearching(false);
      setResults([]);
      setError(searchBlockedText);
      return;
    }
    const requestId = ++searchRequestRef.current;
    setSearching(true);
    const requestStartedAt = performance.now();
    try {
      // A mood or artist Home already looked up costs no new search.
      const matches = searchCache.get(term) || await youtubeProvider.searchTracks(term);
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

  // Called as a plain function, not as <TrackRow/>: a component defined inside App is a new type on
  // every render, so React rebuilt every row each clock tick and taps landing mid-rebuild were lost.
  // Inside a playlist the last button removes the song from it instead of adding to a playlist.
  const TrackRow = ({ track, index, context, playlist }) => (
    <div className={`track-row ${current?.id === track.id ? 'selected' : ''}`} key={track.id}>
      <div className="track-index" aria-hidden="true" onClick={() => playTrack(track, 0, { context })}>{current?.id === track.id && playbackDisplay.showPause ? <span className="playing-bars">▮▮</span> : index + 1}</div>
      <button className="track-art" aria-label={`Play ${track.title}`} onClick={() => playTrack(track, 0, { context })}><img src={track.thumbnail || thumb(track.id)} alt="" /></button>
      <button className="track-name" onClick={() => playTrack(track, 0, { context })}>
        <strong>{track.title}</strong><span>{track.artist}</span>
      </button>
      <span className="track-duration">{track.duration}</span>
      <button className={`icon-button like-button ${liked.some(t => t.id === track.id) ? 'liked' : ''}`} aria-label="Like song" aria-pressed={liked.some(t => t.id === track.id)} onClick={() => toggleLike(track)}><Heart size={17} fill={liked.some(t => t.id === track.id) ? 'currentColor' : 'none'} /></button>
      <button className="icon-button" aria-label="Add to queue" title="Add to queue" onClick={() => addToQueue(track)}><ListPlus size={18} /></button>
      {playlist
        ? <button className="icon-button" aria-label={`Remove ${track.title} from playlist`} title="Remove from playlist" onClick={() => removeFromPlaylist(playlist, track)}><Minus size={18} /></button>
        : <button className="icon-button" aria-label="Add to playlist" title="Add to playlist" onClick={() => setPlaylistTrack(track)}><Plus size={18} /></button>}
    </div>
  );
  const goToSearch = () => { setActiveView('Search'); setMobileNav(false); document.querySelector('.search-box input')?.focus(); };
  const EmptyState = (Icon, title, text) => <div className="empty-state compact"><Icon size={26}/>{title && <strong>{title}</strong>}<span>{text}</span><button type="button" className="primary-button" onClick={goToSearch}><Search size={15}/> Search for music</button></div>;
  const startList = home.madeForYou.length ? home.madeForYou : demoTracks;
  // Home. Artwork-led rails of real recommendations; every play goes through playTrack with its list as context.
  const art = t => t.thumbnail || thumb(t.id);
  const Rail = (items, context, size = '') => <div className={`home-rail ${size}`}>{items.map(t => <div className="rail-item" key={t.id}><button type="button" className="rail-card" onClick={() => playTrack(t, 0, { context })} aria-label={`Play ${t.title} by ${t.artist}`}><span className="rail-art cover"><img src={art(t)} alt="" loading="lazy"/><span className="rail-play" aria-hidden="true"><Play size={18} fill="currentColor"/></span></span><strong>{t.title}</strong><span>{t.artist}</span></button><button type="button" className="icon-button rail-more" aria-label={`More options for ${t.title}`} aria-haspopup="dialog" onClick={() => setSongMenu(t)}><MoreHorizontal size={18}/></button></div>)}</div>;
  const Heading = (eyebrow, title, action = null, note = '') => <div className="section-heading"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2>{note && <p className="section-note">{note}</p>}</div>{action}</div>;
  const homeNotice = { error: 'Could not reach YouTube for new recommendations. You can still play the songs below.', older: 'YouTube cannot be reached for new recommendations, so some picks are from earlier.', unavailable: 'New recommendations need YouTube, which is switched off right now.' }[homeStatus];
  const greeting = timeGreeting();
  const partnerLabel = playbackMode === 'together' && partnerPresence && (ROOM_ID === NICKNAME_ROOM_ID ? greetingPicks?.nickname : partnerPresence.name || 'your partner');
  const together = Boolean(partnerLabel);
  const homeHeading = together ? `${greeting}, ${myDisplayName || 'you'} & ${partnerLabel}` : `${greeting}, ${myDisplayName || 'there'}`;
  const homeSubtitle = together ? !roomReady ? 'Reconnecting to your room...' : playing ? 'Listening together right now.' : 'You are both in the room.' : preferencesReady && !home.isNew ? 'Picked from your own listening.' : 'Your personal music space.';
  const featured = lastPlayed || liked[0] || null;
  const quickPicks = uniqueTracks([...home.recentlyPlayed, ...liked]).filter(t => t.id !== featured?.id).slice(0, 6);
  const shownOnTop = new Set([featured, ...quickPicks].filter(Boolean).map(t => t.id));
  const earlierPlays = recent.filter(t => !shownOnTop.has(t.id)).slice(0, 8);
  const artistArt = key => [...liked, ...home.recentlyPlayed, ...home.madeForYou].find(t => artistKey(t) === key);
  const RailSkeleton = (size = '') => <div className={`home-rail ${size}`} aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <span className="rail-card skeleton" key={i}><span className="rail-art"/><strong/><span/></span>)}</div>;
  const homeTop = !preferencesReady ? <div className="home-top"><div className="home-hero skeleton" role="status"><span className="sr-only">Loading your music...</span></div></div>
    : home.isNew || !featured ? <div className="home-top">
      <section className="home-hero starter">
        <div className="hero-copy"><span className="eyebrow">WELCOME TO PURPLEWAVE</span><h2>Find your <em>frequency.</em></h2><p>Play or like a few songs and Home fills with music picked from your own listening.</p><button className="primary-button" onClick={() => playTrack(startList[0], 0, { context: startList })}><Play size={17} fill="currentColor"/> Start listening</button></div>
        <div className="starter-collage" aria-hidden="true">{demoTracks.slice(0, 4).map(t => <span className="cover" key={t.id}><img src={art(t)} alt=""/></span>)}</div>
      </section>
    </div>
    : <div className="home-top">
      <section className="home-hero" aria-label="Jump back in">
        <img className="home-hero-backdrop" src={art(featured)} alt="" aria-hidden="true"/>
        <div className="hero-copy">
          <span className="home-hero-art cover"><img src={art(featured)} alt=""/></span>
          <div className="home-hero-text"><span className="eyebrow">{lastPlayed ? 'JUMP BACK IN' : 'FROM YOUR FAVOURITES'}</span><strong className="home-hero-title">{featured.title}</strong><span className="home-hero-artist">{featured.artist}</span>
            <div className="home-hero-actions"><button className="primary-button" onClick={() => playTrack(featured, 0, { context: uniqueTracks([featured, ...home.madeForYou]) })}><Play size={17} fill="currentColor"/> Play</button><button type="button" className="ghost-button" onClick={() => setActiveView('Your Library')}><Library size={16}/> Your library</button></div>
          </div>
        </div>
      </section>
      {quickPicks.length > 0 && <div className="quick-picks" role="list" aria-label="Quick picks">{quickPicks.map(t => <button type="button" role="listitem" className="quick-pick" key={t.id} onClick={() => playTrack(t, 0, { context: quickPicks })}><span className="cover"><img src={art(t)} alt=""/></span><span><strong>{t.title}</strong><small>{t.artist}</small></span><span className="quick-play" aria-hidden="true"><Play size={14} fill="currentColor"/></span></button>)}</div>}
    </div>;
  const TasteStyles = <div className="pw-chip-row taste-row" role="group" aria-label="Styles you like">{STYLES.map(([name]) => <button type="button" className="pw-chip" key={name} aria-pressed={taste.styles.includes(name)} onClick={() => toggleStyle(name)}>{name}</button>)}</div>;
  // Music from the room partner: only songs in playlists they shared with this room (RLS decides which
  // load). Their favourites and history are private, and never requested.
  const sharedBy = ROOM_ID === NICKNAME_ROOM_ID ? greetingPicks?.nickname : partnerPresence?.name || partnerActivity?.name || 'your partner';
  const partnerTitle = sharedBy && sharedBy[0].toUpperCase() + sharedBy.slice(1);
  partnerTitleRef.current = partnerTitle || 'Your partner';
  const partnerSong = partnerActivity?.song;
  // Whether the partner is there is known only while this device is connected itself.
  const roomLine = playbackMode === 'personal' ? 'Personal playback' : roomStatus === ROOM_STATUS_TEXT.connected && partnerHere !== undefined ? `${roomStatus} · ${partnerTitle} is ${partnerHere ? 'here' : 'away'}` : roomStatus;
  const roomSongs = sharedQueue && roomQueue ? waitingInRoom() : [];
  const nextUp = roomSongs.length > 0 && <small className="next-up">Next: {roomSongs[0].track.title}</small>;
  // Both in the room: its song, which both hear anyway. That the partner is listening is said only if they share it.
  const roomSong = partnerHere && roomReady && current;
  const roomSongNote = playing && partnerSong?.id === current?.id ? `Listening with ${sharedBy}` : playing && partnerActivity && !partnerSong ? `${partnerTitle} is here, but not listening right now` : `In the room with ${sharedBy}`;
  const shownSong = roomSong || partnerSong;
  const activityView = ROOM_ID && <section className="partner-activity" aria-label="Partner's listening activity" data-listening={shownSong ? 'true' : undefined}>
    <span className="cover" aria-hidden="true">{shownSong ? <img src={thumb(shownSong.id)} alt=""/> : <Music2 size={18}/>}</span>
    {roomSong ? <div><small>{roomSongNote}</small><strong>{roomSong.title}</strong>{nextUp}</div>
      : partnerSong ? <div><small>{partnerTitle} is listening to</small><strong>{partnerSong.title}</strong>{partnerSong.artist && <small>{partnerSong.artist}</small>}</div>
      : <div><small>{partnerActivity ? `${partnerTitle} is not listening right now` : `Nothing to show. If ${sharedBy} shares listening activity, the song appears here.`}</small></div>}
  </section>;
  const roomQueueView = <section className="room-queue" aria-label="Shared queue">
    <p className="queue-note" role="status">{!roomReady ? roomQueue ? 'Reconnecting to your room. The queue may be out of date.' : 'Connecting to your room...' : !roomQueue ? (roomQueueFailed ? 'Could not load the queue. Trying again.' : 'Loading the queue...') : roomSongs.length ? `You and ${sharedBy} share this queue. It plays in this order.` : `Nothing queued. Songs you or ${sharedBy} add play next; until then PurpleWave picks.`}</p>
    {roomSongs.map((item, i) => <div className="queue-entry" key={item.entryId}><button className="queue-item" onClick={() => playTrack(item.track)}><img src={thumb(item.track.id)} alt=""/><span>{i === 0 && <em>Next</em>}{item.track.title}<small>{item.track.artist}</small><small>Added by {item.addedBy === userId ? 'you' : sharedBy}</small></span><Play size={15}/></button>{item.addedBy === userId && <button className="icon-button" aria-label={`Remove ${item.track.title} from queue`} disabled={!roomReady} onClick={() => removeFromRoomQueue(item)}><X size={15}/></button>}</div>)}
  </section>;
  const sharedWithMe = ROOM_ID && playlistsReady ? playlists.filter(p => p.roomId === ROOM_ID && p.ownerId !== session?.user?.id) : [];
  const sharedTracks = uniqueTracks(sharedWithMe.flatMap(p => [...p.tracks].reverse())).slice(0, 8);
  const sharedSection = ROOM_ID && playlistsReady && <section className="section-block">{Heading('SHARED WITH YOU', `From ${sharedBy}`, null, sharedTracks.length ? 'From playlists they shared with you.' : 'Nothing shared yet. Songs appear here when they share a playlist with you; their favourites stay private.')}{sharedTracks.length > 0 && Rail(sharedTracks, sharedTracks)}</section>;
  // The latest plays already open Home (Jump back in, quick picks), so the rail continues from there.
  const recentItems = home.isNew ? home.recentlyPlayed : earlierPlays;
  const recentSection = recentItems.length > 0 && <section className="section-block">{Heading('YOUR LISTENING HISTORY', home.isNew ? 'Recently played' : 'Played earlier', <button type="button" className="text-button" onClick={() => setActiveView('Recently Played')}>See all</button>)}{Rail(recentItems, recentItems)}</section>;
  const mixSection = mixes.length > 0 && <section className="section-block">{Heading('BUILT FROM YOUR LISTENING', 'Your mixes', null, 'Songs you know with new ones around them.')}<div className="mood-grid mix-grid">{mixes.map((m, i) => <button type="button" className={`mood-tile mood-${i + 1}`} key={m.id} onClick={() => setActiveView(m.id)}>{m.title}</button>)}</div></section>;
  const discoverSection = home.discover.length > 0 && <section className="section-block">{Heading('OUTSIDE YOUR USUAL ARTISTS', 'Discover something new', null, home.discoverWhy)}{Rail(home.discover, home.discover)}</section>;
  // Until the first searches answer, a placeholder of the same size keeps the page still.
  const findingSongs = !homeSearched.sources && ['idle', 'loading'].includes(homeStatus);
  const madeSection = <section className="section-block">{Heading(home.isNew ? 'FROM THE STYLES YOU CHOSE' : 'FROM YOUR LISTENING', 'Made for you', home.isNew ? null : <button className="text-button" onClick={() => setActiveView('Your Library')}>See your library</button>, findingSongs ? 'Finding songs for you...' : home.madeWhy)}
        {findingSongs ? RailSkeleton('large') : home.madeForYou.length ? Rail(home.madeForYou, home.madeForYou, 'large') : EmptyState(Music2, null, 'Keep listening and your picks will appear here.')}</section>;
  const loadNotice = accountLoad.failed && <div className="notice" role="status"><Music2 size={17}/><span>Some of your favourites or listening history could not be loaded.</span><button type="button" className="text-button" onClick={() => setAccountLoad(prev => ({ failed: false, attempt: prev.attempt + 1 }))}>Try again</button></div>;
  // Home: account-specific sections once favourites and history have loaded. With neither, a clearly
  // labelled starter set, never presented as personalised.
  const homeSectionsView = !preferencesReady ? <section className="section-block">{Heading('ONE MOMENT', 'Loading your music')}{RailSkeleton()}</section>
    : home.isNew ? <>
      {loadNotice}
      {!home.empty && homeNotice && <div className="notice" role="status"><Youtube size={17}/>{homeNotice}</div>}
      <section className="section-block">{Heading('TELL PURPLEWAVE', 'What do you like?', null, 'Pick any styles to fill Home before you have played much. You can change them in Settings.')}{TasteStyles}</section>
      {!home.empty && madeSection}
      {recentSection}
      {sharedTracks.length > 0 && sharedSection}
      <section className="section-block">{Heading('NOT PERSONALISED YET', 'Starter picks')}{Rail(demoTracks.slice(0, 4), demoTracks)}</section>
      <section className="section-block">{Heading('ALSO TO GET YOU STARTED', 'More starter picks')}<div className="track-list">{demoTracks.slice(4).map((t, i) => TrackRow({ track: t, index: i + 4, context: demoTracks }))}</div></section>
    </> : <>
      {loadNotice}
      {homeNotice && <div className="notice" role="status"><Youtube size={17}/>{homeNotice}</div>}
      {madeSection}
      {mixSection}
      {home.because && <section className="section-block because-block">{Heading('BECAUSE YOU LISTENED TO', home.because.seed.title)}
        <div className="because-layout"><button type="button" className="because-seed" onClick={() => playTrack(home.because.seed, 0, { context: home.because.tracks })} aria-label={`Play ${home.because.seed.title}`}><span className="cover"><img src={art(home.because.seed)} alt=""/></span><span>{home.because.seed.artist}</span></button>
          <div className="track-list">{home.because.tracks.slice(0, 5).map((t, i) => TrackRow({ track: t, index: i, context: home.because.tracks }))}</div></div></section>}
      {discoverSection}
      <section className="section-block">{Heading('SONGS YOU LIKED', 'Your favourites', liked.length > 0 && <button className="text-button" onClick={() => setActiveView('Liked Songs')}>See all</button>, liked.length || accountLoad.failed ? '' : 'Tap the heart on any song to keep it here.')}{liked.length > 0 && Rail(liked.slice(0, 8), liked)}</section>
      {home.artists.length > 0 && <section className="section-block">{Heading('FROM WHAT YOU PLAY AND LIKE', 'Your favourite artists')}<div className="pw-chip-row artist-row">{home.artists.map(a => { const t = artistArt(a.key); return <button className="pw-chip artist-chip" key={a.key} onClick={() => searchYouTube(null, artistQuery({ artist: a.name }))}><span className="cover">{t && <img src={art(t)} alt=""/>}</span>{a.name}</button>; })}</div></section>}
      {recentSection}
      {sharedSection}
    </>;
  // Explore and Search. Mood tiles and artists are ordinary YouTube searches, made only when tapped.
  const moodTiles = <section className="section-block">{Heading('PICK A MOOD', 'Browse by mood')}<div className="mood-grid">{STYLES.map(([name, term], i) => <button type="button" className={`mood-tile mood-${i + 1}`} key={name} onClick={() => searchYouTube(null, term)}>{name}</button>)}</div></section>;
  const artistShelf = home.artists.length > 0 && <section className="section-block">{Heading('FROM WHAT YOU PLAY AND LIKE', 'Search your artists')}<div className="pw-chip-row artist-row">{home.artists.map(a => { const t = artistArt(a.key); return <button type="button" className="pw-chip artist-chip" key={a.key} onClick={() => searchYouTube(null, artistQuery({ artist: a.name }))}><span className="cover">{t && <img src={art(t)} alt=""/>}</span>{a.name}</button>; })}</div></section>;
  const exploreView = <div className="home-view discover-view">
    <header className="home-greeting"><h1>Explore</h1><p>Start with a mix, a mood or an artist.</p></header>
    <section className="home-hero starter">
      <div className="hero-copy"><span className="eyebrow">HANDPICKED STARTER MIX</span><h2>Turn up the <em>purple.</em></h2><p>{demoTracks.length} songs picked to get you going.</p><button type="button" className="primary-button" onClick={() => playTrack(demoTracks[0], 0, { context: demoTracks })}><Play size={17} fill="currentColor"/> Play the mix</button></div>
      <div className="starter-collage" aria-hidden="true">{demoTracks.slice(0, 4).map(t => <span className="cover" key={t.id}><img src={art(t)} alt=""/></span>)}</div>
    </section>
    {moodTiles}
    {artistShelf}
    {home.discover.length > 0 && <section className="section-block">{Heading('OUTSIDE YOUR USUAL ARTISTS', 'New to you', null, home.discoverWhy)}{Rail(home.discover, home.discover, 'large')}</section>}
    <section className="section-block">{Heading('THE STARTER MIX', 'All songs')}<div className="track-list">{demoTracks.map((t, i) => TrackRow({ track: t, index: i, context: demoTracks }))}</div></section>
  </div>;
  const { songs: foundSongs, others: otherUploads } = useMemo(() => groupUploads(results), [results]);
  const topResult = !searching && foundSongs[0];
  // Your own matching songs need no request, so they are there even when YouTube is not.
  const ownMatches = hasSearched && !searching ? matchOwnSongs(searchedTerm, [...liked, ...playlists.flatMap(p => p.tracks || []), ...accountHistory]).filter(t => !foundSongs.some(r => r.id === t.id)) : [];
  const ownMatchSection = ownMatches.length > 0 && <section className="section-block">{Heading('FROM YOUR LIKES, PLAYLISTS AND HISTORY', 'In your library')}<div className="track-list">{ownMatches.map((t, i) => TrackRow({ track: t, index: i, context: ownMatches }))}</div></section>;
  const searchView = <div className="home-view discover-view">
    <header className="home-greeting"><h1>{hasSearched ? <>Results for <em>“{searchedTerm}”</em></> : 'Search'}</h1><p>{searching ? 'Searching YouTube...' : topResult ? `${foundSongs.length} ${foundSongs.length === 1 ? 'song' : 'songs'} from YouTube` : hasSearched && error ? 'Search could not be completed.' : hasSearched ? 'Nothing on YouTube matched.' : 'Find a song, artist or album with the search box above.'}</p></header>
    {error && <div className="notice search-notice" role="status"><Youtube size={17}/><span>{error}</span>{hasSearched && youtubeAllowed && <button type="button" className="text-button" disabled={searching} onClick={() => searchYouTube(null, searchedTerm)}>Try again</button>}</div>}
    {searching ? <div className="search-skeleton" role="status"><span className="sr-only">Searching YouTube...</span>{[0, 1, 2, 3, 4].map(i => <span key={i} aria-hidden="true"/>)}</div>
      : topResult ? <>
        <section className="home-hero top-result" aria-label="Top result">
          <img className="home-hero-backdrop" src={art(topResult)} alt="" aria-hidden="true"/>
          <div className="hero-copy"><span className="home-hero-art cover"><img src={art(topResult)} alt=""/></span>
            <div className="home-hero-text"><span className="eyebrow">TOP RESULT</span><strong className="home-hero-title">{topResult.title}</strong><span className="home-hero-artist">{topResult.artist}</span>
              <div className="home-hero-actions"><button type="button" className="primary-button" onClick={() => playTrack(topResult, 0, { context: foundSongs })}><Play size={17} fill="currentColor"/> Play</button></div></div></div>
        </section>
        <section className="section-block">{Heading('FROM YOUTUBE', 'Songs')}<div className="track-list">{(showUploads ? [...foundSongs, ...otherUploads] : foundSongs).map((t, i) => TrackRow({ track: t, index: i, context: foundSongs }))}</div>
          {otherUploads.length > 0 && <button type="button" className="text-button more-uploads" aria-expanded={showUploads} onClick={() => setShowUploads(v => !v)}>{showUploads ? 'Hide other uploads' : `Show ${otherUploads.length} other ${otherUploads.length === 1 ? 'upload' : 'uploads'} of these songs`}</button>}</section>
        {ownMatchSection}
      </> : <>
        {hasSearched && !error && <div className="empty-state compact"><Search size={32}/><strong>No results found</strong><span>Try another song, artist, or album.</span></div>}
        {ownMatchSection}
        {home.recentlyPlayed.length > 0 && <section className="section-block">{Heading('YOUR LISTENING HISTORY', 'Jump back in')}{Rail(home.recentlyPlayed, home.recentlyPlayed)}</section>}
        {artistShelf}
        {moodTiles}
      </>}
  </div>;

  // Library, Liked Songs, Recently Played and playlists share one header and song list.
  const accountInitial = (myDisplayName?.[0] || session?.user?.email?.[0] || 'P').toUpperCase();
  const createPlaylist = async () => {
    const name = prompt('Name your playlist')?.trim();
    if (!name || !session?.user?.id) return null;
    const owner = session.user.id;
    const { data, error } = await insertPlaylist(supabase, owner, name);
    if (accountRef.current !== owner) return null; // another account signed in meanwhile
    if (error) { console.error('Could not create playlist:', error.message); setToast('Could not create playlist'); return null; }
    playlistsEditsRef.current += 1;
    setPlaylists(p => [...p, data]);
    return data;
  };
  const playlistLabel = p => p.roomId ? (p.ownerId === session?.user?.id ? 'Shared by you' : 'Shared with you') : null;
  const playlistItems = p => p?.ids.map(id => [...(p.tracks || []), ...demoTracks, ...liked, ...recent].find(t => t.id === id)).filter(Boolean) || [];
  const songCount = n => `${n} ${n === 1 ? 'song' : 'songs'}`;
  const Cover = (items, Icon) => <span className={`collection-cover ${items.length >= 4 ? 'grid' : ''}`} aria-hidden="true">{items.length ? items.slice(0, items.length >= 4 ? 4 : 1).map(t => <span className="cover" key={t.id}><img src={art(t)} alt="" loading="lazy"/></span>) : <Icon size={32}/>}</span>;
  const libraryView = () => {
    const playlist = playlists.find(p => `playlist:${p.id}` === activeView);
    const isLibrary = activeView === 'Your Library';
    const openMix = activeView.startsWith('mix:') ? (mix?.id === activeView ? mix : { status: 'loading', title: 'Your mix', tracks: [] }) : null;
    const items = openMix ? openMix.tracks : activeView.startsWith('playlist:') ? playlistItems(playlist) : visibleTracks;
    const loading = openMix ? openMix.status === 'loading' : !activeView.startsWith('playlist:') && !preferencesReady;
    const missingPlaylist = activeView.startsWith('playlist:') && !playlist;
    const title = openMix?.title || playlist?.name || (missingPlaylist ? 'Playlist' : activeView);
    const Icon = openMix ? Disc3 : playlist || missingPlaylist ? ListMusic : activeView === 'Liked Songs' ? Heart : activeView === 'Recently Played' ? Clock3 : Library;
    const collections = [['Liked Songs', 'Liked Songs', liked, Heart], ['Recently Played', 'Recently Played', recent, Clock3], ...playlists.map(p => [`playlist:${p.id}`, p.name, playlistItems(p), ListMusic])];
    return <div className="home-view library-view">
      <header className="collection-header">{Cover(items, Icon)}<div><span className="eyebrow">{playlist ? (playlistLabel(playlist)?.toUpperCase() || 'PLAYLIST') : openMix ? 'YOUR MIX' : 'YOUR MUSIC'}</span><h1>{title}</h1><p>{missingPlaylist || loading ? '\u00a0' : songCount(items.length)}</p>{openMix?.why && <p className="section-note">{openMix.why}</p>}
        <div className="collection-actions">
          {items.length > 0 && <button type="button" className="primary-button" onClick={() => playTrack(items[0], 0, { context: items })}><Play size={17} fill="currentColor"/> Play all</button>}
          {playlist && <button type="button" className="secondary-button" onClick={() => renamePlaylistTo(playlist)}><Pencil size={17}/> Rename</button>}
          {playlist && <button type="button" className="secondary-button" onClick={() => deletePlaylistNow(playlist)}><Trash2 size={17}/> Delete</button>}
          {playlist && ROOM_ID && playlist.ownerId === session?.user?.id && <button type="button" className="secondary-button" onClick={() => togglePlaylistSharing(playlist)}><Users size={17}/> {playlist.roomId ? 'Stop sharing' : 'Share with partner'}</button>}
        </div></div></header>
      {!openMix && !playlist && !missingPlaylist && loadNotice}
      {openMix?.status === 'error' && <div className="notice" role="status"><Youtube size={17}/><span>{items.length ? 'YouTube cannot be reached, so this mix has only songs you know.' : 'YouTube cannot be reached to build this mix.'}</span><button type="button" className="text-button" onClick={() => { setMix(null); setMixAttempt(n => n + 1); }}>Try again</button></div>}
      {isLibrary && <section className="section-block">{Heading('COLLECTIONS', 'Your playlists', <button type="button" className="text-button" onClick={createPlaylist}>New playlist</button>)}
        <div className="collection-grid">{collections.map(([view, name, tracks, CardIcon]) => <button type="button" className="collection-card" key={view} onClick={() => setActiveView(view)}>{Cover(tracks, CardIcon)}<strong>{name}</strong><span>{songCount(tracks.length)}</span></button>)}</div></section>}
      <section className="section-block">{isLibrary && Heading('LIKED AND RECENTLY PLAYED', 'Your songs')}
        {items.length ? <div className="track-list">{items.map((t, i) => TrackRow({ track: t, index: i, context: items, playlist }))}</div>
          : loading ? <div className="empty-state compact" role="status"><Icon size={26}/><strong>{openMix ? 'Mixing your songs…' : 'Loading your music…'}</strong></div>
          : missingPlaylist ? (playlistsLoad.status === 'error'
            ? <div className="empty-state compact" role="alert"><ListMusic size={26}/><strong>Could not load this playlist.</strong><span>Check your connection, then come back to this tab to try again.</span></div>
            : <div className="empty-state compact" role="status"><ListMusic size={26}/><strong>Loading playlist…</strong></div>)
          : playlist ? EmptyState(ListMusic, 'This playlist is ready for a soundtrack.', 'Use the add-to-playlist button on any song.')
          : openMix ? EmptyState(Disc3, 'This mix is empty for now.', 'Play or like a few more songs and come back.')
          : accountLoad.failed ? null
          : activeView === 'Liked Songs' ? EmptyState(Heart, 'No liked songs yet.', 'Tap the heart on any song to keep it here.')
          : EmptyState(Music2, 'Nothing here just yet.', 'Play a song or save one to build your collection.')}
      </section>
    </div>;
  };

if (!session && !authChecked) return <main key="loading" className="login-screen app-loading" aria-busy="true" aria-label="Loading PurpleWave"><div className="login-brand-mark"><Disc3 size={30} aria-hidden="true"/></div></main>;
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
      <aside id="pw-sidebar" className={`sidebar ${mobileNav ? 'open' : ''}`}>
        <div className="brand"><div className="brand-mark"><Disc3 size={23}/></div><span>Purple<span>Wave</span></span><button className="mobile-close icon-button" aria-label="Close navigation" title="Close navigation" onClick={() => setMobileNav(false)}><X/></button></div>
        <div className="side-label">MENU</div>
        <nav>
          {[['Home', Home], ['Explore', Compass], ['Search', Search], ['Your Library', Library]].map(([label, Icon]) =>
            <button key={label} className={`nav-link ${activeView === label ? 'active' : ''}`} aria-current={activeView === label ? 'page' : undefined} onClick={() => { setActiveView(label); setMobileNav(false); }}><Icon size={19}/>{label}</button>
          )}
        </nav>
        <div className="side-label collection-label">YOUR COLLECTION</div>
        <nav>
          <button className={`nav-link ${activeView === 'Liked Songs' ? 'active' : ''}`} aria-current={activeView === 'Liked Songs' ? 'page' : undefined} data-count={liked.length || undefined} onClick={() => { setActiveView('Liked Songs'); setMobileNav(false); }}><Heart size={19}/>Liked Songs</button>
          <button className={`nav-link ${activeView === 'Recently Played' ? 'active' : ''}`} aria-current={activeView === 'Recently Played' ? 'page' : undefined} data-count={recent.length || undefined} onClick={() => { setActiveView('Recently Played'); setMobileNav(false); }}><Clock3 size={19}/>Recently Played</button>
        </nav>
        <div className="playlist-heading"><span>PLAYLISTS</span><button className="icon-button" aria-label="Create playlist" title="Create playlist" onClick={createPlaylist}><Plus size={18}/></button></div>
        <nav className="playlist-nav">
          {playlists.map(p => <button className={`nav-link ${activeView === `playlist:${p.id}` ? 'active' : ''}`} aria-current={activeView === `playlist:${p.id}` ? 'page' : undefined} key={p.id} data-count={playlistItems(p).length} title={p.name} onClick={() => { setActiveView(`playlist:${p.id}`); setMobileNav(false); }}>{Cover(playlistItems(p), ListMusic)}<span className="playlist-name">{p.name}</span>{p.roomId && <Users size={14} className="playlist-shared" aria-label={playlistLabel(p)}/>}</button>)}
          {playlists.length === 0 && <p className="playlist-empty">No playlists yet. Tap + to make one.</p>}
        </nav>
        <div className="sidebar-bottom account-card"><span className="avatar" aria-hidden="true">{accountInitial}</span><div><strong>{myDisplayName || 'Signed in'}</strong><span>{playbackMode === 'personal' ? 'Personal playback' : 'Together Mode'}</span></div></div>{previewDiagnosticsEnabled && <button ref={reportProblemRef} type="button" className="nav-link" title="Saves a report file to send to whoever invited you">Report a problem (saves a file)</button>}
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" aria-controls="pw-sidebar" aria-expanded={mobileNav} onClick={() => setMobileNav(true)}><Menu/></button>
          <div className="top-greeting"><span>PURPLEWAVE</span><strong>{activeView.startsWith('playlist:') ? playlists.find(p => `playlist:${p.id}` === activeView)?.name : openMixId ? mixes.find(m => m.id === openMixId)?.title || 'Your mix' : activeView}</strong></div>
          <form className="search-box" onSubmit={searchYouTube}><Search size={18}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search songs, artists, albums..." /><button type="submit" disabled={searching}>{searching ? '...' : 'Search'}</button></form>
          <span className="room-status" data-ready={roomReady ? 'true' : 'false'}>{roomLine}</span>
          <div className="avatar" title={session.user.email}>{accountInitial}</div>
          <button onClick={handleLogout} className="sign-out-button">Sign Out</button>
          <button className="sign-out-button" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(v => !v)}>Settings</button>
        </header>

        {settingsOpen && <section className="pw-settings-panel">
          <div className="pw-settings-heading"><div><span className="eyebrow">YOUR LISTENING SPACE</span><h2>Playback & privacy</h2></div><button className="icon-button" onClick={() => setSettingsOpen(false)} aria-label="Close settings"><X size={18}/></button></div>
          <form className="pw-setting-row pw-name-row" onSubmit={saveDisplayName}><div><strong><label htmlFor="pw-display-name">Your name</label></strong><span>Shown in your Home greeting and to your Together partner.</span></div><div className="pw-name-field"><input id="pw-display-name" type="text" maxLength={MAX_NAME_LENGTH} autoComplete="nickname" placeholder="Your name" value={nameDraft ?? myDisplayName ?? ''} onChange={e => setNameDraft(e.target.value)}/><button type="submit" className="sign-out-button" disabled={nameDraft === null}>Save</button></div></form>
          <div className="pw-setting-row taste-setting"><div><strong>Music you like</strong><span>Shapes Made for you and Discover on Home. Not shown to your partner.</span></div>{TasteStyles}</div>
          <div className="pw-setting-row"><div><strong>New music</strong><span>How much of Made for you comes from artists you haven't played.</span></div><div className="pw-mode-buttons" role="group" aria-label="New music">{DISCOVERY.map(([id, label]) => <button type="button" key={id} className={taste.discovery === id ? 'active' : ''} aria-pressed={taste.discovery === id} onClick={() => changeTaste(() => ({ discovery: id }))}>{label}</button>)}</div></div>
          <div className="pw-setting-row"><div><strong>Listening mode</strong><span>Together shares playback with your room partner. Personal keeps your playback separate.</span></div><div className="pw-mode-buttons"><button className={playbackMode === 'together' ? 'active' : ''} onClick={() => changePlaybackMode('together')}>Together</button><button className={playbackMode === 'personal' ? 'active' : ''} onClick={() => changePlaybackMode('personal')}>Personal</button></div></div>
          <div className="pw-setting-row"><div><strong>Share listening activity</strong><span>{!ROOM_ID ? 'Only a room partner could see this, and this account has none.' : shareActivity ? 'On. While PurpleWave is open, your room partner sees the song you are playing and whether you are listening.' : 'Off. Your room partner is not told what you play. In Together Mode you still hear the same song.'}</span></div><button className={`pw-toggle ${shareActivity && ROOM_ID ? 'on' : ''}`} role="switch" aria-label="Share listening activity" aria-checked={Boolean(shareActivity && ROOM_ID)} disabled={!ROOM_ID || shareSaving} onClick={() => changeActivityPrivacy(!shareActivity)}><span/></button></div>
          <div className="pw-setting-row together-status" data-ready={roomReady ? 'true' : 'false'}><div><strong>Together Mode</strong><span>{playbackMode === 'personal' ? 'Off. What you play stays on this device.' : roomLine}</span></div><span className="together-pill">{playbackMode === 'personal' ? 'Personal' : roomReady ? 'Connected' : 'Not connected'}</span></div>
          <p className="pw-settings-note">Your favourites and listening history stay in your own account. Sharing shows only the current song, only to your room partner, and it is not stored.</p>
          {previewDiagnosticsEnabled && <div className="pw-setting-row"><div><strong>Preview diagnostics</strong><span>Session-only report. Export it to share QA evidence; no telemetry is uploaded automatically.</span></div><button ref={diagnosticsDownloadRef} className="sign-out-button" type="button">Export QA report</button></div>}
          {session && <AdminSettings key={session.user.id} client={supabase} youtubeConfigured={Boolean(apiKey)} onChange={refreshProviders}/>}
          {demoSourcesEnabled && <DemoSources track={current} playing={playing} personal={playbackMode === 'personal'} pauseYouTube={pauseForDemo} playYouTube={playForDemo}/>}
        </section>}

        <div className="content-scroll">
          {activeView === 'Home' ? <>
            <div className="home-view">
            <header className="home-greeting" data-together={together ? 'true' : undefined}><h1>{homeHeading}</h1><p>{homeSubtitle}</p>
              {greetingPicks && <figure className="home-quote"><blockquote><p>{greetingPicks.quote.text}</p></blockquote></figure>}</header>
            {activityView}
            {homeTop}
            {homeSectionsView}
            </div>
          </> : activeView === 'Explore' ? exploreView : activeView === 'Search' ? searchView : libraryView()}
          {preferencesReady && <footer>Made for listening <span>✦</span> PurpleWave</footer> /* not under the loading placeholder: it would jump */}
        </div>
      </main>

      {queueOpen && <div className="queue-panel"><div className="queue-header"><strong>{sharedQueue ? 'Shared queue' : 'Up next'}</strong><button className="icon-button" aria-label="Close queue" onClick={() => setQueueOpen(false)}><X/></button></div><div className="now-playing-label">NOW PLAYING</div>{current && <div className="queue-current"><img src={thumb(current.id)} alt=""/><div><strong>{current.title}</strong><span>{current.artist}</span></div></div>}{sharedQueue ? roomQueueView : <><div className="now-playing-label">NEXT IN QUEUE</div>{queue.filter(t => t.id !== current?.id).map(t=><div className="queue-entry" key={t.id}><button className="queue-item" onClick={() => playTrack(t)}><img src={thumb(t.id)} alt=""/><span>{t.title}<small>{t.artist}</small></span><Play size={15}/></button><button className="icon-button" aria-label={`Remove ${t.title} from queue`} onClick={() => setQueue(prev => prev.filter(q => q.id !== t.id))}><X size={15}/></button></div>)}{!queue.length && <p className="queue-note">Songs you add with the queue button play first.</p>}{upNextPreview && !queue.length && <><div className="now-playing-label">RECOMMENDED NEXT</div><button className="queue-item" onClick={() => playTrack(upNextPreview, 0, { auto: true })}><img src={upNextPreview.thumbnail || thumb(upNextPreview.id)} alt=""/><span>{upNextPreview.title}<small>{upNextPreview.artist}</small></span><Play size={15}/></button></>}</>}</div>}

      <YoutubeDock dock={youtubeDock} setDock={setYoutubeDock} mode={videoDisplayMode} setMode={setVideoDisplayMode} activeView={activeView} playerExpanded={playerExpanded} playerRef={playerRef} playerError={playerError || (playerApiFailed ? 'The YouTube player could not load. Check your connection; PurpleWave will try again.' : '')} current={current} needsUserPlay={needsUserPlay} playerLoading={!playerReady} playing={playing} startRemotePlayback={startRemotePlayback} pointerDiagnostics={pointerDiagnosticsRef.current} diagnostics={diagnosticsRef.current} />

      <div className={`player-bar ${playerExpanded ? 'expanded' : ''}`}>
        <i className="mini-progress" aria-hidden="true" style={{ width: `${Math.min(100, 100 * currentTime / Math.max(1, trackDuration || parseDuration(current?.duration) || 1))}%` }}/>
        <div className="player-track" onClick={() => setPlayerExpanded(v => !v)}><img src={current ? thumb(current.id) : ''} alt=""/><div><strong>{current?.title || 'Choose a track'}</strong><span>{current?.artist || 'Your music is waiting'}</span></div><button className={`icon-button like-button ${liked.some(t => t.id === current?.id) ? 'liked' : ''}`} aria-label="Like current song" onClick={e => { e.stopPropagation(); current && toggleLike(current); }}><Heart size={18} fill={liked.some(t => t.id === current?.id) ? 'currentColor' : 'none'}/></button></div>
        <div className="player-controls"><div className="control-buttons"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => setShuffle(v => !v)}><Shuffle size={16}/></button><button className="icon-button" aria-label="Previous" onClick={previousTrack}><SkipBack size={19} fill="currentColor"/></button><button className="play-button" aria-label={playbackDisplay.showPause ? 'Pause' : 'Play'} onClick={togglePlay}>{playbackDisplay.showPause ? <Pause size={19} fill="currentColor"/> : <Play size={19} fill="currentColor"/>}</button><button className="icon-button" aria-label="Next" onClick={nextTrack}><SkipForward size={19} fill="currentColor"/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} aria-label="Repeat" aria-pressed={repeat} onClick={() => setRepeat(v => !v)}><Repeat size={16}/></button></div><div className="progress-line"><span>{formatTime(currentTime)}</span><input className="seek-slider" aria-label="Seek song" type="range" min="0" max={Math.max(1, trackDuration || parseDuration(current?.duration) || 1)} step="1" value={Math.floor(Math.min(currentTime, Math.max(1, trackDuration || parseDuration(current?.duration) || 1)))} onPointerDown={() => { seekDragRef.current = { moved: false }; }} onChange={e => seekDragRef.current ? previewSeek(e.target.value) : seekToPosition(e.target.value)} onPointerUp={e => finishSeekDrag(e.currentTarget.value)} onPointerCancel={e => finishSeekDrag(e.currentTarget.value, true)} /><span>{formatTime(trackDuration || parseDuration(current?.duration))}</span></div></div>
        <div className="player-extras"><button className={`icon-button ${queueOpen ? 'control-active' : ''}`} aria-label="Queue" aria-expanded={queueOpen} onClick={() => setQueueOpen(v => !v)}><ListMusic size={19}/></button><button className="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/><span className="youtube-mark"><Youtube size={18}/></span></div>
      </div>

      {playerExpanded && <div className="mobile-player-overlay">
        {current && <img className="now-playing-backdrop" src={thumb(current.id)} alt="" aria-hidden="true"/>}
        <button className="icon-button close-expanded" aria-label="Close Now Playing" onClick={() => setPlayerExpanded(false)}><X/></button>
        <div className="expanded-actions">
          <button className={`icon-button like-button ${liked.some(t => t.id === current?.id) ? 'liked' : ''}`} aria-label="Like current song" onClick={() => current && toggleLike(current)}><Heart size={18} fill={liked.some(t => t.id === current?.id) ? 'currentColor' : 'none'}/></button>
          <button className={`icon-button ${queueOpen ? 'control-active' : ''}`} aria-label="Queue" aria-expanded={queueOpen} onClick={() => setQueueOpen(v => !v)}><ListMusic size={18}/></button>
        </div>
        <span className="eyebrow">NOW PLAYING</span>
        <img className="expanded-art" src={current ? thumb(current.id) : ''} alt=""/>
        <h2>{current?.title}</h2><p>{current?.artist}{nextUp}</p>
        <div className="expanded-progress"><span>{formatTime(currentTime)}</span><input className="seek-slider" aria-label="Seek song" type="range" min="0" max={Math.max(1, trackDuration || parseDuration(current?.duration) || 1)} step="1" value={Math.floor(Math.min(currentTime, Math.max(1, trackDuration || parseDuration(current?.duration) || 1)))} onPointerDown={() => { seekDragRef.current = { moved: false }; }} onChange={e => seekDragRef.current ? previewSeek(e.target.value) : seekToPosition(e.target.value)} onPointerUp={e => finishSeekDrag(e.currentTarget.value)} onPointerCancel={e => finishSeekDrag(e.currentTarget.value, true)}/><span>{formatTime(trackDuration || parseDuration(current?.duration))}</span></div>
        <div className="expanded-controls"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => setShuffle(v => !v)}><Shuffle/></button><button className="icon-button" aria-label="Previous" onClick={previousTrack}><SkipBack/></button><button className="play-button" aria-label={playbackDisplay.showPause ? 'Pause' : 'Play'} onClick={togglePlay}>{playbackDisplay.showPause ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button><button className="icon-button" aria-label="Next" onClick={nextTrack}><SkipForward/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} aria-label="Repeat" aria-pressed={repeat} onClick={() => setRepeat(v => !v)}><Repeat/></button></div>
        <div className="expanded-volume"><button className="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/></div>
        <p className="embed-note">Use the visible YouTube player panel to watch the video or keep it compact.</p>
      </div>}
      {songMenu && <div className="playlist-picker song-menu" role="dialog" aria-label={`Options for ${songMenu.title}`} onKeyDown={e => { if (e.key === 'Escape') setSongMenu(null); }}><div className="queue-header"><strong>{songMenu.title}</strong><button className="icon-button" aria-label="Close song options" autoFocus onClick={() => setSongMenu(null)}><X/></button></div>
        <button className="nav-link" onClick={() => { toggleLike(songMenu); setSongMenu(null); }}><Heart size={18} fill={liked.some(t => t.id === songMenu.id) ? 'currentColor' : 'none'}/>{liked.some(t => t.id === songMenu.id) ? 'Remove from Liked Songs' : 'Add to Liked Songs'}</button>
        <button className="nav-link" onClick={() => { addToQueue(songMenu); setSongMenu(null); }}><ListPlus size={18}/>Add to queue</button>
        <button className="nav-link" onClick={() => { setPlaylistTrack(songMenu); setSongMenu(null); }}><Plus size={18}/>Add to playlist</button></div>}
      {playlistTrack && <div className="playlist-picker" role="dialog" aria-label="Add to playlist"><div className="queue-header"><strong>Add to playlist</strong><button className="icon-button" aria-label="Close playlist picker" onClick={() => setPlaylistTrack(null)}><X/></button></div>{playlists.map(p => <button className="nav-link" key={p.id} onClick={() => addToPlaylist(p.id, playlistTrack)}><ListMusic size={18}/>{p.name}{p.roomId && <Users size={14} className="playlist-shared" aria-label={playlistLabel(p)}/>}</button>)}<button className="nav-link" onClick={async () => { const track = playlistTrack; const created = await createPlaylist(); if (created) addToPlaylist(created.id, track); }}><Plus size={18}/>New playlist</button></div>}
      {iframeCandidate && <section ref={iframePromptRef} className="iframe-candidate" data-placement={iframePromptPlace?.place || 'usual'}
        style={iframePromptPlace ? { left: `${iframePromptPlace.left}px`, width: `${iframePromptPlace.width}px`, top: iframePromptPlace.top === null ? 'auto' : `${iframePromptPlace.top}px`, bottom: iframePromptPlace.bottom === null ? 'auto' : `${iframePromptPlace.bottom}px`, maxHeight: `${iframePromptPlace.maxHeight}px` } : undefined}
        role="region" aria-labelledby="iframe-candidate-heading" aria-live="polite">
        <strong id="iframe-candidate-heading">YouTube is playing a different video</strong>
        <span className="iframe-candidate-track">{iframeCandidate.track.title}{iframeCandidate.track.artist ? ` · ${iframeCandidate.track.artist}` : ''}</span>
        <span className="iframe-candidate-note">PurpleWave still shows {current?.title || 'the previous song'}. Nothing changes unless you choose it.</span>
        <div className="iframe-candidate-actions">
          <button type="button" className="primary-button" onClick={() => confirmIframeCandidate(iframeCandidate.token)}>Play this in PurpleWave</button>
          <button type="button" className="text-button" onClick={() => dismissIframeCandidate(iframeCandidate.token)}>Dismiss</button>
        </div>
      </section>}
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}

export default App;

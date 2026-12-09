import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { classifyRoomPlaybackRow, isCurrentRoomAcknowledgement, claimRoomEndedEvent } from './togetherMode.js';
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
const ALLOWED_USER_IDS = [
  '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b', // Cuttu
  'e976d007-5068-4093-bb3b-c469ee345ed4', // You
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

const APP_SNAPSHOT_KEY = 'purplewave-session-recovery-v1';
const readAppSnapshot = () => readStore(APP_SNAPSHOT_KEY, {});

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
  const [error, setError] = useState('');
  const [liked, setLiked] = useState(() => readStore('pw-liked', []));
  const [recent, setRecent] = useState(() => readStore('pw-recent', []));
  const [playlists, setPlaylists] = useState(() => readStore('pw-playlists', [{ id: 'mix', name: 'My Playlist', ids: [] }]));
  const [activeView, setActiveView] = useState(() => readAppSnapshot().activeView || 'Home');
  const [queueOpen, setQueueOpen] = useState(false);
  const [queue, setQueue] = useState(() => Array.isArray(readAppSnapshot().queue) ? readAppSnapshot().queue : []);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(70);
  const [mobileNav, setMobileNav] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [toast, setToast] = useState('');
  const [roomStatus, setRoomStatus] = useState('Connecting room...');
  const [roomReady, setRoomReady] = useState(false);
  const [roomControllerId, setRoomControllerId] = useState(null);
  const [playbackMode, setPlaybackMode] = useState('together');
  const [shareActivity, setShareActivity] = useState(true);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [preferencesUserId, setPreferencesUserId] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [playbackPosition, setPlaybackPosition] = useState(() => Math.max(0, Number(readAppSnapshot().position) || 0));
  const [currentTime, setCurrentTime] = useState(() => Math.max(0, Number(readAppSnapshot().position) || 0));
  const [trackDuration, setTrackDuration] = useState(0);
  const [playerReady, setPlayerReady] = useState(false);
  const [videoDisplayMode, setVideoDisplayMode] = useState('compact');
  const [youtubeDock, setYoutubeDock] = useState(() => readStore('pw-youtube-dock-v1', { left: null, top: null, hidden: false, side: 'right' }));
  const youtubeDockRef = useRef(null);
  const youtubeDragRef = useRef(null);
  const [playerError, setPlayerError] = useState('');
  const [needsUserPlay, setNeedsUserPlay] = useState(false);
  const [remoteSeekRequest, setRemoteSeekRequest] = useState(null);
  const playerRef = useRef(null);
  const youtubePlayerRef = useRef(null);
  const lastLoadedVideoRef = useRef(null);
  const recoveryStateRef = useRef({});
  const lastRoomCommandSeqRef = useRef(-1);
  const lastAppliedRoomPlaybackSeqRef = useRef(-1);
  const lastAuthoritativeRoomCommandSeqRef = useRef(-1);
  const roomPlaybackIntentSeqRef = useRef(0);
  const roomPlaybackNeedsReconcileRef = useRef(false);
  const pendingRoomPlaybackRef = useRef(null);
  const roomCommandQueueRef = useRef(Promise.resolve());
  const roomCommandGenerationRef = useRef(0);
  const authoritativeTogetherStateReadyRef = useRef(false);
  const roomPlaybackCommandRef = useRef(null);
  const roomControllerIdRef = useRef(null);
  const endedTransitionRef = useRef(new Set());
  const handleTrackEndedRef = useRef(null);
  const playbackModeRef = useRef(playbackMode);
  playbackModeRef.current = playbackMode;
  const sessionUserIdRef = useRef(session?.user?.id);
  sessionUserIdRef.current = session?.user?.id;
  roomControllerIdRef.current = roomControllerId;
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY;
  const preferencesReadyForSession = Boolean(session?.user?.id && preferencesReady && preferencesUserId === session.user.id);

function applyRoomPlaybackState(row, sequence, commandId) {
  roomPlaybackNeedsReconcileRef.current = false;
  lastAppliedRoomPlaybackSeqRef.current = Math.max(
    lastAppliedRoomPlaybackSeqRef.current,
    sequence
  );
  roomPlaybackCommandRef.current = {
    videoId: row.current_video_id || null,
    commandSeq: sequence,
    commandId,
  };

  if (row.current_video_id) {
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
  if (row.current_video_id) {
    setRemoteSeekRequest({
      videoId: row.current_video_id,
      position: targetPosition,
      eventId: commandId,
    });
  }
  setPlaying(Boolean(row.is_playing));
}


const clampDockPosition = (left, top) => {
  const panel = youtubeDockRef.current;
  const width = panel?.offsetWidth || 252;
  const height = panel?.offsetHeight || 170;
  return {
    left: Math.max(8, Math.min(window.innerWidth - width - 8, left)),
    top: Math.max(8, Math.min(window.innerHeight - Math.min(height, window.innerHeight - 16) - 8, top)),
  };
};

useEffect(() => {
  try { localStorage.setItem('pw-youtube-dock-v1', JSON.stringify(youtubeDock)); } catch {}
}, [youtubeDock]);

function beginYoutubeDockDrag(event) {
  if (event.button !== undefined && event.button !== 0) return;
  event.preventDefault();
  const panel = youtubeDockRef.current;
  if (!panel) return;
  const rect = panel.getBoundingClientRect();
  youtubeDragRef.current = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    left: rect.left,
    top: rect.top,
    moved: false,
    hiddenAtStart: youtubeDock.hidden,
  };
  event.currentTarget.setPointerCapture?.(event.pointerId);
}

function moveYoutubeDock(event) {
  const drag = youtubeDragRef.current;
  if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
  if (!drag.moved) return;
  const panel = youtubeDockRef.current;
  if (!panel) return;
  const width = panel.offsetWidth || 252;
  const height = panel.offsetHeight || 170;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, drag.left + dx));
  const top = Math.max(8, Math.min(window.innerHeight - height - 8, drag.top + dy));
  setYoutubeDock(prev => ({ ...prev, left, top, hidden: false, side: left + width / 2 < window.innerWidth / 2 ? 'left' : 'right' }));
}

function endYoutubeDockDrag(event) {
  const drag = youtubeDragRef.current;
  if (!drag) return;
  const dx = event.clientX - drag.startX;
  const panel = youtubeDockRef.current;
  const width = panel?.offsetWidth || 252;
  if (Math.abs(dx) > 85) {
    const side = dx < 0 ? 'left' : 'right';
    setYoutubeDock(prev => ({ ...prev, hidden: true, side }));
  } else if (drag.moved && panel) {
    const rect = panel.getBoundingClientRect();
    const side = rect.left + width / 2 < window.innerWidth / 2 ? 'left' : 'right';
    const snappedLeft = side === 'left' ? 8 : Math.max(8, window.innerWidth - width - 8);
    setYoutubeDock(prev => ({ ...prev, left: snappedLeft, top: Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, rect.top)), hidden: false, side }));
  } else if (drag.hiddenAtStart) {
    setYoutubeDock(prev => ({ ...prev, hidden: false }));
  }
  youtubeDragRef.current = null;
}

useEffect(() => {
  supabase.auth.getSession().then(({ data }) => {
    setSession(data.session);
  });

  const { data: listener } = supabase.auth.onAuthStateChange(
    (_event, session) => {
      setSession(session);
    }
  );

  return () => listener.subscription.unsubscribe();
}, []);

useEffect(() => {
  authoritativeTogetherStateReadyRef.current = false;
  setRoomReady(false);

  if (!session?.user?.id) {
    roomControllerIdRef.current = null;
    setRoomControllerId(null);
    setRoomStatus('Sign in to join the room');
    return;
  }
  if (!ALLOWED_USER_IDS.includes(session.user.id)) {
    roomControllerIdRef.current = null;
    setRoomControllerId(null);
    setRoomStatus('Not authorized for this room');
    return;
  }
  if (!preferencesReadyForSession || playbackModeRef.current !== 'together') {
    roomControllerIdRef.current = null;
    setRoomControllerId(null);
    setRoomStatus(preferencesReadyForSession ? 'Personal playback' : 'Loading playback preferences...');
    return;
  }

  let active = true;
  let authoritativeStateObserved = false;

  const applyRoomState = (row) => {
    if (!row || !active || playbackModeRef.current !== 'together') return false;

    // The shared room row is authoritative. Track the sequence independently
    // from RPC acknowledgements so stale events and stale responses cannot
    // roll controller ownership backwards.
    const incomingSeq = Number(row.command_seq ?? 0);
    const transition = classifyRoomPlaybackRow({
      mode: playbackModeRef.current,
      incomingSeq,
      lastSeenSeq: lastRoomCommandSeqRef.current,
      lastAppliedPlaybackSeq: lastAppliedRoomPlaybackSeqRef.current,
      hasPendingLocalPlayback: roomPlaybackNeedsReconcileRef.current,
    });
    if (!transition.accept) return false;
    const shouldApplyPlayback = transition.applyPlayback;
    lastRoomCommandSeqRef.current = Math.max(lastRoomCommandSeqRef.current, incomingSeq);
    lastAuthoritativeRoomCommandSeqRef.current = Math.max(
      lastAuthoritativeRoomCommandSeqRef.current,
      incomingSeq
    );

    roomControllerIdRef.current = row.command_by || null;
    setRoomControllerId(roomControllerIdRef.current);
    authoritativeStateObserved = true;

    // Equal-sequence rows may refresh controller ownership after subscription,
    // but must not roll back a newer local playback action or replay a command.
    if (!shouldApplyPlayback) {
      setRoomStatus('Together room connected');
      return true;
    }
    const commandId = row.command_id || `${incomingSeq}-${row.updated_at || ''}`;
    applyRoomPlaybackState(row, incomingSeq, commandId);
    setRoomStatus('Together room connected');
    return true;
  };

  const refreshAuthoritativeRoomState = async () => {
    authoritativeStateObserved = false;
    authoritativeTogetherStateReadyRef.current = false;
    setRoomReady(false);
    const { data, error } = await supabase
      .from('pw_room')
      .select('*')
      .eq('id', ROOM_ID)
      .maybeSingle();

    if (!active) return;
    if (error) {
      console.error('Could not refresh PurpleWave room:', error.message);
      setRoomStatus('Room connection failed');
      return;
    }

    // Realtime is already subscribed. If an event delivered a newer sequence
    // while this SELECT was in flight, applyRoomState rejects the older row.
    if (data) applyRoomState(data);
    const hasAuthoritativeRoomState = authoritativeStateObserved;
    // The publish RPC only updates an existing room row. A successful empty
    // SELECT must therefore keep Together Mode closed until a later refresh
    // observes authoritative room state.
    authoritativeTogetherStateReadyRef.current = hasAuthoritativeRoomState;
    setRoomReady(hasAuthoritativeRoomState);
    setRoomStatus(
      hasAuthoritativeRoomState
        ? 'Together room connected'
        : 'Together room is unavailable (not provisioned)'
    );
    if (hasAuthoritativeRoomState && pendingRoomPlaybackRef.current) {
      void flushPendingRoomPlayback();
    }
  };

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
      if (status === 'SUBSCRIBED') {
        // Refresh after subscription so no command can slip between the
        // initial SELECT and realtime becoming active.
        void refreshAuthoritativeRoomState();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        authoritativeTogetherStateReadyRef.current = false;
        setRoomReady(false);
        setRoomStatus('Room connection failed');
      }
    });

  return () => {
    active = false;
    authoritativeTogetherStateReadyRef.current = false;
    supabase.removeChannel(channel);
  };
}, [session?.user?.id, playbackMode, preferencesReadyForSession]);
function makeRoomCommandId() {
  try { return window.crypto?.randomUUID?.() || `pw-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  catch { return `pw-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

async function publishRoomCommand(track, position, shouldPlay, commandType, localIntentSeq) {
  if (!session?.user?.id || playbackModeRef.current !== 'together' || !authoritativeTogetherStateReadyRef.current) return false;
  const commandId = makeRoomCommandId();
  const requestingUserId = session.user.id;
  const commandGeneration = roomCommandGenerationRef.current;
  const request = roomCommandQueueRef.current
    .catch(() => undefined)
    .then(() => {
      if (
        commandGeneration !== roomCommandGenerationRef.current ||
        requestingUserId !== sessionUserIdRef.current ||
        playbackModeRef.current !== 'together' ||
        !authoritativeTogetherStateReadyRef.current
      ) return { skipped: true };

      return supabase.rpc('pw_publish_room_command', {
        p_room_id: ROOM_ID,
        p_video_id: track?.id || null,
        p_position: Math.max(0, Number(position) || 0),
        p_is_playing: Boolean(shouldPlay),
        p_command_type: commandType,
        p_command_id: commandId,
      });
    });
  roomCommandQueueRef.current = request.then(() => undefined, () => undefined);
  const response = await request;
  if (response.skipped) {
    if (localIntentSeq === roomPlaybackIntentSeqRef.current) {
      roomPlaybackNeedsReconcileRef.current = true;
    }
    return false;
  }
  const { data, error } = response;
  if (error) {
    console.error(`Could not sync PurpleWave ${commandType}:`, error.message);
    setToast('Could not sync with Cuttu');
    if (localIntentSeq === roomPlaybackIntentSeqRef.current) {
      roomPlaybackNeedsReconcileRef.current = true;
    }
    return false;
  }
  const row = Array.isArray(data) ? data[0] : data;
  const responseSeq = Number(row?.command_seq);
  if (row && Number.isFinite(responseSeq)) {
    // An RPC can finish after a newer Realtime event. Its ownership is only
    // accepted if the acknowledgement is at least as new as every state we
    // have already observed.
    const isCurrentResponse = isCurrentRoomAcknowledgement(
      responseSeq,
      Math.max(lastRoomCommandSeqRef.current, lastAuthoritativeRoomCommandSeqRef.current)
    );
    if (isCurrentResponse) {
      lastRoomCommandSeqRef.current = responseSeq;
      if (playbackModeRef.current === 'together') {
        roomControllerIdRef.current = row.command_by || null;
        setRoomControllerId(roomControllerIdRef.current);
        const responseCommandId = row.command_id || commandId;
        if (
          localIntentSeq === roomPlaybackIntentSeqRef.current &&
          responseSeq > lastAppliedRoomPlaybackSeqRef.current
        ) {
          // A newer room event may have changed local playback while this RPC
          // was pending. Reconcile the accepted latest local intent from its row.
          applyRoomPlaybackState(row, responseSeq, responseCommandId);
        } else {
          // Remember the sequence so its Realtime echo cannot replay over a
          // newer local intent that is still pending.
          lastAppliedRoomPlaybackSeqRef.current = Math.max(
            lastAppliedRoomPlaybackSeqRef.current,
            responseSeq
          );
          roomPlaybackCommandRef.current = {
            videoId: row.current_video_id || track?.id || null,
            commandSeq: responseSeq,
            commandId: responseCommandId,
          };
        }
      }
    }
  }
  return Boolean(row);
}

async function flushPendingRoomPlayback() {
  const pending = pendingRoomPlaybackRef.current;
  if (!pending || !authoritativeTogetherStateReadyRef.current || playbackModeRef.current !== 'together') return;
  pendingRoomPlaybackRef.current = null;
  roomPlaybackNeedsReconcileRef.current = false;
  const published = await publishRoomCommand(
    pending.track, pending.position, pending.shouldPlay, pending.commandType, pending.localIntentSeq
  );
  if (
    !published &&
    !pendingRoomPlaybackRef.current &&
    pending.localIntentSeq === roomPlaybackIntentSeqRef.current &&
    playbackModeRef.current === 'together'
  ) {
    pendingRoomPlaybackRef.current = pending;
    roomPlaybackNeedsReconcileRef.current = true;
  }
}

async function publishRoomState(track, shouldPlay, commandType = 'playback') {
  if (!session?.user?.id) return;
  const mode = playbackModeRef.current;
  const position = track?.id === current?.id && youtubePlayerRef.current
    ? Number(youtubePlayerRef.current.getCurrentTime?.() || 0) : 0;
  if (mode === 'personal') {
    const { error } = await supabase.from('pw_personal_playback').upsert({
      user_id: session.user.id, current_video_id: track?.id || null,
      title: track?.title || null, artist: track?.artist || null,
      thumbnail: track?.thumbnail || (track?.id ? thumb(track.id) : null),
      playback_position: position, is_playing: Boolean(shouldPlay), updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) { console.error('Could not save personal playback:', error.message); setToast('Could not save personal playback'); }
    return;
  }
  if (mode !== 'together') return;
  const localIntentSeq = ++roomPlaybackIntentSeqRef.current;
  if (!roomReady || !authoritativeTogetherStateReadyRef.current) {
    pendingRoomPlaybackRef.current = { track, position, shouldPlay, commandType, localIntentSeq };
    roomPlaybackNeedsReconcileRef.current = true;
    return;
  }
  pendingRoomPlaybackRef.current = null;
  roomPlaybackNeedsReconcileRef.current = false;
  await publishRoomCommand(track, position, shouldPlay, commandType, localIntentSeq);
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
          setPlayerReady(true);
          setPlayerError('');
          event.target.setVolume(muted ? 0 : volume);
          // Load a preview only. Mobile browsers require a fresh tap to start audio.
          if (current?.id) event.target.cueVideoById({ videoId: current.id, startSeconds: Math.max(0, Number(playbackPosition) || 0) });
        },
        onStateChange: (event) => {
          if (event.data === window.YT.PlayerState.PLAYING) {
            setPlaying(true);
            setNeedsUserPlay(false);
            setPlayerError('');
          }
          if (event.data === window.YT.PlayerState.PAUSED) setPlaying(false);
          if (event.data === window.YT.PlayerState.ENDED) {
            setPlaying(false);
            handleTrackEndedRef.current?.(event.target);
          }
        },
        onError: (event) => {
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
    player.loadVideoById({ videoId: current.id, startSeconds });
    setNeedsUserPlay(true);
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
    if (player.getPlayerState?.() !== window.YT?.PlayerState?.PLAYING) setNeedsUserPlay(true);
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
};

const handleLogout = async () => {
  await supabase.auth.signOut();
};
// Load this account's private preferences and favourites from Supabase.
useEffect(() => {
  if (!session?.user?.id || !ALLOWED_USER_IDS.includes(session.user.id)) return;
  let cancelled = false;
  const loadAccountData = async () => {
    setPreferencesReady(false);
    setPreferencesUserId(null);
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
    setPreferencesUserId(session.user.id);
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
  const ok = await savePreferences({ playback_mode: mode });
  if (!ok) return;

  roomCommandGenerationRef.current += 1;
  pendingRoomPlaybackRef.current = null;
  roomPlaybackNeedsReconcileRef.current = false;
  // Close the Together gate synchronously before React commits the mode
  // change. Any ENDED callback during the transition must not publish a
  // Personal track into the shared room.
  playbackModeRef.current = mode;
  authoritativeTogetherStateReadyRef.current = false;
  if (mode === 'together') lastAppliedRoomPlaybackSeqRef.current = -1;
  setRoomReady(false);
  roomControllerIdRef.current = null;
  setRoomControllerId(null);
  setPlaybackMode(mode);

  if (mode === 'personal' && session?.user?.id) {
    const { data, error } = await supabase.from('pw_personal_playback').select('*').eq('user_id', session.user.id).maybeSingle();
    if (error) console.error('Could not load personal playback:', error.message);
    if (data?.current_video_id) {
      setCurrent({ id: data.current_video_id, title: data.title || 'Saved song', artist: data.artist || '', duration: 'YouTube', thumbnail: data.thumbnail || thumb(data.current_video_id) });
      setPlaybackPosition(Number(data.playback_position) || 0);
      setPlaying(Boolean(data.is_playing));
    } else {
      setPlaying(false);
      setPlaybackPosition(0);
    }
  }

  // Together Mode is loaded by the room effect only after Realtime subscribes;
  // it then refreshes the authoritative row before opening the advance gate.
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
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      if (e.code === 'ArrowRight') nextTrack();
      if (e.code === 'ArrowLeft') previousTrack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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
    setPlaybackPosition(0);
    setCurrent(track);
    setCurrentTime(0);
    setPlayerError('');
    setPlaying(true);
    // Start from the actual tap handler; this is important on iOS and Android.
    const player = youtubePlayerRef.current;
    if (playerReady && player && typeof player.loadVideoById === 'function') {
      lastLoadedVideoRef.current = track.id;
      player.loadVideoById({ videoId: track.id, startSeconds: 0 });
      setNeedsUserPlay(false);
    } else {
      setNeedsUserPlay(true);
    }
    publishRoomState(track, true, 'track');
    setQueue(prev => prev.length ? prev : tracks.filter(t => t.id !== track.id));
    setPlayerExpanded(false);
  }
  function togglePlay() {
    if (!current) return;
    const nextPlaying = !playing;
    const player = youtubePlayerRef.current;
    // Keep the command inside the real button click, not only in a React effect.
    if (nextPlaying) {
      if (playerReady && player) {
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
    if (!player || !current?.id) return;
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
    setCurrentTime(seconds);
    youtubePlayerRef.current?.seekTo?.(seconds, true);
  }

  async function publishSeekPosition(value) {
    const seconds = Math.max(0, Number(value) || 0);
    if (!session?.user?.id) return;
    const mode = playbackModeRef.current;
    if (mode === 'personal') {
      const { error } = await supabase.from('pw_personal_playback').upsert({ user_id: session.user.id, current_video_id: current?.id || null, title: current?.title || null, artist: current?.artist || null, thumbnail: current?.thumbnail || (current?.id ? thumb(current.id) : null), playback_position: seconds, is_playing: playing, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      if (error) console.error('Could not save personal seek position:', error.message);
      return;
    }
    if (mode !== 'together') return;
    const localIntentSeq = ++roomPlaybackIntentSeqRef.current;
    if (!roomReady || !authoritativeTogetherStateReadyRef.current) {
      pendingRoomPlaybackRef.current = {
        track: current, position: seconds, shouldPlay: playing,
        commandType: 'seek', localIntentSeq,
      };
      roomPlaybackNeedsReconcileRef.current = true;
      return;
    }
    pendingRoomPlaybackRef.current = null;
    roomPlaybackNeedsReconcileRef.current = false;
    await publishRoomCommand(current, seconds, playing, 'seek', localIntentSeq);
  }

  function nextTrack() {
    const source = queue.length ? queue : tracks;
    const index = source.findIndex(t => t.id === current?.id);
    const next = shuffle ? source[Math.floor(Math.random() * source.length)] : source[(index + 1 + source.length) % source.length];
    if (next) playTrack(next);
  }

  // In Together Mode, the account that issued the latest room command owns
  // the automatic end-of-track transition. Both players receive ENDED, but
  // only that controller advances, preventing two devices from racing to
  // publish different next tracks. Either member can take control by using
  // the normal playback controls, which publish a new room command.
  handleTrackEndedRef.current = (player) => {
    if (playbackModeRef.current !== 'together' || !session?.user?.id) return;
    if (!preferencesReadyForSession || !roomReady || !authoritativeTogetherStateReadyRef.current) return;
    if (roomControllerIdRef.current !== session.user.id) return;
    if (player?.getPlayerState && player.getPlayerState() !== window.YT?.PlayerState?.ENDED) return;

    // Bind de-duplication to the command and video that were loaded when this
    // ENDED event was observed, not mutable React state after nextTrack runs.
    const command = roomPlaybackCommandRef.current;
    const playerVideoId = player?.getVideoData?.().video_id;
    const endedVideoId = playerVideoId || command?.videoId;
    if (!command?.commandId || !command?.videoId || endedVideoId !== command.videoId) return;
    const endedTransitions = endedTransitionRef.current;
    if (!claimRoomEndedEvent(endedTransitions, {
      commandSeq: command.commandSeq,
      commandId: command.commandId,
      videoId: command.videoId,
    })) return;
    if (endedTransitions.size > 100) endedTransitions.delete(endedTransitions.values().next().value);
    nextTrack();
  };

  function previousTrack() {
    const source = queue.length ? queue : tracks;
    const index = source.findIndex(t => t.id === current?.id);
    playTrack(source[(index - 1 + source.length) % source.length] || tracks[0]);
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
  async function searchYouTube(e) {
    e?.preventDefault();
    const term = query.trim();
    if (!term) return;
    setActiveView('Search');
    setError('');
    if (!apiKey) {
      const local = tracks.filter(t => `${t.title} ${t.artist}`.toLowerCase().includes(term.toLowerCase()));
      setResults(local);
      setError('Add a YouTube Data API key to .env to search all of YouTube. Showing matching demo tracks for now.');
      return;
    }
    setSearching(true);
    try {
      const url = new URL('https://www.googleapis.com/youtube/v3/search');
      url.search = new URLSearchParams({ part: 'snippet', q: term, type: 'video', videoCategoryId: '10', maxResults: '12', key: apiKey }).toString();
      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'YouTube search failed.');
      setResults((data.items || []).map(item => ({
        id: item.id.videoId, title: item.snippet.title, artist: item.snippet.channelTitle,
        duration: 'YouTube', thumbnail: item.snippet.thumbnails?.high?.url
      })));
    } catch (err) { setError(err.message || 'Could not search YouTube.'); setResults([]); }
    finally { setSearching(false); }
  }

  const TrackRow = ({ track, index }) => (
    <div className={`track-row ${current?.id === track.id ? 'selected' : ''}`} key={track.id}>
      <div className="track-index" onClick={() => playTrack(track)}>{current?.id === track.id && playing ? <span className="playing-bars">▮▮</span> : index + 1}</div>
      <button className="track-art" onClick={() => playTrack(track)}><img src={track.thumbnail || thumb(track.id)} alt="" /></button>
      <button className="track-name" onClick={() => playTrack(track)}>
        <strong>{track.title}</strong><span>{track.artist}</span>
      </button>
      <span className="track-duration">{track.duration}</span>
      <button className={`icon-button like-button ${liked.some(t => t.id === track.id) ? 'liked' : ''}`} aria-label="Like song" onClick={() => toggleLike(track)}><Heart size={17} fill={liked.some(t => t.id === track.id) ? 'currentColor' : 'none'} /></button>
      <button className="icon-button" aria-label="Add to queue" onClick={() => addToQueue(track)}><MoreHorizontal size={19} /></button>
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
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
        <div className="brand"><div className="brand-mark"><Disc3 size={23}/></div><span>Purple<span>Wave</span></span><button className="mobile-close icon-button" onClick={() => setMobileNav(false)}><X/></button></div>
        <div className="side-label">MENU</div>
        <nav>
          {[['Home', Home], ['Explore', Compass], ['Search', Search], ['Your Library', Library]].map(([label, Icon]) =>
            <button key={label} className={`nav-link ${activeView === label ? 'active' : ''}`} onClick={() => { setActiveView(label); setMobileNav(false); }}><Icon size={19}/>{label}</button>
          )}
        </nav>
        <div className="side-label collection-label">YOUR COLLECTION</div>
        <nav>
          <button className={`nav-link ${activeView === 'Liked Songs' ? 'active' : ''}`} onClick={() => setActiveView('Liked Songs')}><Heart size={19}/>Liked Songs</button>
          <button className={`nav-link ${activeView === 'Recently Played' ? 'active' : ''}`} onClick={() => setActiveView('Recently Played')}><Clock3 size={19}/>Recently Played</button>
        </nav>
        <div className="playlist-heading"><span>PLAYLISTS</span><button className="icon-button" onClick={() => { const name = prompt('Name your playlist'); if (name?.trim()) setPlaylists(p => [...p, { id: crypto.randomUUID(), name: name.trim(), ids: [] }]); }}><Plus size={18}/></button></div>
        <nav className="playlist-nav">
          {playlists.map(p => <button className="nav-link" key={p.id} onClick={() => { setActiveView(`playlist:${p.id}`); setMobileNav(false); }}><ListMusic size={18}/>{p.name}</button>)}
        </nav>
        <div className="sidebar-bottom"><div className="sound-orb"><Headphones size={22}/></div><strong>Your sound, your space.</strong><span>Find your next favorite.</span></div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileNav(true)}><Menu/></button>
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
        </section>}

        <div className="content-scroll">
          {activeView === 'Home' || activeView === 'Explore' ? <>
            <section className="hero-card">
              <div className="hero-copy"><span className="eyebrow"><span className="pulse-dot"/> MADE FOR YOUR MOMENT</span><h1>Find your<br/><em>frequency.</em></h1><p>All the sounds you love, in one place. Press play and let the day unfold.</p><button className="primary-button" onClick={() => playTrack(tracks[0])}><Play size={17} fill="currentColor"/> Start listening</button></div>
              <div className="hero-visual"><div className="visual-ring ring-one"/><div className="visual-ring ring-two"/><div className="visual-disc"><Disc3 size={112} strokeWidth={1.1}/><span/></div><div className="floating-note note-one">♫</div><div className="floating-note note-two">♪</div><div className="visual-caption">SOUND ON <span>●</span></div></div>
            </section>
            <section className="section-block"><div className="section-heading"><div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Made for you</h2></div><button className="text-button" onClick={() => setActiveView('Your Library')}>See your library</button></div>
              <div className="album-grid">{tracks.slice(0, 4).map((t, i) => <button className="album-card" key={t.id} onClick={() => playTrack(t)}><div className="album-image"><img src={thumb(t.id)} alt=""/><span className="album-play"><Play size={20} fill="currentColor"/></span></div><strong>{t.title}</strong><span>{t.artist}</span></button>)}</div>
            </section>
            <section className="section-block"><div className="section-heading"><div><span className="eyebrow">A LITTLE MORE YOU</span><h2>Popular right now</h2></div></div><div className="track-list">{tracks.slice(4).map((t, i) => <TrackRow track={t} index={i + 4} key={t.id}/>)}</div></section>
          </> : activeView === 'Search' ? <section className="section-block page-section"><div className="section-heading"><div><span className="eyebrow">FIND YOUR NEXT FAVORITE</span><h2>Search results</h2></div></div>{error && <div className="notice"><Youtube size={17}/>{error}</div>}{searching ? <div className="empty-state">Searching YouTube...</div> : results.length ? <div className="track-list">{results.map((t, i) => <TrackRow track={t} index={i} key={t.id}/>)}</div> : <div className="empty-state"><Search size={32}/><strong>What do you want to hear?</strong><span>Search for a song, artist, or album above.</span></div>}</section> :
            <section className="section-block page-section"><div className="section-heading"><div><span className="eyebrow">YOUR MUSIC, YOUR WAY</span><h2>{activeView.startsWith('playlist:') ? playlists.find(p => `playlist:${p.id}` === activeView)?.name : activeView}</h2></div></div>
              {activeView.startsWith('playlist:') ? (() => { const p = playlists.find(x => `playlist:${x.id}` === activeView); const items = p?.ids.map(id => [...tracks, ...liked, ...recent].find(t => t.id === id)).filter(Boolean) || []; return items.length ? <div className="track-list">{items.map((t,i)=><TrackRow track={t} index={i} key={t.id}/>)}</div> : <div className="empty-state"><ListMusic size={32}/><strong>This playlist is ready for a soundtrack.</strong><span>Add songs to it from the queue menu.</span></div>; })() :
              visibleTracks.length ? <div className="track-list">{visibleTracks.map((t,i)=><TrackRow track={t} index={i} key={t.id}/>)}</div> : <div className="empty-state"><Music2 size={32}/><strong>Nothing here just yet.</strong><span>Play a song or save one to build your collection.</span></div>}
            </section>}
          <footer>Made for listening <span>✦</span> PurpleWave</footer>
        </div>
      </main>

      {queueOpen && <div className="queue-panel"><div className="queue-header"><strong>Up next</strong><button className="icon-button" onClick={() => setQueueOpen(false)}><X/></button></div><div className="now-playing-label">NOW PLAYING</div>{current && <div className="queue-current"><img src={thumb(current.id)} alt=""/><div><strong>{current.title}</strong><span>{current.artist}</span></div></div>}<div className="now-playing-label">NEXT IN QUEUE</div>{queue.map(t=><button className="queue-item" key={t.id} onClick={() => playTrack(t)}><img src={thumb(t.id)} alt=""/><span>{t.title}<small>{t.artist}</small></span><Play size={15}/></button>)}</div>}

      <section
        ref={youtubeDockRef}
        className={`youtube-player-panel ${videoDisplayMode} ${youtubeDock.hidden ? `dock-hidden dock-hidden-${youtubeDock.side}` : ''}`}
        aria-label="YouTube player"
        style={youtubeDock.left !== null && youtubeDock.top !== null ? { left: `${youtubeDock.left}px`, top: `${youtubeDock.top}px`, right: 'auto', bottom: 'auto' } : undefined}
        onPointerMove={moveYoutubeDock}
        onPointerUp={endYoutubeDockDrag}
        onPointerCancel={endYoutubeDockDrag}
      >
        <button
          type="button"
          className={`youtube-dock-handle ${youtubeDock.hidden ? 'is-edge-handle' : ''}`}
          aria-label={youtubeDock.hidden ? 'Bring YouTube player back' : 'Drag YouTube player'}
          title={youtubeDock.hidden ? 'Drag to bring player back' : 'Drag to move player'}
          onPointerDown={beginYoutubeDockDrag}
          onClick={() => { if (youtubeDock.hidden) setYoutubeDock(prev => ({ ...prev, hidden: false })); }}
        >
          <span />
        </button>
        <div className="youtube-player-heading">
          <span>{videoDisplayMode === 'compact' ? 'COMPACT PLAYER' : 'WATCH VIDEO'}</span>
          <div className="youtube-view-switch">
            <button className={videoDisplayMode === 'compact' ? 'active' : ''} onClick={() => setVideoDisplayMode('compact')}>Compact</button>
            <button className={videoDisplayMode === 'watch' ? 'active' : ''} onClick={() => setVideoDisplayMode('watch')}>Watch video</button>
          </div>
        </div>
        <div className="youtube-embed" aria-label="Official YouTube video player"><div ref={playerRef} id="purplewave-youtube-player" /></div>
        {playerError && <div className="youtube-player-message error" role="status">
          <span>{playerError}</span>
          {current?.id && <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(current.id)}`} target="_blank" rel="noreferrer">Open in YouTube</a>}
        </div>}
        {!playerError && needsUserPlay && playing && <div className="youtube-player-message" role="status">
          <span>Tap to start playback on this device.</span>
          <button onClick={startRemotePlayback}>Tap to play</button>
        </div>}
      </section>

      <div className={`player-bar ${playerExpanded ? 'expanded' : ''}`}>
        <div className="player-track" onClick={() => setPlayerExpanded(v => !v)}><img src={current ? thumb(current.id) : ''} alt=""/><div><strong>{current?.title || 'Choose a track'}</strong><span>{current?.artist || 'Your music is waiting'}</span></div><button className={`icon-button like-button ${liked.some(t => t.id === current?.id) ? 'liked' : ''}`} onClick={e => { e.stopPropagation(); current && toggleLike(current); }}><Heart size={18} fill={liked.some(t => t.id === current?.id) ? 'currentColor' : 'none'}/></button></div>
        <div className="player-controls"><div className="control-buttons"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} onClick={() => setShuffle(v => !v)}><Shuffle size={16}/></button><button className="icon-button" onClick={previousTrack}><SkipBack size={19} fill="currentColor"/></button><button className="play-button" onClick={togglePlay}>{playing ? <Pause size={19} fill="currentColor"/> : <Play size={19} fill="currentColor"/>}</button><button className="icon-button" onClick={nextTrack}><SkipForward size={19} fill="currentColor"/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} onClick={() => setRepeat(v => !v)}><Repeat size={16}/></button></div><div className="progress-line"><span>{formatTime(currentTime)}</span><input className="seek-slider" aria-label="Seek song" type="range" min="0" max={Math.max(1, trackDuration || parseDuration(current?.duration) || 1)} step="1" value={Math.min(currentTime, Math.max(1, trackDuration || parseDuration(current?.duration) || 1))} onChange={e => seekToPosition(e.target.value)} onPointerUp={e => publishSeekPosition(e.currentTarget.value)} /><span>{formatTime(trackDuration || parseDuration(current?.duration))}</span></div></div>
        <div className="player-extras"><button className={`icon-button ${queueOpen ? 'control-active' : ''}`} onClick={() => setQueueOpen(v => !v)}><ListMusic size={19}/></button><button className="icon-button" onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/><span className="youtube-mark"><Youtube size={18}/></span></div>
      </div>

      {playerExpanded && <div className="mobile-player-overlay">
        <button className="icon-button close-expanded" onClick={() => setPlayerExpanded(false)}><X/></button>
        <span className="eyebrow">NOW PLAYING</span>
        <img className="expanded-art" src={current ? thumb(current.id) : ''} alt=""/>
        <h2>{current?.title}</h2><p>{current?.artist}</p>
        <div className="expanded-progress"><span>{formatTime(currentTime)}</span><input className="seek-slider" aria-label="Seek song" type="range" min="0" max={Math.max(1, trackDuration || parseDuration(current?.duration) || 1)} step="1" value={Math.min(currentTime, Math.max(1, trackDuration || parseDuration(current?.duration) || 1))} onChange={e => seekToPosition(e.target.value)} onPointerUp={e => publishSeekPosition(e.currentTarget.value)}/><span>{formatTime(trackDuration || parseDuration(current?.duration))}</span></div>
        <div className="expanded-controls"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} onClick={() => setShuffle(v => !v)}><Shuffle/></button><button className="icon-button" onClick={previousTrack}><SkipBack/></button><button className="play-button" onClick={togglePlay}>{playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button><button className="icon-button" onClick={nextTrack}><SkipForward/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} onClick={() => setRepeat(v => !v)}><Repeat/></button></div>
        <div className="expanded-volume"><Volume2 size={17}/><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/></div>
        <p className="embed-note">Use the visible YouTube player panel to watch the video or keep it compact.</p>
      </div>}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

export default App;

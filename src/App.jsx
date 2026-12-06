import React, { useEffect, useMemo, useRef, useState } from 'react';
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

const thumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const readStore = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};

function App() {
  const [tracks] = useState(demoTracks);
  const [current, setCurrent] = useState(demoTracks[0]);
  const [playing, setPlaying] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [liked, setLiked] = useState(() => readStore('pw-liked', []));
  const [recent, setRecent] = useState(() => readStore('pw-recent', []));
  const [playlists, setPlaylists] = useState(() => readStore('pw-playlists', [{ id: 'mix', name: 'My Playlist', ids: [] }]));
  const [activeView, setActiveView] = useState('Home');
  const [queueOpen, setQueueOpen] = useState(false);
  const [queue, setQueue] = useState([]);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(70);
  const [mobileNav, setMobileNav] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [toast, setToast] = useState('');
  const playerRef = useRef(null);
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY;

  useEffect(() => localStorage.setItem('pw-liked', JSON.stringify(liked)), [liked]);
  useEffect(() => localStorage.setItem('pw-recent', JSON.stringify(recent)), [recent]);
  useEffect(() => localStorage.setItem('pw-playlists', JSON.stringify(playlists)), [playlists]);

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
    setCurrent(track);
    setPlaying(true);
    setQueue(prev => prev.length ? prev : tracks.filter(t => t.id !== track.id));
    setPlayerExpanded(false);
  }
  function togglePlay() {
    if (!current) return;
    setPlaying(p => !p);
  }
  function nextTrack() {
    const source = queue.length ? queue : tracks;
    const index = source.findIndex(t => t.id === current?.id);
    const next = shuffle ? source[Math.floor(Math.random() * source.length)] : source[(index + 1 + source.length) % source.length];
    if (next) playTrack(next);
  }
  function previousTrack() {
    const source = queue.length ? queue : tracks;
    const index = source.findIndex(t => t.id === current?.id);
    playTrack(source[(index - 1 + source.length) % source.length] || tracks[0]);
  }
  function toggleLike(track) {
    setLiked(prev => prev.some(t => t.id === track.id) ? prev.filter(t => t.id !== track.id) : [track, ...prev]);
    setToast(liked.some(t => t.id === track.id) ? 'Removed from Liked Songs' : 'Added to Liked Songs');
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
          <div className="avatar">PW</div>
        </header>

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

      <div className={`player-bar ${playerExpanded ? 'expanded' : ''}`}>
        <div className="player-track" onClick={() => setPlayerExpanded(v => !v)}><img src={current ? thumb(current.id) : ''} alt=""/><div><strong>{current?.title || 'Choose a track'}</strong><span>{current?.artist || 'Your music is waiting'}</span></div><button className={`icon-button like-button ${liked.some(t => t.id === current?.id) ? 'liked' : ''}`} onClick={e => { e.stopPropagation(); current && toggleLike(current); }}><Heart size={18} fill={liked.some(t => t.id === current?.id) ? 'currentColor' : 'none'}/></button></div>
        <div className="player-controls"><div className="control-buttons"><button className={`icon-button ${shuffle ? 'control-active' : ''}`} onClick={() => setShuffle(v => !v)}><Shuffle size={16}/></button><button className="icon-button" onClick={previousTrack}><SkipBack size={19} fill="currentColor"/></button><button className="play-button" onClick={togglePlay}>{playing ? <Pause size={19} fill="currentColor"/> : <Play size={19} fill="currentColor"/>}</button><button className="icon-button" onClick={nextTrack}><SkipForward size={19} fill="currentColor"/></button><button className={`icon-button ${repeat ? 'control-active' : ''}`} onClick={() => setRepeat(v => !v)}><Repeat size={16}/></button></div><div className="progress-line"><span>0:00</span><div className="progress-track"><i/></div><span>{current?.duration || '0:00'}</span></div></div>
        <div className="player-extras"><button className={`icon-button ${queueOpen ? 'control-active' : ''}`} onClick={() => setQueueOpen(v => !v)}><ListMusic size={19}/></button><button className="icon-button" onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button><input aria-label="Volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }}/><span className="youtube-mark"><Youtube size={18}/></span></div>
      </div>

      {playerExpanded && <div className="mobile-player-overlay"><button className="icon-button close-expanded" onClick={() => setPlayerExpanded(false)}><X/></button><span className="eyebrow">NOW PLAYING</span><img className="expanded-art" src={current ? thumb(current.id) : ''} alt=""/><h2>{current?.title}</h2><p>{current?.artist}</p><div className="expanded-controls"><button className="icon-button" onClick={previousTrack}><SkipBack/></button><button className="play-button" onClick={togglePlay}>{playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button><button className="icon-button" onClick={nextTrack}><SkipForward/></button></div><p className="embed-note">Playback opens in the embedded YouTube player area below.</p></div>}
      <div className="youtube-embed" aria-label="YouTube playback"><iframe ref={playerRef} title="YouTube music player" src={`https://www.youtube-nocookie.com/embed/${current?.id || demoTracks[0].id}?autoplay=${playing ? 1 : 0}&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`} allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

export default App;
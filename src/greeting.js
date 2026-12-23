// Home greeting: the signed-in account's own name, a quote picked once per sign-in or page load, and
// the Together Mode greeting shown only while the room partner is verified present.

// Names: only the display_name the account saved for itself (Settings → Your name). Nothing else in
// the auth data is a name: the email is never shown as one, so text that looks like an email is refused.
export const MAX_NAME_LENGTH = 40;
export function cleanDisplayName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > MAX_NAME_LENGTH || name.includes('@')) return null;
  return name;
}
export const displayNameFor = user => cleanDisplayName(user?.user_metadata?.display_name);

export const timeGreeting = (hour = new Date().getHours()) =>
  hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

// Partner nicknames, display only: never used to identify anyone, check access or match accounts.
export const PARTNER_NICKNAMES = Object.freeze(['Cuttu', 'Meghudii']);
// The room whose partner is called by a nickname. Any other room shows the partner's own name.
export const NICKNAME_ROOM_ID = 'purplewave-private';
export const pickNickname = (random = Math.random) => PARTNER_NICKNAMES[Math.floor(random() * PARTNER_NICKNAMES.length) % PARTNER_NICKNAMES.length];

// The partner as Realtime Presence reports them on the room's private channel, or null. Presence keys
// are account IDs; only the other member of this room counts, never this account on another device.
// An entry marked personal comes from Personal Mode: it shares activity, but is not listening together.
export function partnerFromPresence(state, { selfId, memberIds }) {
  for (const [key, entries] of Object.entries(state || {})) {
    const metas = (entries || []).filter(meta => !meta?.personal);
    if (key === selfId || !memberIds.includes(key) || !metas.length) continue;
    return { id: key, name: cleanDisplayName(metas[metas.length - 1]?.name) };
  }
  return null;
}

// What the partner shares of their listening, from the same channel: null when they share nothing, song
// null when they share but are not listening. Being in the room is not sharing; the entry must say so.
export function activityFromPresence(state, { selfId, memberIds }) {
  for (const [key, entries] of Object.entries(state || {})) {
    const metas = (entries || []).filter(meta => meta?.sharing === true);
    if (key === selfId || !memberIds.includes(key) || !metas.length) continue;
    return { name: cleanDisplayName(metas[metas.length - 1].name), song: metas.map(meta => cleanSong(meta.song)).filter(Boolean).pop() || null };
  }
  return null;
}
// The only details of a song that are shared. Used on both sides, so nothing else is sent or shown.
export function cleanSong(song) {
  const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const title = text(song?.title, 200);
  return /^[\w-]{11}$/.test(song?.id) && title ? { id: song.id, title, artist: text(song.artist, 100) } : null;
}

// Original quotes written for PurpleWave (no song lyrics). Picked once per sign-in or page load.
export const QUOTE_CATEGORIES = Object.freeze(['romantic', 'thoughtful', 'music-and-memories', 'long-distance', 'playful', 'peaceful']);
const q = (category, ...texts) => texts.map(text => ({ category, text }));
export const QUOTES = Object.freeze([
  ...q('romantic',
    'Some people feel like a favourite song: you know every note and still lean in.',
    'Of all the playlists I could make, the best one has your laugh between the tracks.',
    'You are the harmony I did not know my melody was missing.',
    'I would press repeat on any ordinary day, as long as it had you in it.',
    'Loving you is the quiet part of the song that makes the chorus land.',
    'My heart keeps time a little differently when you are near.',
    'You turned my everyday noise into something worth listening to.',
    'Every love song finally makes sense, and it is your fault.',
    'Two hearts, one volume knob, endless arguments about the next track.',
    'You are my favourite place to let a song end.',
    'Some days you are the song. Other days you are the reason I can hear it.'),
  ...q('thoughtful',
    'Listen closely: the pauses say as much as the notes.',
    'A good song does not rush to its point, and neither should a good day.',
    'Sometimes the bravest thing is turning the volume down and hearing yourself think.',
    'You do not have to know the whole song to enjoy the verse you are in.',
    'The best rhythms are the ones you return to, not the ones you chase.',
    'Every song started as a silence someone decided to fill.',
    'Not every moment needs a soundtrack, but the right one can change how you remember it.',
    'Growth is learning a new key without forgetting the old melody.',
    'Give today a slow first verse. It might be building to something.',
    'Quiet is not empty. It is a song waiting for its first note.',
    'What you choose to listen to says a lot about what you are ready to feel.'),
  ...q('music-and-memories',
    'Some songs are time machines with very good speakers.',
    'Three notes in and suddenly it is that summer again.',
    'Memories hum along long after the music stops.',
    'A playlist is a diary that only plays out loud.',
    'Every scratched record holds a story of being loved too much.',
    'The song you skipped years ago might be the one you need tonight.',
    'Old songs never really leave. They just wait for the right evening.',
    'Today is a good day to make a song mean something new.',
    'Some tracks are bookmarks for the people we used to be.',
    'The best memories have a beat you can still tap your foot to.',
    'Hit play on the old favourites. They remember you, too.'),
  ...q('long-distance',
    'Miles apart, same song, same moment: that is a kind of closeness.',
    'Distance is just the space between the first note and the second.',
    'Press play together and the map gets a little smaller.',
    'Different time zones, one shared chorus.',
    'Your headphones and mine, playing the same thing, is a whole conversation.',
    'Even far away, you are only one song away.',
    'Some evenings the playlist is the closest thing to a hug.',
    'Every shared song is a postcard that arrives instantly.',
    'Count the days if you must, but count the songs too. They go faster.',
    'Far is just a word when the music lines up.',
    'Somewhere out there, someone is humming along with you.'),
  ...q('playful',
    'Warning: the next song may cause spontaneous kitchen dancing.',
    'Our relationship status: arguing over who controls the queue.',
    'Life is short. Skip the songs you do not love.',
    'Proof of love: letting someone else pick the road-trip playlist.',
    'Volume up, worries down, snacks within reach.',
    'Air guitar counts as cardio. Probably.',
    'This app runs on music and a small but steady supply of chaos.',
    'Today’s forecast: a high chance of humming the same song all day.',
    'Shuffle is just music’s way of keeping you humble.',
    'You bring the snacks, I will bring the playlist.',
    'Rule one of the queue: no skipping the other person’s favourite.'),
  ...q('peaceful',
    'Breathe in, hit play, let the rest wait a little.',
    'Soft music, slow evening, nowhere else to be.',
    'Let the song carry what you do not have to.',
    'There is room to rest in a quiet melody.',
    'Turn it down low and let the day settle.',
    'Some songs feel like a blanket fresh from the dryer.',
    'You are allowed to just listen. That is enough for now.',
    'A calm track and a warm drink fix more than you would think.',
    'Close your eyes for one song. The world will keep.',
    'Gentle music for a gentle heart, tonight and always.',
    'Peace sounds a lot like your favourite song at a low volume.'),
].map((quote, index) => Object.freeze({ id: index, ...quote })));

// A random quote that is not the one shown last time, where there is another to choose.
export function pickQuote({ previousId = null, random = Math.random } = {}) {
  const pool = QUOTES.filter(quote => quote.id !== previousId);
  return pool[Math.floor(random() * pool.length) % pool.length];
}

// The last quote shown on this device: just its number, nothing personal.
const LAST_QUOTE_KEY = 'pw-last-quote-id';
export function pickFreshQuote(storage = globalThis.localStorage, random = Math.random) {
  let previousId = null;
  try { const saved = Number.parseInt(storage?.getItem(LAST_QUOTE_KEY), 10); previousId = Number.isInteger(saved) ? saved : null; } catch {}
  const quote = pickQuote({ previousId, random });
  try { storage?.setItem(LAST_QUOTE_KEY, String(quote.id)); } catch {}
  return quote;
}

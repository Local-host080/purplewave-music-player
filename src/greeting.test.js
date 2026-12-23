import test from 'node:test';
import assert from 'node:assert/strict';
import { QUOTES, QUOTE_CATEGORIES, pickQuote, pickFreshQuote, cleanDisplayName, displayNameFor, PARTNER_NICKNAMES, pickNickname, partnerFromPresence, activityFromPresence, cleanSong, timeGreeting } from './greeting.js';

test('there are at least 60 quotes, each in a known category, with unique ids and text', () => {
  assert.ok(QUOTES.length >= 60, `${QUOTES.length} quotes`);
  assert.equal(new Set(QUOTES.map(q => q.id)).size, QUOTES.length);
  assert.equal(new Set(QUOTES.map(q => q.text)).size, QUOTES.length);
  for (const q of QUOTES) {
    assert.ok(QUOTE_CATEGORIES.includes(q.category), q.category);
    assert.ok(q.text.length > 10 && q.text.length < 140, q.text);
  }
});

test('every category is represented, and not every quote is romantic', () => {
  for (const category of ['romantic', 'thoughtful', 'music-and-memories', 'long-distance', 'playful', 'peaceful']) {
    assert.ok(QUOTES.filter(q => q.category === category).length >= 8, category);
  }
  assert.ok(QUOTES.filter(q => q.category === 'romantic').length < QUOTES.length / 3);
});

test('a quote never repeats the previous one', () => {
  for (const previous of QUOTES) {
    for (const r of [0, 0.5, 0.999999]) assert.notEqual(pickQuote({ previousId: previous.id, random: () => r }).id, previous.id);
  }
});

test('each new session picks a fresh quote, remembered only by its number', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let previous = null;
  for (let i = 0; i < 50; i++) {
    const quote = pickFreshQuote(storage, () => 0); // the same random draw every time
    assert.notEqual(quote.id, previous);
    assert.equal(storage.getItem('pw-last-quote-id'), String(quote.id));
    previous = quote.id;
  }
});

test('display names come only from display_name, and never look like an email', () => {
  assert.equal(displayNameFor({ email: 'meghu@example.com', user_metadata: { display_name: '  Meghana  ' } }), 'Meghana');
  assert.equal(displayNameFor({ email: 'meghu@example.com', user_metadata: { email_verified: true } }), null);
  assert.equal(displayNameFor({ email: 'meghu@example.com' }), null);
  assert.equal(displayNameFor({ user_metadata: { display_name: 'meghu@example.com' } }), null);
  assert.equal(displayNameFor({ user_metadata: { full_name: 'Not Used', name: 'Not Used' } }), null);
  assert.equal(cleanDisplayName('x'.repeat(41)), null);
  assert.equal(cleanDisplayName('   '), null);
  assert.equal(cleanDisplayName('Ana   Maria'), 'Ana Maria');
});

test('the partner nickname is always Cuttu or Meghudii, and both can be chosen', () => {
  assert.deepEqual([...PARTNER_NICKNAMES], ['Cuttu', 'Meghudii']);
  const seen = new Set();
  for (const r of [0, 0.25, 0.49, 0.5, 0.75, 0.999999]) {
    const nickname = pickNickname(() => r);
    assert.ok(PARTNER_NICKNAMES.includes(nickname));
    seen.add(nickname);
  }
  assert.equal(seen.size, 2);
});

test('only the other room member in Presence counts as the partner', () => {
  const opts = { selfId: 'me', memberIds: ['partner'] };
  assert.equal(partnerFromPresence({}, opts), null);
  assert.equal(partnerFromPresence(null, opts), null);
  assert.equal(partnerFromPresence({ me: [{ name: 'Me on my phone' }] }, opts), null);
  assert.equal(partnerFromPresence({ stranger: [{ name: 'Someone' }] }, opts), null);
  assert.equal(partnerFromPresence({ partner: [] }, opts), null);
  assert.deepEqual(partnerFromPresence({ partner: [{ name: 'Asha' }] }, opts), { id: 'partner', name: 'Asha' });
  assert.deepEqual(partnerFromPresence({ partner: [{ name: 'asha@example.com' }] }, opts), { id: 'partner', name: null });
});

test('the time-of-day greeting', () => {
  assert.equal(timeGreeting(3), 'Good evening');
  assert.equal(timeGreeting(9), 'Good morning');
  assert.equal(timeGreeting(14), 'Good afternoon');
  assert.equal(timeGreeting(21), 'Good evening');
});

test('a partner sharing from Personal Mode is not listening together', () => {
  const opts = { selfId: 'me', memberIds: ['partner'] };
  assert.equal(partnerFromPresence({ partner: [{ name: 'Asha', personal: true, sharing: true }] }, opts), null);
  assert.deepEqual(partnerFromPresence({ partner: [{ name: 'Asha' }, { name: 'Asha', personal: true }] }, opts), { id: 'partner', name: 'Asha' });
});

test('activity is reported only for the room partner, and only when the entry says it is shared', () => {
  const opts = { selfId: 'me', memberIds: ['partner'] };
  const song = { id: 'JGwWNGJdvx8', title: 'Shape of You', artist: 'Ed Sheeran' };
  for (const state of [null, {}, { partner: [] }, { partner: [{ name: 'Asha' }] }, { partner: [{ name: 'Asha', song }] }, { partner: [{ sharing: 'true', song }] },
    { me: [{ sharing: true, song }] }, { stranger: [{ sharing: true, song }] }]) assert.equal(activityFromPresence(state, opts), null, JSON.stringify(state));
  assert.deepEqual(activityFromPresence({ partner: [{ name: 'Asha', sharing: true, song }] }, opts), { name: 'Asha', song });
  assert.deepEqual(activityFromPresence({ partner: [{ name: 'Asha', sharing: true }] }, opts), { name: 'Asha', song: null });
  // Two devices: the one that is playing counts.
  assert.deepEqual(activityFromPresence({ partner: [{ sharing: true, song }, { sharing: true }] }, opts).song, song);
});

test('only the id, title and artist of a song pass, with sane lengths', () => {
  assert.deepEqual(cleanSong({ id: 'JGwWNGJdvx8', title: ' Shape  of You ', artist: 'Ed Sheeran', playedAt: 'x', thumbnail: 'https://evil.example/x' }), { id: 'JGwWNGJdvx8', title: 'Shape of You', artist: 'Ed Sheeran' });
  for (const bad of [null, {}, { id: 'JGwWNGJdvx8' }, { id: '../../evil', title: 'x' }, { id: 'JGwWNGJdvx8', title: { a: 1 } }]) assert.equal(cleanSong(bad), null);
  assert.equal(cleanSong({ id: 'JGwWNGJdvx8', title: 'x'.repeat(5000) }).title.length, 200);
});

// Runs the real server code against SQLite, with Google and AeroDataBox faked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    run: async () => db.prepare(sql).run(...args),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: sql => statement(sql), batch: async list => Promise.all(list.map(s => s.run())), raw: db };
}

const ORIGIN = 'https://flights.test';
const env = { DB: d1(), GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', AERODATABOX_KEY: 'key',
  LOOKUPS_PER_DAY: '3', ASSETS: { fetch: async () => new Response('static') } };
const send = (path, { method = 'GET', cookie = '', body, origin = ORIGIN } = {}) => worker.fetch(new Request(ORIGIN + path, {
  method, headers: { cookie, origin, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), env);

const jwt = claims => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const claims = sub => ({ sub, aud: 'client', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600,
  email: `${sub}@example.com`, email_verified: true, name: 'Aoife Ní Bhriain' });
const flightReply = [{ number: 'EI 154', status: 'Arrived', airline: { name: 'Aer Lingus' }, aircraft: { model: 'Airbus A320', reg: 'EI-DEO' },
  departure: { airport: { iata: 'DUB', municipalityName: 'Dublin', countryCode: 'IE', location: { lat: 53.42, lon: -6.27 } },
    scheduledTime: { utc: '2026-03-05 06:00Z', local: '2026-03-05 06:00+00:00' } },
  arrival: { airport: { iata: 'LHR', municipalityName: 'London', countryCode: 'GB', location: { lat: 51.47, lon: -0.45 } },
    scheduledTime: { utc: '2026-03-05 07:20Z', local: '2026-03-05 07:20+00:00' } } }];

let claim = claims('one');
let upstream = () => new Response(JSON.stringify(flightReply));
let asked;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://oauth2.googleapis.com')) return new Response(JSON.stringify({ id_token: jwt(claim) }));
  asked = { url: String(url), headers: init.headers };
  return upstream();
};

async function signIn(who) {
  claim = claims(who);
  const start = await send('/auth/login');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const done = await send(`/auth/callback?code=c&state=${state}`, { cookie: `fl_state=${state}` });
  assert.equal(done.headers.get('location'), '/');
  return done.headers.getSetCookie()[0].split(';')[0];
}

let me, other, added;

test('signed out requests are refused', async () => assert.equal((await send('/api/me')).status, 401));

test('a forged state is refused', async () => {
  const res = await send('/auth/callback?code=c&state=abc', { cookie: 'fl_state=different' });
  assert.equal(res.headers.get('location'), '/?signin=failed');
});

test('a token meant for another app is refused', async () => {
  claim = { ...claims('one'), aud: 'someone-else' };
  const res = await send('/auth/callback?code=c&state=s', { cookie: 'fl_state=s' });
  assert.equal(res.headers.get('location'), '/?signin=failed');
});

test('the email allow list is enforced', async () => {
  env.ALLOWED_EMAILS = 'only@example.com';
  claim = claims('one');
  const res = await send('/auth/callback?code=c&state=s', { cookie: 'fl_state=s' });
  assert.equal(res.headers.get('location'), '/?signin=notallowed');
  delete env.ALLOWED_EMAILS;
});

test('sign in keeps accented names and gives a session', async () => {
  me = await signIn('one');
  other = await signIn('two');
  const data = await (await send('/api/me', { cookie: me })).json();
  assert.equal(data.user.name, 'Aoife Ní Bhriain');
});

test('requests from another website are refused', async () => {
  const res = await send('/api/lookup', { method: 'POST', cookie: me, origin: 'https://evil.test', body: {} });
  assert.equal(res.status, 403);
});

test('lookup asks by departure date and reads the reply', async () => {
  const res = await send('/api/lookup', { method: 'POST', cookie: me, body: { number: 'ei 154', date: '2026-03-05' } });
  const { candidates } = await res.json();
  assert.match(asked.url, /\/flights\/number\/EI154\/2026-03-05\?dateLocalRole=Departure$/);
  assert.equal(asked.headers['X-RapidAPI-Key'], 'key');
  assert.equal(candidates[0].depUtc, '2026-03-05T06:00:00.000Z');
  assert.equal(candidates[0].from.cc, 'IE');
});

test('nothing found, out of range, and the daily limit', async () => {
  upstream = () => new Response(null, { status: 204 });
  const body = { number: 'EI154', date: '2026-03-05' };
  assert.deepEqual((await (await send('/api/lookup', { method: 'POST', cookie: me, body })).json()).candidates, []);
  upstream = () => new Response('{}', { status: 400 });
  assert.equal((await send('/api/lookup', { method: 'POST', cookie: me, body })).status, 422);
  assert.equal((await send('/api/lookup', { method: 'POST', cookie: me, body })).status, 429);
});

const leg = (number, a, b, date = '2026-03-05') => ({ number, date, source: 'manual',
  from: { iata: a[0], city: a[0], cc: a[1], lat: a[2], lon: a[3] }, to: { iata: b[0], city: b[0], cc: b[1], lat: b[2], lon: b[3] } });
const DUB = ['DUB', 'IE', 53.42, -6.27], LHR = ['LHR', 'GB', 51.47, -0.45], JFK = ['JFK', 'US', 40.64, -73.78];
const add = (flight, cookie = me) => send('/api/flights', { method: 'POST', cookie, body: { flight } });

test('adding works, works out the distance, and blocks duplicates', async () => {
  const first = await (await add(leg('EI154', DUB, LHR))).json();
  const second = await (await add(leg('BA117', LHR, JFK))).json();
  assert.ok(first.flight.km > 440 && first.flight.km < 460);
  assert.equal((await add(leg('EI154', DUB, LHR))).status, 409);
  assert.equal((await add({ number: 'X', date: '2026-02-31' })).status, 400);
  added = [first.flight.id, second.flight.id];
});

test('one person cannot see, join or delete another\u2019s flights', async () => {
  assert.deepEqual((await (await send('/api/me', { cookie: other })).json()).flights, []);
  assert.equal((await send('/api/journeys', { method: 'POST', cookie: other, body: { flightIds: added } })).status, 400);
  await send(`/api/flights/${added[0]}`, { method: 'DELETE', cookie: other });
  assert.equal((await (await send('/api/me', { cookie: me })).json()).flights.length, 2);
});

test('connect, split, connect again, then delete a leg', async () => {
  const joined = await (await send('/api/journeys', { method: 'POST', cookie: me, body: { flightIds: added } })).json();
  const id = joined.flights[0].journeyId;
  assert.ok(id && joined.flights.every(f => f.journeyId === id));
  const split = await (await send(`/api/journeys/${id}`, { method: 'DELETE', cookie: me })).json();
  assert.ok(split.flights.every(f => !f.journeyId));
  await send('/api/journeys', { method: 'POST', cookie: me, body: { flightIds: added } });
  await send(`/api/flights/${added[0]}`, { method: 'DELETE', cookie: me });
  const left = (await (await send('/api/me', { cookie: me })).json()).flights;
  assert.equal(left.length, 1);
  assert.equal(left[0].journeyId, null);
});

test('settings are saved, and deleting the account removes everything', async () => {
  await send('/api/settings', { method: 'PUT', cookie: me, body: { miles: true, home: { iata: 'DUB', city: 'Dublin', name: 'Dublin', cc: 'IE', lat: 53.4, lon: -6.2 } } });
  const data = await (await send('/api/me', { cookie: me })).json();
  assert.equal(data.user.home.iata, 'DUB');
  assert.equal(data.user.miles, true);
  await send('/api/account', { method: 'DELETE', cookie: me });
  assert.equal((await send('/api/me', { cookie: me })).status, 401);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM flights").get().n, 0);
});

const password = (path, email, pass, origin) => send(path, { method: 'POST', body: { email, password: pass }, origin });
const session = res => res.headers.getSetCookie()[0].split(';')[0];

test('an email account can be created, signed in to and deleted', async () => {
  const made = await password('/auth/signup', 'New@Example.com', 'correct horse');
  assert.equal(made.status, 200);
  assert.equal((await (await send('/api/me', { cookie: session(made) })).json()).user.email, 'new@example.com');
  assert.equal((await password('/auth/signup', 'new@example.com', 'another one')).status, 409);
  assert.equal((await password('/auth/password', 'new@example.com', 'wrong horse')).status, 401);
  const back = await password('/auth/password', 'new@example.com', 'correct horse');
  assert.equal(back.status, 200);
  assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM passwords').all()).includes('correct horse'));
  await send('/api/account', { method: 'DELETE', cookie: session(back) });
  assert.equal((await password('/auth/password', 'new@example.com', 'correct horse')).status, 401);
});

test('short passwords, other websites and repeated guesses are refused', async () => {
  assert.equal((await password('/auth/signup', 'a@example.com', 'short')).status, 400);
  assert.equal((await password('/auth/signup', 'a@example.com', 'long enough', 'https://evil.test')).status, 403);
  await password('/auth/signup', 'a@example.com', 'long enough');
  for (let i = 0; i < 10; i++) assert.equal((await password('/auth/password', 'a@example.com', 'bad guess!')).status, 401);
  assert.equal((await password('/auth/password', 'a@example.com', 'long enough')).status, 429);
});

test('drives and visited countries are saved, and tickets are read without storing them', async () => {
  const cookie = session(await password('/auth/signup', 'trips@example.com', 'long enough'));
  const place = (city, lat, lon) => ({ city, name: city, cc: 'IE', lat, lon });
  const trip = { mode: 'car', date: '2026-04-01', from: place('Galway', 53.27, -9.05), to: place('Dublin', 53.35, -6.26) };
  const saved = await send('/api/flights', { method: 'POST', cookie, body: { flight: trip } });
  assert.equal(saved.status, 201);
  assert.ok((await saved.json()).flight.km > 186);
  assert.equal((await send('/api/flights', { method: 'POST', cookie, body: { flight: trip } })).status, 409);
  assert.equal((await send('/api/flights', { method: 'POST', cookie, body: { flight: { ...trip, mode: 'rocket' } } })).status, 400);

  await send('/api/visited', { method: 'PUT', cookie, body: { codes: ['FR', 'nonsense', 'FR'] } });
  assert.deepEqual((await (await send('/api/me', { cookie })).json()).user.visited, ['FR']);

  const ticket = () => send('/api/ticket', { method: 'POST', cookie, body: { data: 'aGk=', type: 'image/jpeg' } });
  assert.equal((await ticket()).status, 503);
  env.GEMINI_API_KEY = 'k';
  upstream = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '[{"mode":"train","fromPlace":"Cork","toPlace":"Dublin"}]' }] } }] }));
  const read = await (await ticket()).json();
  assert.equal(read.legs[0].fromPlace, 'Cork');
  assert.equal(asked.headers['x-goog-api-key'], 'k');
  delete env.GEMINI_API_KEY;
});

test('people, groups and trip tags are saved, and junk is dropped', async () => {
  const cookie = session(await password('/auth/signup', 'who@example.com', 'long enough'));
  await send('/api/social', { method: 'PUT', cookie, body: { people: [{ id: 'steve', name: ' Steve ' }, { id: 'BAD ID', name: 'x' }],
    groups: [{ id: 'fam', name: 'Fam', members: ['steve', 'nobody'] }], countries: { FR: ['steve'], nope: ['steve'] } } });
  const place = (city, lat, lon) => ({ city, name: city, lat, lon });
  const made = await (await send('/api/flights', { method: 'POST', cookie,
    body: { flight: { mode: 'car', date: '2026-04-01', from: place('A', 53, -9), to: place('B', 53.3, -6) } } })).json();
  assert.deepEqual(made.flight.with, []);
  assert.equal((await send(`/api/flights/${made.flight.id}`, { method: 'PUT', cookie, body: { with: ['steve', '<b>'] } })).status, 200);
  const data = await (await send('/api/me', { cookie })).json();
  assert.deepEqual(data.user.social, { people: [{ id: 'steve', name: 'Steve' }], groups: [{ id: 'fam', name: 'Fam', members: ['steve'] }], countries: { FR: [['steve']] } });
  assert.deepEqual(data.flights[0].with, ['steve']);
  const stranger = session(await password('/auth/signup', 'other-who@example.com', 'long enough'));
  assert.equal((await send(`/api/flights/${made.flight.id}`, { method: 'PUT', cookie: stranger, body: { with: [] } })).status, 404);
});

test('friends need both sides, see totals only, and go when the account does', async () => {
  const ann = session(await password('/auth/signup', 'ann@example.com', 'long enough'));
  const ben = session(await password('/auth/signup', 'ben@example.com', 'long enough'));
  const get = async cookie => (await send('/api/friends', { cookie })).json();
  const a = (await get(ann)).me.code, b = (await get(ben)).me.code;
  await send('/api/visited', { method: 'PUT', cookie: ben, body: { codes: ['FR', 'JP'] } });
  assert.equal((await send('/api/friends', { method: 'POST', cookie: ann, body: { code: 'ZZZZZZZZ' } })).status, 404);
  assert.equal((await send('/api/friends', { method: 'POST', cookie: ann, body: { code: a } })).status, 400);
  await send('/api/friends', { method: 'POST', cookie: ann, body: { code: b.toLowerCase() } });
  // Asking is not enough: the asker can neither see totals nor accept for the other person.
  await send(`/api/friends/${b}`, { method: 'PUT', cookie: ann });
  assert.equal((await get(ann)).friends.length, 0);
  assert.equal((await get(ben)).incoming.length, 1);
  await send(`/api/friends/${a}`, { method: 'PUT', cookie: ben });
  const seen = await get(ann);
  assert.equal(seen.friends[0].stats.all.countries, 2);
  assert.ok(!JSON.stringify(seen).includes('@'));
  await send('/api/account', { method: 'DELETE', cookie: ben });
  assert.equal((await get(ann)).friends.length, 0);
});

test('a journey is saved, delayed, rerouted and undone', async () => {
  const cookie = session(await password('/auth/signup', 'journey@example.com', 'long enough'));
  const change = async body => {
    const res = await send('/api/changes', { method: 'POST', cookie, body });
    return { status: res.status, ...(await res.json()) };
  };
  const mine = async () => (await (await send('/api/me', { cookie })).json()).flights;
  const legs = [leg('EI154', DUB, LHR), leg('BA107', LHR, JFK, '2026-03-06')];
  const made = await change({ action: 'add', legs });
  assert.equal(made.error, undefined);
  assert.equal(made.flights.length, 2);
  const [first] = (await mine()).filter(f => f.seq === 0);
  const delayed = await change({ action: 'delay', id: first.id, minutes: 600, missed: true });
  assert.equal(delayed.flights.filter(f => f.status === 'missed').length, 1);
  await change({ action: 'replace', id: first.id, legs: [leg('BA109', LHR, JFK, '2026-03-07')] });
  assert.equal((await mine()).length, 3);
  assert.equal((await change({ action: 'cancel', id: 'nope', how: 'before' })).status, 404);
  const theirs = await send('/api/changes', { method: 'POST', cookie: other, body: { action: 'reset', id: first.id } });
  assert.equal(theirs.status, 404);
  await change({ action: 'reset', id: first.id });
  const left = await mine();
  assert.equal(left.length, 2);
  assert.ok(left.every(f => !f.status && !f.delay && f.journeyId));
});

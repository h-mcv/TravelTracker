// Friends add each other by code, so nobody can be looked up by email. Friends only ever see totals.
import { countryCodes, stats, toJourneys } from '../public/js/logic.js';
import { worldStats } from '../public/js/continents.js';

const MAX_FRIENDS = 50;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // none that look alike
export const isCode = v => typeof v === 'string' && /^[A-HJ-NP-Z2-9]{8}$/.test(v);
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => LETTERS[b % 32]).join('');

async function mine(env, userId) {
  await env.DB.prepare('INSERT INTO friend_codes (user_id, code) VALUES (?1, ?2) ON CONFLICT (user_id) DO NOTHING')
    .bind(userId, newCode()).run();
  return env.DB.prepare('SELECT code, nickname FROM friend_codes WHERE user_id = ?1').bind(userId).first();
}

async function totals(env, user, loadFlights) {
  const flights = await loadFlights(env, user.id);
  const row = await env.DB.prepare('SELECT codes FROM visited WHERE user_id = ?1').bind(user.id).first();
  const ticked = row ? JSON.parse(row.codes) : [];
  const today = new Date().toISOString().slice(0, 10);
  const options = { today, countLayovers: !!user.count_layovers };
  const sum = period => {
    const s = stats(flights, period, options);
    return { flights: s.flights, trips: s.trips, km: s.km, hours: Math.round(s.min / 60), countries: s.countries.length };
  };
  const all = sum({ type: 'all', key: '' });
  const travelled = countryCodes(toJourneys(flights.filter(f => f.date <= today)), options.countLayovers);
  const world = worldStats([...travelled, ...ticked]);
  return { year: sum({ type: 'year', key: today.slice(0, 4) }), all: { ...all, countries: world.countries, continents: world.seen } };
}

/** Everyone connected to this user, with `sent` true when this user did the asking. */
async function links(env, userId) {
  const { results } = await env.DB.prepare(`SELECT f.status, f.asker = ?1 AS sent, u.id, u.name, u.count_layovers, c.code, c.nickname
    FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.asker = ?1 THEN f.asked ELSE f.asker END
    JOIN friend_codes c ON c.user_id = u.id
    WHERE f.asker = ?1 OR f.asked = ?1`).bind(userId).all();
  return results;
}

const person = r => ({ code: r.code, name: r.nickname || r.name || 'Traveller' });

export async function friends(env, user, method, code, body, { json, fail, loadFlights }) {
  const me = await mine(env, user.id);

  if (method === 'GET') {
    const all = await links(env, user.id);
    const withStats = [];
    for (const r of all.filter(x => x.status === 'accepted')) withStats.push({ ...person(r), stats: await totals(env, r, loadFlights) });
    return json({
      me: { code: me.code, name: me.nickname || user.name || '', stats: await totals(env, user, loadFlights) },
      friends: withStats,
      incoming: all.filter(x => x.status === 'pending' && !x.sent).map(person),
      outgoing: all.filter(x => x.status === 'pending' && x.sent).map(person),
    });
  }

  // The name friends see.
  if (method === 'PUT' && !code) {
    const name = String(body.name || '').trim().slice(0, 30);
    await env.DB.prepare('UPDATE friend_codes SET nickname = ?1 WHERE user_id = ?2').bind(name || null, user.id).run();
    return json({ ok: true });
  }

  const wanted = String(method === 'POST' ? body.code || '' : code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const other = isCode(wanted) && await env.DB.prepare('SELECT user_id FROM friend_codes WHERE code = ?1').bind(wanted).first();
  if (!other) return fail('No one has that friend code. Check it and try again.', 404);
  if (other.user_id === user.id) return fail('That is your own code.');
  const between = '(asker = ?1 AND asked = ?2) OR (asker = ?2 AND asked = ?1)';

  if (method === 'DELETE') {
    await env.DB.prepare(`DELETE FROM friendships WHERE ${between}`).bind(user.id, other.user_id).run();
    return json({ ok: true });
  }
  const existing = await env.DB.prepare(`SELECT asker, status FROM friendships WHERE ${between}`).bind(user.id, other.user_id).first();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM friendships WHERE asker = ?1 OR asked = ?1').bind(user.id).first();
  if (!existing) {
    if (method === 'PUT') return fail('That request is no longer there.', 404);
    if (count.n >= MAX_FRIENDS) return fail('You have reached the friend limit.');
    await env.DB.prepare("INSERT INTO friendships (asker, asked, status) VALUES (?1, ?2, 'pending')").bind(user.id, other.user_id).run();
    return json({ status: 'pending' });
  }
  // Only the person who was asked can accept.
  if (existing.status === 'pending' && existing.asker !== user.id) {
    await env.DB.prepare("UPDATE friendships SET status = 'accepted' WHERE asker = ?1 AND asked = ?2").bind(other.user_id, user.id).run();
    return json({ status: 'accepted' });
  }
  return json({ status: existing.status });
}

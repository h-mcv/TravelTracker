import { connectFlights, splitJourney, removeFlight, applyTimings } from '../public/js/logic.js';
import { lookupFlight, LookupError } from './aerodatabox.js';
import { cleanFlight, isDate } from './validate.js';
import { readTicket, TicketError } from './gemini.js';

const SESSION_DAYS = 180;
const MAX_FLIGHTS = 3000;
const MAX_TIMINGS = 500;
const MAX_WRONG = 10;            // wrong passwords per email
const WRONG_WINDOW = 15 * 6e4;   // in this long

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});
const fail = (message, status = 400) => json({ error: message }, status);
const redirect = (to, cookies = []) => {
  const headers = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
};

const readCookie = (req, name) =>
  (req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1) || '';
const cookie = (url, name, value, maxAge) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;

const randomToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
async function hash(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- sign in

function login(env, url) {
  if (!env.GOOGLE_CLIENT_ID) return redirect('/?signin=setup');
  const state = randomToken();
  const to = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  to.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return redirect(to.href, [cookie(url, 'fl_state', state, 600)]);
}

async function callback(req, env, url) {
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!code || !state || state !== readCookie(req, 'fl_state')) return redirect('/?signin=failed');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/auth/callback`, grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) return redirect('/?signin=failed');
  // The token came straight from Google over TLS, so checking the claims is enough.
  const payload = (await res.json()).id_token?.split('.')[1];
  if (!payload) return redirect('/?signin=failed');
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder().decode(bytes));
  const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!issuerOk || claims.aud !== env.GOOGLE_CLIENT_ID || claims.exp * 1000 < Date.now() || !claims.email_verified) {
    return redirect('/?signin=failed');
  }
  const allowed = (env.ALLOWED_EMAILS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (allowed.length && !allowed.includes(claims.email.toLowerCase())) return redirect('/?signin=notallowed');

  await env.DB.prepare(`INSERT INTO users (id, email, name) VALUES (?1, ?2, ?3)
    ON CONFLICT (id) DO UPDATE SET email = ?2, name = ?3`).bind(claims.sub, claims.email, claims.name || '').run();
  return redirect('/', [await startSession(env, url, claims.sub), cookie(url, 'fl_state', '', 0)]);
}

async function startSession(env, url, userId) {
  const token = randomToken();
  await env.DB.prepare('DELETE FROM sessions WHERE expires < ?1').bind(Date.now()).run();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?1, ?2, ?3)')
    .bind(await hash(token), userId, Date.now() + SESSION_DAYS * 864e5).run();
  return cookie(url, 'fl_session', token, SESSION_DAYS * 86400);
}

// ---------------------------------------------------------------- email and password

// 100,000 rounds is the most Cloudflare Workers allows for PBKDF2.
async function stretch(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 100000,
    salt: new TextEncoder().encode(salt) }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function withPassword(req, env, url, signingUp) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Enter a valid email address.');
  if (password.length < 8 || password.length > 200) return fail('Use a password of at least 8 characters.');
  const saved = await env.DB.prepare('SELECT * FROM passwords WHERE email = ?1').bind(email).first();
  let userId;

  if (signingUp) {
    const allowed = (env.ALLOWED_EMAILS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (allowed.length && !allowed.includes(email)) return fail('That email is not on the list for this app.', 403);
    if (saved) return fail('There is already an account for that email. Sign in instead.', 409);
    userId = crypto.randomUUID();
    const salt = randomToken();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO passwords (email, user_id, salt, hash) VALUES (?1, ?2, ?3, ?4)')
        .bind(email, userId, salt, await stretch(password, salt)),
      env.DB.prepare("INSERT INTO users (id, email, name) VALUES (?1, ?2, '')").bind(userId, email),
    ]);
  } else {
    const now = Date.now();
    const tries = await env.DB.prepare('SELECT * FROM wrong_passwords WHERE email = ?1 AND since > ?2')
      .bind(email, now - WRONG_WINDOW).first();
    if (tries && tries.count >= MAX_WRONG) return fail('Too many tries. Wait 15 minutes and try again.', 429);
    // Hash even for an unknown email, so both answers take as long.
    const given = await stretch(password, saved?.salt || 'none');
    if (given !== saved?.hash) {
      await env.DB.prepare(`INSERT INTO wrong_passwords (email, since, count) VALUES (?1, ?2, 1)
        ON CONFLICT (email) DO UPDATE SET count = CASE WHEN since > ?3 THEN count + 1 ELSE 1 END,
        since = CASE WHEN since > ?3 THEN since ELSE ?2 END`).bind(email, now, now - WRONG_WINDOW).run();
      return fail('Wrong email or password.', 401);
    }
    await env.DB.prepare('DELETE FROM wrong_passwords WHERE email = ?1').bind(email).run();
    userId = saved.user_id;
  }
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, url, userId) });
}

async function currentUser(req, env) {
  const token = readCookie(req, 'fl_session');
  if (!token) return null;
  return env.DB.prepare(`SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE token_hash = ?1 AND expires > ?2`).bind(await hash(token), Date.now()).first();
}

// ---------------------------------------------------------------- data

async function loadFlights(env, userId) {
  const { results } = await env.DB.prepare('SELECT id, journey_id, data FROM flights WHERE user_id = ?1').bind(userId).all();
  const flights = results.map(r => ({ ...JSON.parse(r.data), id: r.id, journeyId: r.journey_id }));
  const timings = await env.DB.prepare('SELECT started AS start, ended AS end FROM timings WHERE user_id = ?1').bind(userId).all();
  return applyTimings(flights, timings.results);
}

async function saveJourneys(env, userId, before, after) {
  const was = new Map(before.map(f => [f.id, f.journeyId]));
  const changed = after.filter(f => was.get(f.id) !== f.journeyId);
  if (!changed.length) return;
  const update = env.DB.prepare('UPDATE flights SET journey_id = ?1 WHERE id = ?2 AND user_id = ?3');
  await env.DB.batch(changed.map(f => update.bind(f.journeyId, f.id, userId)));
}

const sameTrip = (a, b) => {
  const end = p => p.iata || p.name || p.city;
  return a.date === b.date && (a.mode || 'flight') === b.mode && a.number === b.number &&
    end(a.from) === end(b.from) && end(a.to) === end(b.to) && (a.depLocal || '') === (b.depLocal || '');
};

const profile = u => ({ name: u.name, email: u.email, home: u.home ? JSON.parse(u.home) : null,
  countLayovers: !!u.count_layovers, miles: !!u.miles });

async function lookup(env, user, body) {
  const number = String(body.number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(number)) return fail('That does not look like a flight number, for example EI154.');
  if (!isDate(body.date)) return fail('Pick a date.');
  const limit = +env.LOOKUPS_PER_DAY || 20;
  const row = await env.DB.prepare(`INSERT INTO lookups (user_id, day, count) VALUES (?1, ?2, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET count = count + 1 RETURNING count`)
    .bind(user.id, new Date().toISOString().slice(0, 10)).first();
  if (row.count > limit) return fail('You have reached today\u2019s lookup limit. Try tomorrow or enter it by hand.', 429);
  try {
    return json({ candidates: await lookupFlight(env, number, body.date) });
  } catch (e) {
    if (e instanceof LookupError) return fail(e.message, e.status);
    throw e;
  }
}

async function ticket(env, user, body) {
  const limit = +env.TICKETS_PER_DAY || 20;
  const row = await env.DB.prepare(`INSERT INTO lookups (user_id, day, count) VALUES (?1, ?2, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET count = count + 1 RETURNING count`)
    .bind(user.id, `ticket ${new Date().toISOString().slice(0, 10)}`).first();
  if (row.count > limit) return fail('You have reached today\u2019s ticket limit. Try tomorrow or type the details.', 429);
  try {
    return json({ legs: await readTicket(env, body) });
  } catch (e) {
    if (e instanceof TicketError) return fail(e.message, e.status);
    throw e;
  }
}

// Called by the iPhone shortcut, which has no cookie, so the long random address is the password.
async function hook(req, env, token) {
  const owner = await env.DB.prepare('SELECT user_id FROM hooks WHERE token_hash = ?1').bind(await hash(token)).first();
  if (!owner) return fail('This timing link is no longer valid. Make a new one in Settings.', 404);
  const body = await req.json().catch(() => ({}));
  const start = Date.parse(String(body.start || '').trim()), end = Date.parse(String(body.end || '').trim());
  if (!(end - start >= 6e4 && end - start <= 24 * 36e5 && end <= Date.now() + 36e5)) return fail('Those times do not make sense.');
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO timings (user_id, started, ended) VALUES (?1, ?2, ?3)').bind(owner.user_id, start, end),
    env.DB.prepare(`DELETE FROM timings WHERE user_id = ?1 AND started NOT IN
      (SELECT started FROM timings WHERE user_id = ?1 ORDER BY started DESC LIMIT ?2)`).bind(owner.user_id, MAX_TIMINGS),
  ]);
  return json({ ok: true, minutes: Math.round((end - start) / 6e4) });
}

async function api(req, env, url) {
  const user = await currentUser(req, env);
  if (!user) return fail('Please sign in.', 401);
  const method = req.method;
  if (method !== 'GET' && req.headers.get('origin') !== url.origin) return fail('Bad origin.', 403);
  const path = url.pathname.slice(5).split('/');
  const body = method === 'POST' || method === 'PUT' ? await req.json().catch(() => ({})) : {};
  const route = `${method} ${path[0]}`;

  if (route === 'GET me') {
    const row = await env.DB.prepare('SELECT codes FROM visited WHERE user_id = ?1').bind(user.id).first();
    return json({ user: { ...profile(user), visited: row ? JSON.parse(row.codes) : [] }, flights: await loadFlights(env, user.id) });
  }

  if (route === 'PUT settings') {
    let home = null;
    if (body.home) {
      const { iata, name, city, cc, lat, lon } = body.home;
      if (!/^[A-Z]{3}$/.test(iata) || !Number.isFinite(lat) || !Number.isFinite(lon)) return fail('Bad home airport.');
      home = JSON.stringify({ iata, name: String(name).slice(0, 80), city: String(city).slice(0, 80),
        cc: String(cc).slice(0, 2), lat, lon });
    }
    await env.DB.prepare('UPDATE users SET home = ?1, count_layovers = ?2, miles = ?3 WHERE id = ?4')
      .bind(home, body.countLayovers ? 1 : 0, body.miles ? 1 : 0, user.id).run();
    return json({ ok: true });
  }

  if (route === 'POST lookup') return lookup(env, user, body);

  if (route === 'POST ticket') return ticket(env, user, body);

  if (route === 'GET timing') {
    const made = await env.DB.prepare('SELECT 1 AS yes FROM hooks WHERE user_id = ?1').bind(user.id).first();
    const last = await env.DB.prepare('SELECT started AS start, ended AS end FROM timings WHERE user_id = ?1 ORDER BY started DESC LIMIT 1')
      .bind(user.id).first();
    return json({ linked: !!made, last: last || null });
  }

  // Making a new link switches off the old one. Only its hash is kept.
  if (route === 'POST timing') {
    const token = randomToken();
    await env.DB.prepare('INSERT INTO hooks (user_id, token_hash) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET token_hash = ?2')
      .bind(user.id, await hash(token)).run();
    return json({ link: `${url.origin}/hook/${token}` });
  }

  if (route === 'PUT visited') {
    const codes = [...new Set(Array.isArray(body.codes) ? body.codes : [])].filter(c => /^[A-Z]{2}$/.test(c)).slice(0, 300);
    await env.DB.prepare('INSERT INTO visited (user_id, codes) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET codes = ?2')
      .bind(user.id, JSON.stringify(codes)).run();
    return json({ ok: true });
  }

  if (route === 'POST flights') {
    const flight = cleanFlight(body.flight);
    if (!flight) return fail('That trip is missing a start, an end or a date.');
    const flights = await loadFlights(env, user.id);
    if (flights.length >= MAX_FLIGHTS) return fail('Flight limit reached.');
    if (flights.some(f => sameTrip(f, flight))) return fail('You have already added that one.', 409);
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO flights (id, user_id, data) VALUES (?1, ?2, ?3)')
      .bind(id, user.id, JSON.stringify(flight)).run();
    return json({ flight: { ...flight, id, journeyId: null } }, 201);
  }

  if (route === 'DELETE flights' && path[1]) {
    const before = await loadFlights(env, user.id);
    const after = removeFlight(before, path[1]);
    await env.DB.prepare('DELETE FROM flights WHERE id = ?1 AND user_id = ?2').bind(path[1], user.id).run();
    await saveJourneys(env, user.id, before, after);
    return json({ flights: after });
  }

  if (route === 'POST journeys') {
    const before = await loadFlights(env, user.id);
    const result = connectFlights(before, Array.isArray(body.flightIds) ? body.flightIds : [], crypto.randomUUID());
    if (result.error) return fail(result.error);
    await saveJourneys(env, user.id, before, result.flights);
    return json({ flights: result.flights });
  }

  if (route === 'DELETE journeys' && path[1]) {
    const before = await loadFlights(env, user.id);
    const after = splitJourney(before, path[1]);
    await saveJourneys(env, user.id, before, after);
    return json({ flights: after });
  }

  if (route === 'DELETE account') {
    await env.DB.batch(['flights', 'sessions', 'lookups', 'passwords', 'visited', 'timings', 'hooks']
      .map(t => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?1`).bind(user.id))
      .concat(env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(user.id)));
    return json({ ok: true }, 200, { 'set-cookie': cookie(url, 'fl_session', '', 0) });
  }

  return fail('Not found.', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/auth/login') return login(env, url);
      if (url.pathname === '/auth/callback') return await callback(req, env, url);
      if ((url.pathname === '/auth/signup' || url.pathname === '/auth/password') && req.method === 'POST') {
        if (req.headers.get('origin') !== url.origin) return fail('Bad origin.', 403);
        return await withPassword(req, env, url, url.pathname === '/auth/signup');
      }
      if (url.pathname === '/auth/logout' && req.method === 'POST') {
        if (req.headers.get('origin') !== url.origin) return fail('Bad origin.', 403);
        const token = readCookie(req, 'fl_session');
        if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await hash(token)).run();
        return json({ ok: true }, 200, { 'set-cookie': cookie(url, 'fl_session', '', 0) });
      }
      if (url.pathname.startsWith('/hook/') && req.method === 'POST') return await hook(req, env, url.pathname.slice(6));
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.error(e);
      return fail('Something went wrong on the server.', 500);
    }
  },
};

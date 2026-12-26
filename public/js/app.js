import { el, number, localDay, duration, plural } from './dom.js';
import { remote, demo } from './api.js';
import { stats, shiftPeriod, periodLabel, toJourneys, inPeriod, MODES } from './logic.js';
import { journeyDetail, journeyTitle } from './journey.js';
import { Atlas, loadWorld } from './map.js';
import { flightList, settings } from './sheets.js';
import { addFlight } from './add.js';
import { worldView } from './countries.js';
import { emptySocial, toTimes } from './people.js';
import { showFriends } from './friends.js';
import { openReplay } from './replay.js';
import { openWrapped } from './wrapped.js';

const root = document.getElementById('app');
const today = localDay();
const CACHE = 'flightlog-data';
// Trips added while offline wait here until the server can be reached.
const OUTBOX = 'flightlog-outbox';
const inDemo = new URLSearchParams(location.search).has('demo');
const store = {
  get: key => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
  remove: key => { try { localStorage.removeItem(key); } catch { /* private mode */ } },
};

const state = { view: 'travel', user: null, flights: [], period: { type: 'year', key: today.slice(0, 4) } };
let atlas, ui;

const outbox = () => {
  try { return JSON.parse(store.get(OUTBOX) || '[]').filter(t => t.owner === state.user?.email); } catch { return []; }
};
const setOutbox = list => store.set(OUTBOX, JSON.stringify(list));
const newId = () => `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

let syncing = false;
const saving = {}; // one entry for each part of the profile with a save in flight
async function sync() {
  if (inDemo || syncing || !state.user) return;
  syncing = true;
  try {
    // The legs of one journey were saved with the same pending journeyId, and go up together.
    const journeys = new Map();
    for (const t of outbox()) journeys.set(t.journeyId || t.id, [...(journeys.get(t.journeyId || t.id) || []), t]);
    for (const waiting of journeys.values()) {
      const legs = waiting.map(({ id, owner, pending, journeyId, seq, ...trip }) => trip);
      let result = null;
      try { result = await app.api.change({ action: 'add', legs }); }
      catch (e) { if (e.status !== 409) break; } // 409: it is already saved
      const ids = new Set(waiting.map(t => t.id));
      setOutbox(outbox().filter(t => !ids.has(t.id)));
      if (result) apply(result);
      else { state.flights = state.flights.filter(f => !ids.has(f.id)); changed(); }
    }
  } finally { syncing = false; }
}

/**
 * Shown at once. Saves go one at a time and send the latest value, so quick ticking cannot arrive out of order.
 */
async function saveProfile(key, value) {
  const before = state.user[key];
  state.user = { ...state.user, [key]: value };
  changed();
  if (saving[key]) return;
  saving[key] = { before };
  try {
    let sent;
    do { sent = state.user[key]; await app.api[key](sent); } while (sent !== state.user[key]);
  } catch (e) {
    state.user = { ...state.user, [key]: saving[key].before };
    changed();
    window.alert(`Not saved: ${e.message}`);
  } finally { delete saving[key]; }
}

const app = {
  api: inDemo ? demo(today) : remote,
  user: () => state.user,
  flights: () => state.flights,
  async addJourney(legs) {
    const before = new Set(state.flights.map(f => f.id));
    let added;
    try {
      const { flights } = await app.api.change({ action: 'add', legs });
      // A leg saved earlier on its own counts as part of what was added.
      const moved = f => f.journeyId && !state.flights.some(o => o.id === f.id && o.journeyId === f.journeyId);
      added = flights.filter(f => !before.has(f.id) || moved(f));
      state.flights = [...flights, ...outbox()];
    } catch (e) {
      if (e.status !== 0 || inDemo) throw e;
      const journeyId = legs.length > 1 ? newId() : null;
      added = legs.map((leg, seq) => ({ ...leg, id: newId(), journeyId, ...(journeyId ? { seq } : {}), pending: true, owner: state.user.email }));
      setOutbox([...outbox(), ...added]);
      state.flights = [...state.flights, ...added];
    }
    // Jump to the period the new journey belongs to, so it is visible.
    const size = state.period.type === 'month' ? 7 : 4;
    if (state.period.type !== 'all') state.period.key = added[0].date.slice(0, size);
    changed();
    return added;
  },
  /** Delays, cancellations, replacement legs and short hops. */
  async change(change) { apply(await app.api.change(change)); },
  async remove(id) {
    if (id.startsWith('pending-')) {
      setOutbox(outbox().filter(t => t.id !== id));
      state.flights = state.flights.filter(f => f.id !== id);
      return changed();
    }
    apply(await app.api.deleteFlight(id));
  },
  social() {
    const social = state.user.social || emptySocial();
    // A copy saved on the phone by an older version has one list of people per country.
    return { ...social, countries: Object.fromEntries(Object.entries(social.countries).map(([c, v]) => [c, toTimes(v)])) };
  },
  saveVisited: codes => saveProfile('visited', codes),
  saveSocial: social => saveProfile('social', social),
  async tag(ids, who) {
    for (const id of ids) {
      if (id.startsWith('pending-')) setOutbox(outbox().map(t => t.id === id ? { ...t, with: who } : t));
      else await app.api.tagTrip(id, who);
      state.flights = state.flights.map(f => f.id === id ? { ...f, with: who } : f);
    }
    changed();
  },
  async signOut() {
    if (inDemo) return location.assign('/');
    if (outbox().length && !window.confirm('Some trips have not synced yet and will be lost. Sign out anyway?')) return;
    store.remove(OUTBOX);
    await app.api.logout().catch(() => {});
    store.remove(CACHE);
    location.reload();
  },
  async deleteAccount() {
    await app.api.deleteAccount();
    store.remove(CACHE);
    location.reload();
  },
};

function apply(result) { state.flights = [...result.flights, ...outbox()]; changed(); }

function changed() {
  if (!inDemo) store.set(CACHE, JSON.stringify({ user: state.user, flights: state.flights }));
  refresh();
}

const statsFor = period => stats(state.flights, period,
  { today, home: state.user.home, countLayovers: state.user.countLayovers });

// ---------------------------------------------------------------- main screen

function build() {
  const canvas = el('canvas', { 'aria-label': 'Map of your flights' });
  const globe = el('button', { class: 'chip', onclick: () => { atlas.toggle(); globe.textContent = atlas.mode === 'flat' ? 'Globe' : 'Flat map'; } }, 'Globe');
  const panel = el('div', { class: 'panel' });
  const pages = el('div', { class: 'seg pages' }, [['travel', 'Travel'], ['world', 'World'], ['friends', 'Friends']].map(([view, name]) =>
    el('button', { class: state.view === view ? 'on' : '', onclick: e => {
      state.view = view;
      for (const b of pages.children) b.classList.toggle('on', b === e.currentTarget);
      showPage();
    } }, name)));
  const friendsPage = el('div', { class: 'friends', hidden: state.view !== 'friends' });
  const showPage = () => {
    const social = state.view === 'friends';
    friendsPage.hidden = !social;
    globe.hidden = social;
    if (social) showFriends(app, friendsPage);
    else refresh();
  };
  root.replaceChildren(
    friendsPage,
    el('div', { class: 'map' }, canvas, el('div', { class: 'topbar' },
      pages,
      el('div', { class: 'tools' }, globe, el('button', { class: 'chip', 'aria-label': 'Settings', onclick: () => settings(app) }, '⚙️')))),
    panel);
  ui = { panel, canvas };
  if (state.view === 'friends') showPage();
}

/** Which finished month or year is waiting to be looked at? */
function wrappedNews() {
  const month = shiftPeriod({ type: 'month', key: today.slice(0, 7) }, -1);
  const [year, mm, dd] = today.split('-').map(Number);
  const yearKey = mm === 12 && dd >= 15 ? year : mm === 1 ? year - 1 : null;
  const due = [yearKey && { type: 'year', key: String(yearKey) }, month].filter(Boolean);
  return due.find(p => !store.get(`seen-${p.key}`) && statsFor(p).trips > 0) || null;
}

function showWrapped(period) {
  store.set(`seen-${period.key}`, '1');
  openWrapped(app, statsFor(period), period, { today, replay: () => openReplay(app, statsFor(period), periodLabel(period)) });
  refresh();
}

function refresh() {
  if (!ui || state.view === 'friends') return;
  const { period, user } = state;
  if (state.view === 'world') {
    const world = worldView(app, today, refresh);
    ui.panel.replaceChildren(...world.panel);
    atlas?.set(world.map);
    return;
  }
  const s = statsFor(period);
  const journeys = toJourneys(state.flights);
  const later = journeys.filter(j => j.date > today && inPeriod(j.date, period));
  const upcoming = later.flatMap(j => j.done);
  // Something happening about now, so a delay can be recorded in one tap.
  const day = offset => localDay(new Date(Date.now() + offset * 864e5));
  const current = journeys.find(j => j.legs.some(l => l.date >= day(-1) && l.date <= day(1)) && !j.legs.some(l => l.pending));
  const tab = (type, label) => el('button', { class: period.type === type ? 'on' : '', onclick: () => {
    const key = type === 'all' ? '' : today.slice(0, type === 'month' ? 7 : 4);
    state.period = { type, key }; refresh();
  } }, label);
  const atNow = period.type !== 'all' && period.key >= today.slice(0, period.key.length) && !state.flights.some(f => f.date.slice(0, period.key.length) > period.key);
  const arrow = (step, glyph, label) => el('button', { 'aria-label': label, disabled: period.type === 'all' || (step > 0 && atNow),
    onclick: () => { state.period = shiftPeriod(period, step); refresh(); } }, glyph);
  const stat = (value, label) => el('div', { class: 'stat' }, el('b', {}, value), el('span', {}, label));
  const news = wrappedNews();
  const action = (label, onclick, off) => el('button', { onclick, disabled: off }, label);

  const others = s.modes.filter(m => m.key !== 'flight')
    .map(m => `${MODES[m.key].icon} ${m.count} ${m.count === 1 ? MODES[m.key].one : MODES[m.key].many}`).join(' · ');
  const waiting = state.flights.filter(f => f.pending).length;

  ui.panel.replaceChildren(...[
    news ? el('button', { class: 'banner', onclick: () => showWrapped(news) },
      `Your ${periodLabel(news)} wrapped is ready`, el('span', {}, '›')) : null,
    !state.user.home ? el('button', { class: 'banner', onclick: () => settings(app) }, 'Set your home airport', el('span', {}, '›')) : null,
    current ? el('button', { class: 'banner quiet', onclick: () => journeyDetail(app, current) },
      `${journeyTitle(current)} · delayed or cancelled?`, el('span', {}, '›')) : null,
    el('div', { class: 'seg' }, tab('month', 'Month'), tab('year', 'Year'), tab('all', 'Lifetime')),
    el('div', { class: 'period' }, arrow(-1, '‹', 'Earlier'), el('span', {}, periodLabel(period)), arrow(1, '›', 'Later')),
    el('div', { class: 'stats' },
      stat(number(s.flights), s.flights === 1 ? 'flight' : 'flights'),
      stat(number(user.miles ? s.km * 0.621371 : s.km), user.miles ? 'miles' : 'km'),
      stat(number(s.countries.length), s.countries.length === 1 ? 'country' : 'countries'),
      stat(number(s.min / 60), 'hours')),
    others ? el('p', { class: 'also' }, others) : null,
    s.delayMin || s.cancelled ? el('p', { class: 'also' }, [s.delayMin ? `⏱ ${duration(s.delayMin)} delayed` : null,
      s.cancelled ? `✕ ${plural(s.cancelled, 'cancellation')}` : null].filter(Boolean).join(' · ')) : null,
    waiting ? el('p', { class: 'also' }, `${waiting} saved on this phone, waiting to sync`) : null,
    el('div', { class: 'actions' },
      action('Trips', () => flightList(app, [...s.all, ...later], periodLabel(period)), !state.flights.length),
      action('Replay', () => openReplay(app, s, periodLabel(period)), !s.all.length),
      action('Wrapped', () => showWrapped(period), !s.trips || period.type === 'all')),
    el('button', { class: 'plus', 'aria-label': 'Add a journey', onclick: () => addFlight(app) }, '+'),
  ].filter(Boolean));

  atlas?.set({ legs: s.legs, future: upcoming, countries: s.countries, home: user.home });
}

// ---------------------------------------------------------------- start up

function passwordForm() {
  let creating = false;
  const email = el('input', { type: 'email', placeholder: 'Email', 'aria-label': 'Email', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', placeholder: 'Password (8 characters or more)', 'aria-label': 'Password',
    autocomplete: 'current-password', minlength: '8', required: true });
  const error = el('p', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'btn', type: 'submit' }, 'Sign in');
  const swap = el('button', { class: 'link', type: 'button', onclick: () => {
    creating = !creating;
    submit.textContent = creating ? 'Create account' : 'Sign in';
    swap.textContent = creating ? 'I already have an account' : 'Create an account';
    password.setAttribute('autocomplete', creating ? 'new-password' : 'current-password');
    error.textContent = '';
  } }, 'Create an account');
  return el('form', { onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true; error.textContent = '';
    try {
      await (creating ? app.api.signUp : app.api.signIn)(email.value, password.value);
      location.replace('/');
    } catch (err) { error.textContent = err.message; submit.disabled = false; }
  } }, email, password, error, submit, swap);
}

function signInScreen() {
  atlas = ui = null;
  const problem = new URLSearchParams(location.search).get('signin');
  const messages = { failed: 'Sign-in did not finish. Please try again.', notallowed: 'That Google account is not on the list for this app.',
    setup: 'Google sign-in is not set up yet. See the README.' };
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const iphone = /iPhone|iPad/.test(navigator.userAgent);
  root.replaceChildren(el('div', { class: 'signin' },
    el('h1', {}, 'Every flight you have taken.'),
    el('p', {}, 'Your map, your distances, your countries, and a wrapped at the end of every month and year.'),
    problem ? el('p', { class: 'error' }, messages[problem] || messages.failed) : null,
    passwordForm(),
    el('a', { class: 'btn alt', href: '/auth/login' }, 'Sign in with Google'),
    el('a', { class: 'link', href: '/?demo' }, 'Try the demo'),
    iphone && !standalone ? el('p', { class: 'note' }, 'For the full-screen app: tap Share, then "Add to Home Screen", and sign in from the new icon.') : null));
}

async function start() {
  if ('serviceWorker' in navigator && !inDemo) navigator.serviceWorker.register('sw.js').catch(() => {});
  let saved = null;
  if (!inDemo) { try { saved = JSON.parse(store.get(CACHE)); } catch { /* ignore a damaged cache */ } }
  const show = async data => {
    state.user = data.user;
    state.flights = [...data.flights.filter(f => !f.pending), ...(inDemo ? [] : outbox())];
    if (!ui) {
      build();
      const world = await loadWorld();
      atlas = new Atlas(ui.canvas, world);
    }
    refresh();
  };
  if (saved) await show(saved);
  try {
    const data = await app.api.me();
    await show(data);
    if (!inDemo) store.set(CACHE, JSON.stringify({ user: state.user, flights: state.flights }));
    sync();
  } catch (e) {
    if (e.status === 401) { store.remove(CACHE); signInScreen(); }
    else if (!saved) root.replaceChildren(el('div', { class: 'signin' }, el('p', {}, e.message),
      el('button', { class: 'btn', onclick: () => location.reload() }, 'Try again'),
      el('a', { class: 'btn alt', href: '/?demo' }, 'Try the demo')));
  }
}

window.addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
start();

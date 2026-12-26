// Pure rules shared by the app and the server: distances, connections, stats.

export const CONNECTION_MAX_KM = 150;      // airport change within one city, e.g. LHR to LGW
export const CONNECTION_MAX_HOURS = 48;

export function distanceKm(a, b) {
  const rad = d => d * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const estimateMinutes = km => Math.round(km / 780 * 60 + 30);

export const MODES = {
  flight: { icon: '✈️', one: 'flight', many: 'flights' },
  car: { icon: '🚗', one: 'drive', many: 'drives', bend: 1.3, kmh: 70 },
  bus: { icon: '🚌', one: 'bus trip', many: 'bus trips', bend: 1.3, kmh: 50 },
  train: { icon: '🚆', one: 'train trip', many: 'train trips', bend: 1.2, kmh: 90 },
  ferry: { icon: '⛴️', one: 'ferry', many: 'ferries', bend: 1.1, kmh: 35 },
};
export const modeOf = leg => (MODES[leg.mode] ? leg.mode : 'flight');
export const isFlight = leg => modeOf(leg) === 'flight';
/** Short name for one end of a trip: the airport code, or the town. */
export const label = p => p.iata || p.city || p.name;

/** Roads and rails wind, so a straight line between two towns is stretched. */
export function estimateTrip(mode, straightKm) {
  if (mode === 'flight') return { km: Math.round(straightKm), min: estimateMinutes(straightKm) };
  const { bend, kmh } = MODES[mode];
  const km = Math.max(1, Math.round(straightKm * bend));
  return { km, min: Math.max(1, Math.round(km / kmh * 60)) };
}

/** Tickets often print no year. Take the latest such day that is no more than a month ahead. */
export function withYear(date, today) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return date;
  const match = /(\d{2})-(\d{2})$/.exec(date || '');
  if (!match) return '';
  const year = +today.slice(0, 4);
  const limit = new Date(Date.parse(today) + 30 * 864e5).toISOString().slice(0, 10);
  return [year + 1, year, year - 1].map(y => `${y}-${match[1]}-${match[2]}`).find(d => d <= limit) || '';
}

const dayNumber = date => Date.parse(date + 'T00:00:00Z') / 86400000;
const sortKey = f => f.depUtc || `${f.date}T${f.depLocal || '12:00'}`;
const near = (a, b) => (a.iata && a.iata === b.iata) || distanceKm(a, b) <= CONNECTION_MAX_KM;

function chains(a, b) {
  if (!isFlight(a) || !isFlight(b)) return false; // only flights make connections
  if (!near(a.to, b.from)) return false;
  if (a.arrUtc && b.depUtc) {
    const hours = (Date.parse(b.depUtc) - Date.parse(a.arrUtc)) / 36e5;
    return hours >= 0 && hours <= CONNECTION_MAX_HOURS;
  }
  const days = dayNumber(b.date) - dayNumber(a.date);
  return days >= 0 && days <= 2;
}

/** Put legs in flying order. A journey built leg by leg remembers its order; older ones follow the airports. */
export function orderLegs(legs) {
  if (legs.every(l => Number.isInteger(l.seq))) return [...legs].sort((a, b) => a.seq - b.seq);
  const sorted = [...legs].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const walk = (path, rest) => {
    if (!rest.length) return path;
    for (const next of rest) {
      if (path.length && !chains(path[path.length - 1], next)) continue;
      const done = walk([...path, next], rest.filter(x => x !== next));
      if (done) return done;
    }
    return null;
  };
  return walk([], sorted) || sorted;
}

export function checkConnection(legs) {
  if (legs.length < 2) return { ok: false, reason: 'Pick at least two flights.' };
  if (legs.length > 6) return { ok: false, reason: 'A connection can have at most six flights.' };
  const ordered = orderLegs(legs);
  for (let i = 1; i < ordered.length; i++) {
    if (!chains(ordered[i - 1], ordered[i])) {
      return { ok: false, reason: `${ordered[i].number || 'The next flight'} does not follow on: a connection must leave from where you landed, within ${CONNECTION_MAX_HOURS} hours.` };
    }
  }
  if (near(ordered[0].from, ordered[ordered.length - 1].to)) {
    return { ok: false, reason: 'These end where they started, so that is a return trip rather than a connection.' };
  }
  return { ok: true, legs: ordered };
}

// ---- times. Waits and lateness are worked out from local clock times, which need no time zones
// because the two times being compared are always at the same place.

const clock = (date, time) => Date.parse(`${date}T${time}:00Z`) / 60000;

/** Scheduled departure in local minutes, or null if not known. */
export const departs = leg => (leg.depLocal ? clock(leg.date, leg.depLocal) : null);

/** Scheduled arrival in local minutes. The printed time has no date, so the date is worked out. */
export function arrives(leg) {
  if (!leg.arrLocal) return null;
  const same = clock(leg.date, leg.arrLocal);
  if (leg.arrUtc) {
    const utc = Date.parse(leg.arrUtc) / 60000;
    return [-1, 0, 1, 2].map(d => same + d * 1440).sort((a, b) => Math.abs(a - utc) - Math.abs(b - utc))[0];
  }
  return leg.depLocal && leg.arrLocal < leg.depLocal ? same + 1440 : same;
}

/** Did this leg get you where it was going? */
export const travelled = leg => !leg.status;

/**
 * The legs that actually happened, in order, with the wait before each (null when a time is missing).
 * A cancelled leg is where the waiting starts; a turned-back one ends up where it began.
 */
export function timeline(legs) {
  let free = null, first = true;
  return legs.filter(l => l.status !== 'missed').map(leg => {
    const delay = leg.status === 'cancelled' ? 0 : leg.delay || 0;
    const dep = departs(leg);
    const start = dep === null ? null : dep + delay;
    const gap = !first && free !== null && start !== null ? Math.max(0, start - free) : null;
    const min = leg.status === 'cancelled' ? 0 : leg.min;
    // Waiting time, plus this leg. An unknown wait still includes the delay.
    const spent = min + (first || gap === null ? delay : gap);
    if (leg.status === 'cancelled') free = start;
    else if (leg.status === 'returned') free = start === null ? null : start + min;
    else free = arrives(leg) === null ? null : arrives(leg) + delay;
    first = false;
    return { leg, gap, spent };
  });
}

/** Minutes later than first planned that you got there, or null if the times are not known. */
function lateness(legs, done) {
  const planned = legs.filter(l => !l.rebookedFor).at(-1), last = done.at(-1);
  if (!planned || !last || !near(planned.to, last.to)) return null;
  const then = arrives(planned), now = arrives(last);
  if (then !== null && now !== null) return now + (last.delay || 0) - then;
  return planned === last ? last.delay || 0 : null;
}

/**
 * After something went wrong: the first stretch of the plan that nothing covers yet, or null.
 * `like` is the leg originally planned for it, and `cause` the leg whose trouble led to it.
 */
export function gapIn(legs) {
  const broken = [...legs].reverse().find(l => l.status);
  if (!broken) return null;
  const planned = legs.filter(l => !l.rebookedFor);
  const plan = planned.length ? planned : legs;
  const on = legs.filter(travelled);
  let at = on[0]?.rebookedFor ? on[0].from : plan[0].from, after = null, to = null;
  for (const leg of on) {
    if (!near(at, leg.from)) { to = leg.from; break; }
    at = leg.to; after = leg.id;
  }
  const open = !to; // nothing still booked beyond the gap
  const end = plan[plan.length - 1].to;
  if (open && !near(at, end)) to = end;
  if (!to) return null;
  const like = plan.find(p => p.status && near(p.from, at) && (open || near(p.to, to))) || null;
  return { from: at, to: like ? like.to : to, after, like, cause: broken.status === 'missed' ? broken.missedBy : broken.id };
}

/** Time needed to change: a flight wants longer than a train. */
const changeTime = next => (isFlight(next) ? 45 : 10);

/**
 * If leg `id` ran `minutes` late, how would the next leg still booked look?
 * `spare` is null when the times are not known; `safe` means there is no need to ask.
 */
export function onwardAfter(legs, id, minutes) {
  const at = legs.findIndex(l => l.id === id);
  const next = legs.slice(at + 1).find(travelled);
  if (!next) return null;
  const lands = arrives(legs[at]), leaves = departs(next);
  const spare = lands === null || leaves === null ? null : leaves + (next.delay || 0) - (lands + minutes);
  return { next, spare, safe: spare !== null && spare >= changeTime(next) };
}

export function toJourney(id, group) {
  const legs = orderLegs(group);
  const done = legs.filter(travelled);
  const went = done.length ? done : legs;
  const hop = done.at(-1)?.hop || null;
  const moved = legs.filter(l => !l.status || l.status === 'returned');
  const line = timeline(legs);
  // The kind of journey is that of its longest leg, so a drive to the airport does not make a flight a drive.
  const main = [...went].sort((a, b) => b.km - a.km)[0];
  const spots = went.slice(0, -1).map(l => l.to);
  const gap = gapIn(legs);
  return {
    id, legs, done, hop, gap,
    mode: modeOf(main),
    date: legs[0].date,
    // Until the way round a cancelled first leg is added, the journey still starts where it was meant to.
    from: gap && !gap.after ? legs[0].from : went[0].from,
    to: hop || went[went.length - 1].to,
    layovers: hop ? [...spots, went[went.length - 1].to] : spots,
    km: moved.reduce((s, l) => s + l.km, 0),
    min: line.reduce((s, x) => s + x.spent, 0),
    reached: done.length > 0,
    delay: legs.reduce((s, l) => s + (l.status ? 0 : l.delay || 0), 0),
    disrupted: legs.some(l => l.status || l.delay),
    late: !gap && legs.some(l => l.status || l.delay) ? lateness(legs, done) : null,
  };
}

/** Legs with the same journeyId become one journey. */
export function toJourneys(flights) {
  const groups = new Map();
  for (const f of flights) {
    const key = f.journeyId || f.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  return [...groups.entries()].map(([id, group]) => toJourney(id, group))
    .sort((a, b) => sortKey(a.legs[0]).localeCompare(sortKey(b.legs[0])));
}

/** Returns a new flight list with the chosen flights (and their existing legs) joined. */
export function connectFlights(flights, ids, newId) {
  const chosen = flights.filter(f => ids.includes(f.id));
  if (chosen.length !== new Set(ids).size) return { error: 'One of those flights no longer exists.' };
  const journeys = new Set(chosen.map(f => f.journeyId).filter(Boolean));
  const all = flights.filter(f => ids.includes(f.id) || journeys.has(f.journeyId));
  const check = checkConnection(all);
  if (!check.ok) return { error: check.reason };
  const members = new Set(all.map(f => f.id));
  // The new order comes from the airports, so forget any order the legs had before.
  return { flights: flights.map(f => members.has(f.id) ? { ...f, journeyId: newId, seq: undefined } : f) };
}

export function splitJourney(flights, journeyId) {
  return flights.map(f => f.journeyId === journeyId ? { ...f, journeyId: null, seq: undefined } : f);
}

/** Deleting a leg splits its journey if what is left no longer connects. */
export function removeFlight(flights, id) {
  const gone = flights.find(f => f.id === id);
  const rest = flights.filter(f => f.id !== id);
  if (!gone?.journeyId) return rest;
  const left = rest.filter(f => f.journeyId === gone.journeyId);
  // A journey you built yourself stays together; a connection must still connect.
  const holds = left.length >= 2 && (left.every(l => Number.isInteger(l.seq)) || checkConnection(left).ok);
  return holds ? rest : splitJourney(rest, gone.journeyId);
}

/** Existing flights that could be joined to this one. */
export function connectionCandidates(flights, flight) {
  const own = flights.filter(f => f.id === flight.id || (flight.journeyId && f.journeyId === flight.journeyId));
  return flights.filter(other => {
    if (own.some(o => o.id === other.id) || other.status || flight.status) return false;
    const theirs = other.journeyId ? flights.filter(f => f.journeyId === other.journeyId) : [other];
    return checkConnection([...own, ...theirs]).ok;
  });
}

// ---- building and changing journeys. The app and the server share these.

export const MAX_LEGS = 10;

export const sameTrip = (a, b) => modeOf(a) === modeOf(b) && a.date === b.date && a.number === b.number &&
  label(a.from) === label(b.from) && label(a.to) === label(b.to) && (a.depLocal || '') === (b.depLocal || '');

const without = (leg, ...keys) => Object.fromEntries(Object.entries(leg).filter(([k]) => !keys.includes(k)));

/** New legs, reusing any that are already saved on their own so that adding twice does no harm. */
function addJourney(flights, legs, newId) {
  if (!legs.length) return { error: 'Add at least one leg.' };
  if (legs.length > MAX_LEGS) return { error: `A journey can have at most ${MAX_LEGS} legs.` };
  if (legs.length > 1 && near(legs[0].from, (legs.at(-1).hop || legs.at(-1).to))) {
    return { error: 'This ends where it started. Add the way back as its own journey.' };
  }
  const saved = legs.map(leg => flights.find(f => !f.status && sameTrip(f, leg)));
  if (saved.every(Boolean)) return { error: 'You have already added that one.', status: 409 };
  if (saved.some(f => f?.journeyId)) return { error: 'One of those legs is already part of another journey.', status: 409 };
  const journeyId = legs.length > 1 ? newId() : null;
  const built = legs.map((leg, i) => ({
    ...(saved[i] || leg), id: saved[i]?.id || newId(), journeyId,
    ...(journeyId ? { seq: i } : {}), ...(leg.hop ? { hop: leg.hop } : {}),
  }));
  return { flights: [...flights.filter(f => !built.some(b => b.id === f.id)), ...built], added: built };
}

/**
 * change.action is 'add' {legs}, or one of these about the saved leg change.id:
 * 'delay' {minutes, missed}, 'cancel' {how: 'before'|'returned', missed}, 'replace' {legs}, 'hop' {place}, 'reset'.
 * `missed` says the legs still to come after this one are lost.
 */
export function changeJourney(flights, change, newId) {
  if (change.action === 'add') return addJourney(flights, change.legs, newId);
  const leg = flights.find(f => f.id === change.id);
  if (!leg) return { error: 'That trip no longer exists.', status: 404 };
  const key = leg.journeyId;
  let legs = orderLegs(key ? flights.filter(f => f.journeyId === key) : [leg]).map(l => ({ ...l }));
  const hop = legs.find(l => l.hop)?.hop;
  const at = legs.findIndex(l => l.id === leg.id);
  const target = legs[at];
  const loseRest = () => {
    for (const l of legs.slice(at + 1)) if (!l.status) Object.assign(l, { status: 'missed', missedBy: target.id });
  };

  if (change.action === 'delay') {
    const minutes = Math.round(change.minutes);
    if (!(minutes >= 0 && minutes <= 14400)) return { error: 'A delay can be up to ten days.' };
    target.delay = minutes || undefined;
    if (change.missed) loseRest();
  } else if (change.action === 'cancel') {
    if (change.how !== 'before' && change.how !== 'returned') return { error: 'Say how it was cancelled.' };
    Object.assign(target, { status: change.how === 'before' ? 'cancelled' : 'returned', missedBy: undefined });
    if (change.missed) loseRest();
  } else if (change.action === 'replace') {
    if (!change.legs.length) return { error: 'Add at least one leg.' };
    if (legs.length + change.legs.length > MAX_LEGS * 2) return { error: 'That journey is full.' };
    // The new legs fill the first uncovered stretch: after what gets you there, before whatever is still on.
    const gap = gapIn(legs);
    let spot = gap ? (gap.after ? legs.findIndex(l => l.id === gap.after) + 1 : 0) : at + 1;
    while (spot < legs.length && legs[spot].status) spot++;
    const added = change.legs.map(l => ({ ...l, id: newId(), rebookedFor: target.id }));
    legs.splice(spot, 0, ...added);
    // Arriving too late for something still booked loses it.
    if (change.missed) {
      for (const l of legs.slice(spot + added.length)) if (!l.status) Object.assign(l, { status: 'missed', missedBy: target.id });
    }
  } else if (change.action === 'hop') {
    const last = legs.filter(travelled).at(-1);
    if (!last) return { error: 'That journey did not get anywhere.' };
    for (const l of legs) l.hop = undefined;
    last.hop = change.place || undefined;
  } else if (change.action === 'reset') {
    // Undo this leg's trouble, and with it whatever was added or lost because of it.
    const gone = new Set();
    for (let more = true; more;) {
      more = false;
      for (const l of legs) {
        if (!gone.has(l.id) && (l.rebookedFor === target.id || gone.has(l.rebookedFor))) { gone.add(l.id); more = true; }
      }
    }
    legs = legs.filter(l => !gone.has(l.id));
    Object.assign(target, { delay: undefined, status: undefined, missedBy: undefined });
    for (const l of legs) if (l.missedBy === target.id) Object.assign(l, { status: undefined, missedBy: undefined });
  } else return { error: 'Unknown change.' };

  // A short hop waits at the end of the plan, so it only counts once you get that far. New legs or an
  // undo change where the end is, so it moves there with them.
  if (hop && (change.action === 'replace' || change.action === 'reset')) {
    for (const l of legs) l.hop = undefined;
    legs.at(-1).hop = hop;
  }
  const journeyId = legs.length > 1 ? key || newId() : null;
  const built = legs.map((l, i) => Object.fromEntries(Object.entries({ ...l, journeyId, seq: journeyId ? i : undefined })
    .filter(([, v]) => v !== undefined)));
  const old = new Set(key ? flights.filter(f => f.journeyId === key).map(f => f.id) : [leg.id]);
  return { flights: [...flights.filter(f => !old.has(f.id)), ...built] };
}

// ---- periods: {type:'month', key:'2026-03'} | {type:'year', key:'2026'} | {type:'all', key:''}

export const inPeriod = (date, period) => date.startsWith(period.key);

export function shiftPeriod(period, step) {
  if (period.type === 'all') return period;
  if (period.type === 'year') return { type: 'year', key: String(+period.key + step) };
  const [y, m] = period.key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + step, 1));
  return { type: 'month', key: d.toISOString().slice(0, 7) };
}

export function periodLabel(period) {
  if (period.type === 'all') return 'All time';
  if (period.type === 'year') return period.key;
  return new Date(period.key + '-01T00:00:00Z').toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const tally = (map, key, item) => {
  if (!key) return;
  const entry = map.get(key) || { key, count: 0, item };
  entry.count++;
  map.set(key, entry);
};
const ranked = map => [...map.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

export function countryCodes(journeys, countLayovers) {
  const set = new Set();
  for (const j of journeys) {
    if (!j.reached) continue;
    const points = countLayovers ? [...j.done.flatMap(l => [l.from, l.to]), j.to] : [j.from, j.to];
    for (const p of points) if (p.cc) set.add(p.cc);
  }
  return set;
}

export function stats(flights, period, { today, home = null, countLayovers = false }) {
  const flown = toJourneys(flights).filter(j => j.date <= today);
  const all = flown.filter(j => inPeriod(j.date, period)); // including cancelled ones
  const journeys = all.filter(j => j.reached);
  const legs = journeys.flatMap(j => j.done);
  const flightLegs = legs.filter(isFlight);
  const airports = new Map(), airlines = new Map(), aircraft = new Map(), routes = new Map(), months = new Map(), modes = new Map();
  for (const l of flightLegs) {
    tally(airports, l.from.iata, l.from);
    tally(airports, l.to.iata, l.to);
    tally(airlines, l.airline);
    tally(aircraft, l.aircraft);
  }
  for (const j of journeys) {
    tally(routes, [label(j.from), label(j.to)].sort().join(' – '));
    tally(months, j.date.slice(0, 7));
    for (const key of new Set(j.done.map(modeOf))) {
      const entry = modes.get(key) || { key, count: 0, km: 0, min: 0 };
      const mine = j.done.filter(l => modeOf(l) === key);
      entry.count++; entry.km += mine.reduce((s, l) => s + l.km, 0); entry.min += mine.reduce((s, l) => s + l.min, 0);
      modes.set(key, entry);
    }
  }
  const countries = countryCodes(journeys, countLayovers);
  const before = period.type === 'all' ? new Set()
    : countryCodes(flown.filter(j => j.date < period.key), countLayovers);
  const flightJourneys = journeys.filter(j => j.done.some(isFlight));
  const byKm = [...(flightJourneys.length ? flightJourneys : journeys)].sort((a, b) => b.km - a.km);
  let furthest = null;
  if (home) {
    for (const j of journeys) for (const p of [j.from, j.to]) {
      const km = distanceKm(home, p);
      if (!furthest || km > furthest.km) furthest = { airport: p, km };
    }
  }
  return {
    all, journeys, legs, flightLegs,
    delayMin: all.reduce((s, j) => s + j.delay, 0),
    cancelled: all.flatMap(j => j.legs).filter(l => l.status === 'cancelled' || l.status === 'returned').length,
    trips: journeys.length,
    flights: flightJourneys.length,
    modes: [...modes.values()].sort((a, b) => b.count - a.count || b.km - a.km),
    km: journeys.reduce((s, j) => s + j.km, 0),
    min: journeys.reduce((s, j) => s + j.min, 0),
    countries: [...countries].sort(),
    newCountries: [...countries].filter(c => !before.has(c)).sort(),
    airports: ranked(airports),
    topAirport: ranked(airports).find(a => a.key !== home?.iata) || null,
    airlines: ranked(airlines),
    aircraft: ranked(aircraft),
    routes: ranked(routes),
    busiestMonth: ranked(months)[0] || null,
    longest: byKm[0] || null,
    shortest: byKm[byKm.length - 1] || null,
    furthest: furthest && furthest.km > 1 ? furthest : null,
  };
}

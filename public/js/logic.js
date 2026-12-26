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

/** Put legs in flying order. Manual flights may have no times, so follow the airports. */
export function orderLegs(legs) {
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

/** Flights with the same journeyId become one journey. */
export function toJourneys(flights) {
  const groups = new Map();
  for (const f of flights) {
    const key = f.journeyId || f.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  return [...groups.entries()].map(([id, group]) => {
    const legs = orderLegs(group);
    return {
      id, legs,
      date: legs[0].date,
      from: legs[0].from,
      to: legs[legs.length - 1].to,
      layovers: legs.slice(0, -1).map(l => l.to),
      km: legs.reduce((s, l) => s + l.km, 0),
      min: legs.reduce((s, l) => s + l.min, 0),
    };
  }).sort((a, b) => sortKey(a.legs[0]).localeCompare(sortKey(b.legs[0])));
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
  return { flights: flights.map(f => members.has(f.id) ? { ...f, journeyId: newId } : f) };
}

export function splitJourney(flights, journeyId) {
  return flights.map(f => f.journeyId === journeyId ? { ...f, journeyId: null } : f);
}

/** Deleting a leg splits its journey if what is left no longer connects. */
export function removeFlight(flights, id) {
  const gone = flights.find(f => f.id === id);
  const rest = flights.filter(f => f.id !== id);
  if (!gone?.journeyId) return rest;
  const left = rest.filter(f => f.journeyId === gone.journeyId);
  return left.length >= 2 && checkConnection(left).ok ? rest : splitJourney(rest, gone.journeyId);
}

/** Existing flights that could be joined to this one. */
export function connectionCandidates(flights, flight) {
  const own = flights.filter(f => f.id === flight.id || (flight.journeyId && f.journeyId === flight.journeyId));
  return flights.filter(other => {
    if (own.some(o => o.id === other.id)) return false;
    const theirs = other.journeyId ? flights.filter(f => f.journeyId === other.journeyId) : [other];
    return checkConnection([...own, ...theirs]).ok;
  });
}

/**
 * Matches airplane mode recordings to flights, and uses the measured time for each match.
 * Each recording is {start, end} in milliseconds, and is used for one flight at most.
 */
export function applyTimings(flights, timings) {
  const HOUR = 36e5;
  const pairs = [];
  for (const f of flights.filter(isFlight)) {
    timings.forEach((t, i) => {
      const min = (t.end - t.start) / 6e4;
      // Too short to be this flight, or so long that it covers much more than it.
      if (min < f.min * 0.7 || min > f.min + 240) return;
      let gap;
      if (f.depUtc) {
        gap = t.start - Date.parse(f.depUtc);
        if (gap < -3 * HOUR || gap > 8 * HOUR) return; // boarding early, or delayed
      } else {
        // No scheduled time: the day has to fit, allowing for time zones.
        gap = t.start - Date.parse(`${f.date}T12:00:00Z`);
        if (Math.abs(gap) > 26 * HOUR) return;
      }
      pairs.push({ id: f.id, i, score: Math.abs(gap) / HOUR + Math.abs(min - f.min) / 60 });
    });
  }
  const best = new Map(), used = new Set();
  for (const p of pairs.sort((a, b) => a.score - b.score)) {
    if (best.has(p.id) || used.has(p.i)) continue;
    best.set(p.id, timings[p.i]); used.add(p.i);
  }
  return flights.map(f => {
    const t = best.get(f.id);
    return t ? { ...f, min: Math.round((t.end - t.start) / 6e4), scheduledMin: f.min, minEstimated: false, measured: true } : f;
  });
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
    const points = countLayovers ? j.legs.flatMap(l => [l.from, l.to]) : [j.from, j.to];
    for (const p of points) if (p.cc) set.add(p.cc);
  }
  return set;
}

export function stats(flights, period, { today, home = null, countLayovers = false }) {
  const flown = toJourneys(flights.filter(f => f.date <= today));
  const journeys = flown.filter(j => inPeriod(j.date, period));
  const legs = journeys.flatMap(j => j.legs);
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
    const key = modeOf(j.legs[0]);
    const entry = modes.get(key) || { key, count: 0, km: 0, min: 0 };
    entry.count++; entry.km += j.km; entry.min += j.min;
    modes.set(key, entry);
  }
  const countries = countryCodes(journeys, countLayovers);
  const before = period.type === 'all' ? new Set()
    : countryCodes(flown.filter(j => j.date < period.key), countLayovers);
  const flightJourneys = journeys.filter(j => isFlight(j.legs[0]));
  const byKm = [...(flightJourneys.length ? flightJourneys : journeys)].sort((a, b) => b.km - a.km);
  let furthest = null;
  if (home) {
    for (const j of journeys) for (const p of [j.from, j.to]) {
      const km = distanceKm(home, p);
      if (!furthest || km > furthest.km) furthest = { airport: p, km };
    }
  }
  return {
    journeys, legs, flightLegs,
    trips: journeys.length,
    flights: flightJourneys.length,
    modes: [...modes.values()].sort((a, b) => b.count - a.count || b.km - a.km),
    km: legs.reduce((s, l) => s + l.km, 0),
    min: legs.reduce((s, l) => s + l.min, 0),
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

// Never trust what the browser sends: rebuild each flight field by field.
import { distanceKm, estimateTrip, MODES } from '../public/js/logic.js';
import { toTimes, uniqueTimes } from '../public/js/people.js';

const text = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const time = v => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
const instant = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const coord = (v, max) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;

function place(p, mode) {
  if (!p || !coord(p.lat, 90) || !coord(p.lon, 180)) return null;
  const flight = mode === 'flight';
  if (flight ? !/^[A-Z]{3}$/.test(p.iata) : !text(p.city) && !text(p.name)) return null;
  return {
    iata: flight ? p.iata : '', name: text(p.name), city: text(p.city),
    cc: /^[A-Z]{2}$/.test(p.cc) ? p.cc : '', lat: p.lat, lon: p.lon,
  };
}

export { isDate };
export const cleanHop = p => place(p, 'car');

const tagId = v => typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v);
export const cleanWith = v => [...new Set(Array.isArray(v) ? v : [])].filter(tagId).slice(0, 30);

/** People, groups of them, and who each country was visited with. */
export function cleanSocial(input) {
  const named = (list, max) => (Array.isArray(list) ? list : []).slice(0, max)
    .filter(x => x && tagId(x.id) && text(x.name, 40));
  // `friend` is the friend code of the account this tag stands for.
  const people = named(input?.people, 100).map(p => ({ id: p.id, name: text(p.name, 40),
    ...(/^[A-HJ-NP-Z2-9]{8}$/.test(p.friend) ? { friend: p.friend } : {}) }));
  const known = new Set(people.map(p => p.id));
  const only = ids => cleanWith(ids).filter(id => known.has(id));
  const groups = named(input?.groups, 50).map(g => ({ id: g.id, name: text(g.name, 40), members: only(g.members) }));
  // One set of people per different time. Saved data from before had a single list of ids.
  const times = value => uniqueTimes(toTimes(Array.isArray(value) ? value : []).slice(0, 20).map(only));
  const countries = Object.fromEntries(Object.entries(input?.countries || {}).slice(0, 300)
    .filter(([code]) => /^[A-Z]{2}$/.test(code)).map(([code, value]) => [code, times(value)])
    .filter(([, list]) => list.some(ids => ids.length)));
  return { people, groups, countries };
}

export function cleanFlight(input) {
  const mode = input?.mode || 'flight';
  if (!Object.hasOwn(MODES, mode)) return null;
  const from = place(input?.from, mode), to = place(input?.to, mode);
  if (!from || !to || !isDate(input.date)) return null;
  const straight = distanceKm(from, to);
  if (mode === 'flight' ? from.iata === to.iata : straight < 0.3) return null;
  const guess = estimateTrip(mode, straight);
  let depUtc = instant(input.depUtc), arrUtc = instant(input.arrUtc);
  const timed = depUtc && arrUtc ? Math.round((Date.parse(arrUtc) - Date.parse(depUtc)) / 60000) : 0;
  const believable = timed >= (mode === 'flight' ? 10 : 1) && timed <= (mode === 'flight' ? 24 : 72) * 60;
  if (!believable) { depUtc = null; arrUtc = null; }
  return {
    mode,
    number: text(input.number, 8).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    date: input.date, from, to,
    depLocal: time(input.depLocal), arrLocal: time(input.arrLocal), depUtc, arrUtc,
    airline: text(input.airline), aircraft: text(input.aircraft), reg: text(input.reg, 12),
    km: guess.km, min: believable ? timed : guess.min, minEstimated: !believable,
    source: ['api', 'ticket'].includes(input.source) ? input.source : 'manual',
    with: cleanWith(input.with),
    // A short hop on from where this leg lands. Delays and cancellations are only set by a later change.
    ...(place(input.hop, 'car') ? { hop: place(input.hop, 'car') } : {}),
  };
}

// Never trust what the browser sends: rebuild each flight field by field.
import { distanceKm, estimateTrip, MODES } from '../public/js/logic.js';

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
  };
}

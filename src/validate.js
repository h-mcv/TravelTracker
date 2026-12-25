// Never trust what the browser sends: rebuild each flight field by field.
import { distanceKm, estimateMinutes } from '../public/js/logic.js';

const text = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const time = v => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
const instant = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const coord = (v, max) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;

function airport(a) {
  if (!a || !/^[A-Z]{3}$/.test(a.iata) || !coord(a.lat, 90) || !coord(a.lon, 180)) return null;
  return {
    iata: a.iata, name: text(a.name), city: text(a.city),
    cc: /^[A-Z]{2}$/.test(a.cc) ? a.cc : '', lat: a.lat, lon: a.lon,
  };
}

export { isDate };

export function cleanFlight(input) {
  const from = airport(input?.from), to = airport(input?.to);
  if (!from || !to) return null;
  if (from.iata === to.iata || !isDate(input.date)) return null;
  const km = Math.round(distanceKm(from, to));
  let depUtc = instant(input.depUtc), arrUtc = instant(input.arrUtc);
  const timed = depUtc && arrUtc ? Math.round((Date.parse(arrUtc) - Date.parse(depUtc)) / 60000) : 0;
  const believable = timed >= 10 && timed <= 24 * 60;
  if (!believable) { depUtc = null; arrUtc = null; }
  return {
    number: text(input.number, 8).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    date: input.date, from, to,
    depLocal: time(input.depLocal), arrLocal: time(input.arrLocal), depUtc, arrUtc,
    airline: text(input.airline), aircraft: text(input.aircraft), reg: text(input.reg, 12),
    km, min: believable ? timed : estimateMinutes(km), minEstimated: !believable,
    source: input.source === 'api' ? 'api' : 'manual',
  };
}

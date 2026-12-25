// Looks a flight up on AeroDataBox and turns the reply into our flight shape.

const PROVIDERS = {
  rapidapi: {
    base: 'https://aerodatabox.p.rapidapi.com',
    headers: key => ({ 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' }),
  },
  apimarket: {
    base: 'https://prod.api.market/api/v1/aedbx/aerodatabox',
    headers: key => ({ 'x-api-market-key': key }),
  },
};

export class LookupError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const airport = a => ({
  iata: a?.iata || '',
  icao: a?.icao || '',
  name: a?.name || '',
  city: a?.municipalityName || a?.shortName || '',
  cc: a?.countryCode || '',
  lat: a?.location?.lat ?? null,
  lon: a?.location?.lon ?? null,
});

// Times arrive as "2026-03-05 08:55+01:00" (local) and "2026-03-05 07:55Z" (utc).
const clock = side => (side?.revisedTime?.local || side?.scheduledTime?.local || '').slice(11, 16) || null;
const instant = side => {
  const raw = side?.revisedTime?.utc || side?.scheduledTime?.utc;
  const ms = raw ? Date.parse(raw.replace(' ', 'T')) : NaN;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

export function normalise(item, date) {
  return {
    number: (item.number || '').replace(/\s+/g, ''),
    date: (item.departure?.scheduledTime?.local || '').slice(0, 10) || date,
    status: item.status || '',
    from: airport(item.departure?.airport),
    to: airport(item.arrival?.airport),
    depLocal: clock(item.departure),
    arrLocal: clock(item.arrival),
    depUtc: instant(item.departure),
    arrUtc: instant(item.arrival),
    airline: item.airline?.name || '',
    aircraft: item.aircraft?.model || '',
    reg: item.aircraft?.reg || '',
  };
}

export async function lookupFlight(env, number, date) {
  const provider = PROVIDERS[env.AERODATABOX_PROVIDER || 'rapidapi'];
  if (!provider || !env.AERODATABOX_KEY) throw new LookupError('Flight lookup is not set up yet.', 503);
  const base = env.AERODATABOX_BASE || provider.base;
  const url = `${base}/flights/number/${encodeURIComponent(number)}/${date}?dateLocalRole=Departure`;
  let res;
  try {
    res = await fetch(url, { headers: provider.headers(env.AERODATABOX_KEY), signal: AbortSignal.timeout(15000) });
  } catch {
    throw new LookupError('The flight data service did not answer. Try again shortly.', 502);
  }
  if (res.status === 204 || res.status === 404) return [];
  if (res.status === 429) throw new LookupError('The monthly flight lookup allowance is used up. You can still enter flights by hand.', 429);
  if (res.status === 400) throw new LookupError('No data for that date. Lookups only reach about a year back, so enter older flights by hand.', 422);
  if (res.status === 401 || res.status === 403) throw new LookupError('The flight data key was rejected. Check the key and provider settings.', 502);
  if (!res.ok) throw new LookupError(`The flight data service returned an error (${res.status}).`, 502);
  const text = await res.text();
  const items = text ? JSON.parse(text) : [];
  return (Array.isArray(items) ? items : []).map(i => normalise(i, date));
}

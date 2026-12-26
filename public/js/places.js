// Finds towns, stations and ports with Photon, a free OpenStreetMap search.
const KINDS = { city: 3, town: 3, village: 2, station: 3, ferry_terminal: 3, bus_station: 3, hamlet: 1 };

export async function searchPlaces(query) {
  if (query.trim().length < 2) return [];
  const res = await fetch(`https://photon.komoot.io/api/?lang=en&limit=10&q=${encodeURIComponent(query.trim())}`);
  if (!res.ok) throw new Error('Place search is not answering.');
  const seen = new Set();
  return (await res.json()).features.map(({ properties: p, geometry }) => ({
    iata: '', name: p.name || '', city: p.name || '', cc: (p.countrycode || '').toUpperCase(),
    lat: geometry.coordinates[1], lon: geometry.coordinates[0],
    detail: [p.city !== p.name && p.city, p.county || p.state, p.country].filter(Boolean).join(', '),
    rank: KINDS[p.osm_value] || 0,
  })).filter(p => {
    const key = `${p.name} ${p.detail}`;
    return p.name && !seen.has(key) && seen.add(key);
  }).sort((a, b) => b.rank - a.rank).slice(0, 6);
}

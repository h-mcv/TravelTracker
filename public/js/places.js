// Finds towns, stations and ports with Photon, a free OpenStreetMap search.
const KINDS = { city: 3, town: 3, village: 2, station: 3, ferry_terminal: 3, bus_station: 3, hamlet: 1 };

const STOPS = { train: 'railway:station', ferry: 'amenity:ferry_terminal', bus: 'amenity:bus_station' };

/** What is at a point: the nearby station, port or bus station, then the town itself. */
export async function placesAt({ lat, lon }, mode) {
  const reverse = async extra => {
    const res = await fetch(`https://photon.komoot.io/reverse?lang=en&limit=1&lat=${lat}&lon=${lon}${extra}`);
    if (!res.ok) throw new Error('Place search is not answering.');
    return (await res.json()).features[0];
  };
  const [stop, spot] = await Promise.all([STOPS[mode] ? reverse(`&osm_tag=${STOPS[mode]}&radius=10`) : null, reverse('')]);
  const place = (feature, name) => {
    const p = feature.properties;
    return { iata: '', name, city: name, cc: (p.countrycode || '').toUpperCase(), lat: feature.geometry.coordinates[1],
      lon: feature.geometry.coordinates[0], detail: [p.county || p.state, p.country].filter(Boolean).join(', ') };
  };
  const found = [];
  if (stop) {
    const p = stop.properties;
    // Ferry berths are often only numbered, so the harbour town is the useful name.
    found.push(place(stop, mode === 'ferry' ? p.city || p.name : p.name || p.city));
  }
  if (spot) {
    const p = spot.properties;
    const town = p.city || p.locality || p.district || p.name || p.county;
    // Keep the point where the person is, not the nearest shop or street.
    if (town && town !== found[0]?.name) found.push({ ...place(spot, town), lat, lon });
  }
  return found.filter(p => p.name);
}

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

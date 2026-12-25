let list;
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export async function loadAirports() {
  list ||= fetch('data/airports.json').then(r => r.json()).then(rows => rows.map(
    ([iata, icao, name, city, cc, lat, lon, size]) => ({ iata, icao, name, city, cc, lat, lon, size, search: plain(`${city} ${name}`) })));
  return list;
}

export function searchAirports(airports, query, max = 6) {
  const q = plain(query.trim());
  if (q.length < 2) return [];
  const score = a => {
    if (a.iata.toLowerCase() === q) return 100;
    if (plain(a.city) === q) return 50 + a.size;
    if (a.search.startsWith(q)) return 30 + a.size;
    if (a.search.includes(' ' + q)) return 20 + a.size;
    return a.search.includes(q) ? 10 + a.size : 0;
  };
  return airports.map(a => [score(a), a]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, max).map(x => x[1]);
}

/** The lookup service sometimes leaves out coordinates or country, so fill them in. */
export function completeAirport(airports, a) {
  const known = airports.find(x => x.iata === a.iata) || (a.icao && airports.find(x => x.icao === a.icao));
  if (!known) return a;
  return { ...a, iata: known.iata, name: a.name || known.name, city: a.city || known.city, cc: a.cc || known.cc,
    lat: a.lat ?? known.lat, lon: a.lon ?? known.lon };
}

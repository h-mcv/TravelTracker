// Regenerates public/data/* and public/vendor/geo.js.
// Usage: node scripts/build-data.mjs path/to/airports.csv   (OurAirports, public domain)
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url).pathname;

function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const [head, ...rows] = parseCsv(readFileSync(process.argv[2], 'utf8'));
const col = Object.fromEntries(head.map((h, i) => [h, i]));
const rank = { large_airport: 3, medium_airport: 2, small_airport: 1 };
const byIata = new Map();
for (const r of rows) {
  const iata = r[col.iata_code];
  const size = rank[r[col.type]];
  if (!/^[A-Z]{3}$/.test(iata || '') || !size) continue;
  if (size === 1 && r[col.scheduled_service] !== 'yes') continue;
  const entry = [iata, r[col.icao_code] || r[col.gps_code] || '', r[col.name], r[col.municipality],
    r[col.iso_country], +(+r[col.latitude_deg]).toFixed(4), +(+r[col.longitude_deg]).toFixed(4), size];
  const old = byIata.get(iata);
  if (!old || old[7] < size) byIata.set(iata, entry);
}
const airports = [...byIata.values()].sort((a, b) => b[7] - a[7] || a[0].localeCompare(b[0]));
writeFileSync(root + 'public/data/airports.json', JSON.stringify(airports));

const countries = require('i18n-iso-countries');
const numeric = {};
for (const a2 of Object.keys(countries.getAlpha2Codes())) numeric[a2] = countries.alpha2ToNumeric(a2);
writeFileSync(root + 'public/data/iso.json', JSON.stringify(numeric));

copyFileSync(root + 'node_modules/world-atlas/countries-50m.json', root + 'public/data/world.json');
copyFileSync(root + 'node_modules/world-atlas/countries-10m.json', root + 'public/data/world-10m.json');

await build({
  stdin: {
    contents: "export { geoPath, geoOrthographic, geoNaturalEarth1, geoInterpolate, geoDistance, geoGraticule10 } from 'd3-geo'; export { feature, mesh } from 'topojson-client';",
    resolveDir: root,
  },
  bundle: true, format: 'esm', minify: true, outfile: root + 'public/vendor/geo.js',
  legalComments: 'none',
  banner: { js: '/* d3-geo and topojson-client, ISC licence, (c) Mike Bostock */' },
});
console.log(`airports: ${airports.length}, countries: ${Object.keys(numeric).length}`);

// The World page: where you have been, from your trips and from before you started logging.
import { el, flag, countryName, plural } from './dom.js';
import { CONTINENTS, TOTAL, worldStats } from './continents.js';
import { countryCodes, toJourneys } from './logic.js';
import { openSheet } from './sheets.js';
import { play, flagSlide, globeSlide, counter } from './wrapped.js';

// Two opposite corners of each continent, for the map to zoom to.
const BOUNDS = {
  Africa: [-18, 37, 51, -35], Asia: [30, 55, 145, -10], Europe: [-24, 68, 40, 35], 'North America': [-135, 68, -58, 8],
  'South America': [-82, 12, -35, -55], Oceania: [112, -2, 179, -46], Antarctica: [-90, -62, 90, -88],
};
const byName = (a, b) => countryName(a).localeCompare(countryName(b));
let chosen = ''; // the continent being looked at, or '' for the whole world

function countrySlides(codes, fromTrips, year) {
  const w = worldStats(codes);
  const slide = (kicker, ...nodes) => ({ nodes: [el('div', { class: 'kicker' }, kicker), ...nodes.filter(Boolean)] });
  const most = [...w.continents].filter(c => c.of).sort((a, b) => b.been / b.of - a.been / a.of)[0];
  return [
    slide('Your world', el('div', { class: 'huge zoom' }, '🌍'), el('h2', {}, 'Everywhere you have been')),
    slide('You have been to', counter(w.countries), el('h2', {}, w.countries === 1 ? 'country' : 'countries'),
      el('p', {}, `That is ${w.percent}% of the world’s ${TOTAL}.`)),
    slide('Continents', el('div', { class: 'huge zoom' }, `${w.seen}/7`), el('p', {}, w.continents.filter(c => c.visited).map(c => c.name).join(', '))),
    slide('By continent', continentBars(w)),
    most.been ? slide('You know best', el('h2', { class: 'xl' }, most.name), el('p', {}, `${most.been} of ${most.of} countries.`)) : null,
    globeSlide({ legs: [], countries: codes, title: 'Your footprint' }),
    flagSlide({ countries: codes, newCountries: [] }),
    { waits: true, party: true, nodes: [el('div', { class: 'kicker' }, 'Countries wrapped'),
      el('div', { class: 'tiles' }, [[w.countries, 'countries'], [w.seen, 'continents'], [fromTrips, `from ${year} trips`], [TOTAL - w.countries, 'still to go']]
        .map(([v, name]) => el('div', { class: 'pop' }, el('b', { 'data-to': String(v) }, '0'), el('span', {}, name)))),
      el('div', { class: 'flags' }, codes.map(flag).join(' '))] },
  ].filter(Boolean);
}

const continentBars = w => el('div', { class: 'bars-list' }, w.continents.map(c => el('div', {},
  el('span', {}, c.name), el('em', {}, c.of ? `${c.been}/${c.of}` : c.visited ? 'Visited' : 'Not yet'),
  el('i', {}, el('u', { style: `width:${c.of ? c.been / c.of * 100 : c.visited ? 100 : 0}%` })))));

/** Countries from trips, plus the ones ticked by hand. */
function visited(app, today) {
  const flown = toJourneys(app.flights().filter(f => f.date <= today));
  const countLayovers = app.user().countLayovers;
  const travelled = countryCodes(flown, countLayovers);
  const mine = new Set(app.user().visited || []);
  const year = today.slice(0, 4);
  return { travelled, mine, year, codes: [...new Set([...travelled, ...mine])].sort(byName),
    thisYear: countryCodes(flown.filter(j => j.date.startsWith(year)), countLayovers).size };
}

const toggle = (app, code) => {
  const mine = new Set(app.user().visited || []);
  mine.has(code) ? mine.delete(code) : mine.add(code);
  return app.saveVisited([...mine]);
};

function countrySheet(app, today, code) {
  const { travelled, mine } = visited(app, today);
  const sheet = openSheet(`${flag(code)} ${countryName(code)}`);
  const been = travelled.has(code) || mine.has(code);
  sheet.show(el('p', { class: 'note' }, travelled.has(code) ? 'Counted from your trips.' : been ? 'You added this one.' : 'Not on your map yet.'),
    travelled.has(code) ? null : el('button', { class: been ? 'btn alt' : 'btn', onclick: () => { toggle(app, code); sheet.close(); } },
      been ? 'Remove it' : 'I have been here'));
}

/** Every country with a tick box, searchable. */
function listSheet(app, today, title, adding) {
  const sheet = openSheet(title);
  const search = el('input', { type: 'search', placeholder: 'Find a country', autocomplete: 'off' });
  const list = el('div');
  const draw = () => {
    const { travelled, mine } = visited(app, today);
    const has = c => travelled.has(c) || mine.has(c);
    const q = search.value.trim().toLowerCase();
    const rows = CONTINENTS.filter(c => !chosen || c.name === chosen).flatMap(c => {
      const codes = [...c.countries, ...c.territories].filter(x => countryName(x).toLowerCase().includes(q) && (adding || q || has(x))).sort(byName);
      return codes.length ? [el('h3', {}, c.name), ...codes.map(code => el('button', { class: `row${has(code) ? ' picked' : ''}`,
        'aria-pressed': String(has(code)), disabled: travelled.has(code), onclick: () => { toggle(app, code); draw(); } },
      el('span', {}, flag(code)), el('div', { class: 'grow' }, el('b', {}, countryName(code))),
      el('span', { class: 'dim' }, travelled.has(code) ? 'From trips' : mine.has(code) ? '✓' : '+')))] : [];
    });
    list.replaceChildren(...rows);
    if (!rows.length) list.append(el('p', { class: 'note' }, q ? 'No country by that name.' : 'Nothing here yet. Tap + to add one.'));
  };
  search.addEventListener('input', draw);
  sheet.show(search, list);
  draw();
}

/** What the map and the bottom panel show on the World page. */
export function worldView(app, today, redraw) {
  const { codes, travelled, year, thisYear } = visited(app, today);
  const w = worldStats(codes);
  const continent = w.continents.find(c => c.name === chosen);
  const stat = (value, name) => el('div', { class: 'stat' }, el('b', {}, value), el('span', {}, name));
  const chips = el('div', { class: 'chips' }, ['', ...CONTINENTS.map(c => c.name)].map(name => el('button', {
    class: name === chosen ? 'on' : '', onclick: () => { chosen = name; redraw(); } }, name || 'World')));
  const done = continent ? (continent.of ? continent.been / continent.of : Number(continent.visited)) : w.countries / TOTAL;
  const action = (name, onclick, off) => el('button', { onclick, disabled: off }, name);
  const [a, b, c, d] = BOUNDS[chosen] || [];

  // Keep the chosen chip on screen after the panel is rebuilt.
  requestAnimationFrame(() => { const on = chips.querySelector('.on'); if (on) chips.scrollLeft = on.offsetLeft - chips.clientWidth / 2 + on.clientWidth / 2; });

  return {
    map: { view: `world ${chosen}`, legs: [], future: [], home: null, countries: codes,
      focus: chosen ? [{ lon: a, lat: b }, { lon: c, lat: d }] : [],
      onCountry: code => countrySheet(app, today, code) },
    panel: [
      chips,
      el('div', { class: 'meter', role: 'img', 'aria-label': `${Math.round(done * 100)}% visited` }, el('u', { style: `width:${done * 100}%` })),
      continent ? el('div', { class: 'stats' }, stat(String(continent.been), continent.been === 1 ? 'country' : 'countries'),
        stat(String(continent.of), 'in total'), stat(`${Math.round(done * 100)}%`, 'seen'), stat(String(continent.of - continent.been), 'to go'))
        : el('div', { class: 'stats' }, stat(String(w.countries), w.countries === 1 ? 'country' : 'countries'),
          stat(`${w.percent}%`, 'of the world'), stat(`${w.seen}/7`, 'continents'), stat(String(thisYear), `in ${year}`)),
      el('div', { class: 'actions' },
        action('Countries', () => listSheet(app, today, chosen || 'Your countries')),
        action('Continents', () => openSheet('Continents').show(continentBars(w))),
        action('Wrapped', () => play(countrySlides(codes, thisYear, year)), !codes.length)),
      el('button', { class: 'plus', 'aria-label': 'Add a country', onclick: () => listSheet(app, today, 'Add countries', true) }, '+'),
    ],
  };
}

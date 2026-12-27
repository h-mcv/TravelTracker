// The World page: where you have been, from your trips and from before you started logging.
import { el, flag, countryName, plural } from './dom.js';
import { CONTINENTS, TOTAL, worldStats, matchesCountry } from './continents.js';
import { countryCodes, toJourneys } from './logic.js';
import { openSheet } from './sheets.js';
import { play, flagSlide, globeSlide, counter } from './wrapped.js';
import { whoChips, whoText, uniqueTimes, hasTime, withTime, withoutTime } from './people.js';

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
  const flown = toJourneys(app.flights()).filter(j => j.date <= today);
  const countLayovers = app.user().countLayovers;
  const travelled = countryCodes(flown, countLayovers);
  const mine = new Set(app.user().visited || []);
  const year = today.slice(0, 4);
  return { travelled, mine, year, codes: [...new Set([...travelled, ...mine])].sort(byName),
    thisYear: countryCodes(flown.filter(j => j.date.startsWith(year)), countLayovers).size };
}

/** Every country been to, from trips or ticked by hand. */
export const beenTo = (app, today) => visited(app, today).codes;

const toggle = (app, code) => {
  const mine = new Set(app.user().visited || []);
  mine.has(code) ? mine.delete(code) : mine.add(code);
  return app.saveVisited([...mine]);
};

/** The different sets of people on tagged trips to a country. */
const tripTimes = (app, today, code) => uniqueTimes(toJourneys(app.flights())
  .filter(j => j.date <= today && j.legs[0].with?.length && countryCodes([j], app.user().countLayovers).has(code)).map(j => j.legs[0].with));
const manualTimes = (app, code) => app.social().countries[code] || [];
const setTimes = (app, code, times) => app.saveSocial({ ...app.social(), countries: { ...app.social().countries, [code]: times } });
const timesText = (app, today, code) => uniqueTimes([...manualTimes(app, code), ...tripTimes(app, today, code)])
  .map(ids => whoText(app.social(), ids)).join(' · ');

/** One country: who you went with each time, and adding another time. */
function countrySheet(app, today, code, changed = () => {}) {
  const sheet = openSheet(`${flag(code)} ${countryName(code)}`);
  const picked = new Set();
  const draw = () => {
    const { travelled, mine } = visited(app, today);
    const been = travelled.has(code) || mine.has(code);
    if (!been) {
      return sheet.show(el('p', { class: 'note' }, 'Not on your map yet.'), el('button', { class: 'btn', onclick: () => {
        toggle(app, code); draw(); changed();
      } }, 'I have been here'));
    }
    const manual = manualTimes(app, code);
    const time = (ids, extra) => el('div', { class: 'row' }, el('div', { class: 'grow' }, el('b', {}, whoText(app.social(), ids))), extra);
    const chips = el('div', { class: 'who' });
    const drawChips = () => chips.replaceChildren(...whoChips(app.social(), picked, drawChips));
    drawChips();
    sheet.show(el('p', { class: 'note' }, travelled.has(code) ? 'Counted from your trips.' : 'You added this one.'),
      ...manual.map(ids => time(ids, el('button', { class: 'link-danger', onclick: () => {
        setTimes(app, code, withoutTime(manual, ids)); draw(); changed();
      } }, 'Remove'))),
      ...tripTimes(app, today, code).filter(ids => !hasTime(manual, ids)).map(ids => time(ids, el('span', { class: 'dim' }, 'From a trip'))),
      el('h3', {}, manual.length || tripTimes(app, today, code).length ? 'Another time' : 'Who with?'), chips,
      el('button', { class: 'btn', onclick: () => {
        setTimes(app, code, withTime(manual, [...picked])); picked.clear(); draw(); changed();
      } }, 'Add this time'),
      travelled.has(code) ? null : el('button', { class: 'btn danger', onclick: () => {
        toggle(app, code);
        if (manual.length) setTimes(app, code, []);
        sheet.close(); changed();
      } }, 'I have not been here'));
  };
  draw();
}

/** Full screen list of every country, for ticking off lots of them quickly. */
function openList(app, today) {
  const { travelled, mine } = visited(app, today);
  const has = c => travelled.has(c) || mine.has(c);
  const picked = new Set(); // who the next taps are for
  const tap = code => {
    const times = manualTimes(app, code);
    if (!picked.size) {
      if (travelled.has(code)) return;
      if (mine.has(code)) { mine.delete(code); if (times.length) setTimes(app, code, []); }
      else mine.add(code);
    } else {
      // Different people make another time. Tapping with the same people takes that time off again.
      const ids = [...picked];
      setTimes(app, code, hasTime(times, ids) ? withoutTime(times, ids) : withTime(times, ids));
      if (has(code)) return;
      mine.add(code);
    }
    app.saveVisited([...mine]);
  };
  const count = el('p', { class: 'note' });
  const recount = () => { count.textContent = `${plural(new Set([...travelled, ...mine]).size, 'country', 'countries')} ticked`; };
  // Rows are built once and changed in place, so the list never jumps while ticking.
  const groups = CONTINENTS.map(c => {
    const rows = [...c.countries, ...c.territories].sort(byName).map(code => {
      const mark = el('span', { class: 'tick' });
      const withWhom = el('small', {});
      const paint = () => {
        const who = has(code) ? timesText(app, today, code) : '';
        withWhom.textContent = who && `With ${who}`;
        if (who === 'Solo') withWhom.textContent = 'Solo';
        another.hidden = !has(code);
        row.classList.toggle('picked', has(code));
        row.setAttribute('aria-pressed', String(has(code)));
        mark.textContent = travelled.has(code) ? 'From trips' : has(code) ? '✓' : '';
      };
      const row = el('button', { class: 'country', onclick: () => { tap(code); paint(); recount(); } },
        el('span', {}, flag(code)), el('span', { class: 'grow' }, countryName(code), withWhom), mark);
      // The sheet can untick the country, so read the ticks again when it changes something.
      const another = el('button', { class: 'another', 'aria-label': `Another time in ${countryName(code)}`,
        onclick: () => countrySheet(app, today, code, () => {
          const now = visited(app, today).mine;
          now.has(code) ? mine.add(code) : mine.delete(code);
          paint(); recount();
        }) }, 'Another time');
      paint();
      return { row: el('div', { class: 'country-row' }, row, another), code, name: countryName(code) };
    });
    return { name: c.name, rows, node: el('section', {}, el('h3', {}, c.name), rows.map(r => r.row)) };
  });
  const none = el('p', { class: 'note', hidden: true }, 'No country by that name.');
  const filter = () => {
    const q = search.value.trim();
    body.classList.toggle('searching', !!q); // results only, without continent headings
    for (const g of groups) {
      for (const r of g.rows) r.row.hidden = !matchesCountry(r.code, r.name, q);
      g.node.hidden = g.rows.every(r => r.row.hidden);
    }
    none.hidden = groups.some(g => !g.node.hidden);
  };
  const search = el('input', { type: 'search', placeholder: 'Find a country', autocomplete: 'off', oninput: () => filter() });
  const body = el('div', { class: 'body' }, count, groups.map(g => g.node), none);
  const jumps = el('div', { class: 'chips' }, groups.map(g => el('button', { onclick: () => {
    search.value = ''; filter();
    g.node.scrollIntoView({ block: 'start' });
  } }, g.name)));
  const who = el('div', { class: 'who scroll' });
  const hint = el('p', { class: 'note' });
  const drawWho = () => {
    const social = app.social();
    who.replaceChildren(...whoChips(social, picked, drawWho));
    hint.textContent = picked.size ? `Tap a country you visited with ${whoText(social, [...picked])}.`
      : social.people.length ? 'Tap a country to tick it, or pick who you went with first.' : 'Add people in Settings to tag who you went with.';
  };
  drawWho();
  const overlay = el('div', { class: 'overlay list' },
    el('header', {}, el('h2', {}, 'Where have you been?'), el('button', { class: 'done', onclick: () => overlay.remove() }, 'Done')),
    el('div', { class: 'tools-row' }, who, search, jumps), hint, body);
  recount();
  document.body.append(overlay);
  if (chosen) groups.find(g => g.name === chosen).node.scrollIntoView({ block: 'start' });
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
        action('List', () => openList(app, today)),
        action('Continents', () => openSheet('Continents').show(continentBars(w))),
        action('Wrapped', () => play(countrySlides(codes, thisYear, year)), !codes.length)),
      el('button', { class: 'plus', 'aria-label': 'Add a country', onclick: () => openList(app, today) }, '+'),
    ],
  };
}

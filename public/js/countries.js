// The countries page: where you have been, from your trips and from before you started logging.
import { el, flag, countryName, plural } from './dom.js';
import { CONTINENTS, TOTAL, worldStats } from './continents.js';
import { countryCodes, toJourneys } from './logic.js';
import { loadWorld, setup, geoPath, geoNaturalEarth1 } from './map.js';
import { play, flagSlide, globeSlide, counter } from './wrapped.js';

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

export function openCountries(app, today) {
  const countLayovers = app.user().countLayovers;
  const flown = toJourneys(app.flights().filter(f => f.date <= today));
  const travelled = countryCodes(flown, countLayovers);
  const year = today.slice(0, 4);
  const thisYear = countryCodes(flown.filter(j => j.date.startsWith(year)), countLayovers).size;
  const mine = new Set(app.user().visited || []);
  const all = () => [...new Set([...travelled, ...mine])].sort((a, b) => countryName(a).localeCompare(countryName(b)));

  const canvas = el('canvas', { class: 'world', 'aria-label': 'Map of countries you have visited' });
  const summary = el('div');
  const error = el('p', { class: 'error' });
  const search = el('input', { type: 'search', placeholder: 'Find a country', autocomplete: 'off' });
  const list = el('div');
  let world, saving;

  const paint = () => {
    if (!world || !canvas.clientWidth) return;
    const { ctx, w, h } = setup(canvas);
    const path = geoPath(geoNaturalEarth1().fitExtent([[0, 0], [w, h]], { type: 'Sphere' }), ctx);
    const ids = new Set(all().map(c => world.iso[c]));
    for (const f of world.shapes) {
      ctx.beginPath(); path(f); ctx.fillStyle = ids.has(f.id) ? '#ffb547' : '#2a3558'; ctx.fill();
    }
    ctx.beginPath(); path(world.borders); ctx.strokeStyle = '#0b1020'; ctx.lineWidth = .4; ctx.stroke();
  };

  const stats = () => {
    const w = worldStats(all());
    const stat = (value, name) => el('div', { class: 'stat' }, el('b', {}, value), el('span', {}, name));
    summary.replaceChildren(el('div', { class: 'stats three' }, stat(String(w.countries), 'countries'),
      stat(`${w.percent}%`, 'of the world'), stat(`${w.seen}/7`, 'continents')), continentBars(w));
    paint();
  };

  const toggle = code => {
    mine.has(code) ? mine.delete(code) : mine.add(code);
    stats(); draw();
    clearTimeout(saving);
    saving = setTimeout(save, 600);
  };
  const save = () => {
    saving = null;
    app.saveVisited([...mine]).then(() => { error.textContent = ''; }, e => { error.textContent = `Not saved: ${e.message}`; });
  };

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...CONTINENTS.map(c => {
      const codes = [...c.countries, ...c.territories].filter(x => countryName(x).toLowerCase().includes(q))
        .sort((a, b) => countryName(a).localeCompare(countryName(b)));
      if (!codes.length) return null;
      const been = codes.filter(x => mine.has(x) || travelled.has(x)).length;
      const group = el('details', { open: !!q }, el('summary', {}, c.name, el('em', {}, plural(been, 'visited', 'visited'))),
        codes.map(code => el('button', { class: `country${mine.has(code) || travelled.has(code) ? ' picked' : ''}`,
          'aria-pressed': String(mine.has(code) || travelled.has(code)), disabled: travelled.has(code), onclick: () => toggle(code) },
        el('span', {}, flag(code)), el('span', { class: 'grow' }, countryName(code)),
        el('em', {}, travelled.has(code) ? 'From your trips' : mine.has(code) ? '✓' : '+'))));
      group.dataset.name = c.name;
      return group;
    }).filter(Boolean));
  };
  // Keep opened continents open when the list is redrawn.
  const redraw = draw;
  list.addEventListener('click', e => {
    const name = e.target.closest('details')?.dataset.name;
    if (name && e.target.closest('button')) queueMicrotask(() => { const d = list.querySelector(`[data-name="${name}"]`); if (d) d.open = true; });
  });
  search.addEventListener('input', redraw);

  const close = () => { if (saving) { clearTimeout(saving); save(); } overlay.remove(); };
  const overlay = el('div', { class: 'overlay page' },
    el('header', {}, el('h2', {}, 'Countries'), el('button', { class: 'x', 'aria-label': 'Close', onclick: close }, '×')),
    el('div', { class: 'body' }, canvas, summary,
      el('button', { class: 'btn', onclick: () => {
        const codes = all();
        if (codes.length) play(countrySlides(codes, thisYear, year)); else error.textContent = 'Add a country or a trip first.';
      } }, 'Countries wrapped'),
      error, el('p', { class: 'note' }, 'Been somewhere before you started logging? Open a continent and tap it.'), search, list));
  document.body.append(overlay);
  stats(); draw();
  loadWorld().then(loaded => { world = loaded; paint(); });
}

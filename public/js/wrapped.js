// Story-style recap: tap the right side to go on, the left to go back.
import { el, flag, countryName, number, distance, longDate, plural } from './dom.js';
import { periodLabel } from './logic.js';

const AROUND_EARTH = 40075, TO_MOON = 384400;

function journeyLine(j, miles) {
  return el('div', {}, el('h2', {}, `${j.from.city} to ${j.to.city}`), el('p', {}, `${distance(j.km, miles)} · ${longDate(j.date)}`));
}

function monthChart(s, year) {
  const counts = Array.from({ length: 12 }, (_, i) =>
    s.journeys.filter(j => j.date.startsWith(`${year}-${String(i + 1).padStart(2, '0')}`)).length);
  const most = Math.max(...counts, 1);
  return el('div', { class: 'months' }, counts.map((n, i) =>
    el('div', {}, el('i', { style: `height:${n / most * 100}px` }), 'JFMAMJJASOND'[i])));
}

export function slides(s, period, { miles, today, home }) {
  const year = period.type === 'year';
  const name = year ? period.key : periodLabel(period).split(' ')[0];
  const unfinished = today.startsWith(period.key);
  const slide = (kicker, ...content) => [el('div', { class: 'kicker' }, kicker), ...content.filter(Boolean)];
  const km = s.km;
  const compare = km >= AROUND_EARTH ? `That is ${(km / AROUND_EARTH).toFixed(1)} times around the Earth.`
    : km >= AROUND_EARTH / 4 ? `That is ${Math.round(km / AROUND_EARTH * 100)}% of the way around the Earth.`
      : `That is ${Math.max(1, Math.round(km / TO_MOON * 100))}% of the way to the Moon.`;
  const flags = codes => el('div', { class: 'flags' }, codes.map(flag).join(' '));
  const hours = Math.round(s.min / 60);
  const fresh = s.newCountries.length;
  const top = (label, item, text) => item && slide(label, el('h2', {}, text(item)), el('p', {}, plural(item.count, 'time', 'times')));

  const opening = slide(year ? 'Your year in the air' : 'Your month in the air', el('div', { class: 'huge' }, name),
    el('p', {}, unfinished ? 'So far.' : 'Here is how it went.'));
  const count = slide('You took', el('div', { class: 'huge' }, number(s.flights)), el('h2', {}, s.flights === 1 ? 'flight' : 'flights'),
    el('p', {}, `${plural(s.legs.length, 'take-off')} through ${plural(s.airports.length, 'airport')}.`));
  const far = slide('You travelled', el('div', { class: 'huge' }, number(miles ? km * 0.621371 : km)), el('h2', {}, miles ? 'miles' : 'kilometres'),
    el('p', {}, compare), el('p', {}, `About ${plural(hours, 'hour')} in the air.`));
  const world = slide('You visited', el('div', { class: 'huge' }, number(s.countries.length)), el('h2', {}, s.countries.length === 1 ? 'country' : 'countries'),
    flags(s.countries), fresh ? el('p', {}, `New in your log: ${s.newCountries.map(countryName).join(', ')}.`) : null);
  const longest = s.longest && slide('Longest trip', journeyLine(s.longest, miles));
  const summary = slide(`${periodLabel(period)} wrapped`, el('h2', {}, plural(s.flights, 'flight')),
    el('h2', {}, distance(km, miles)), el('h2', {}, plural(s.countries.length, 'country', 'countries')),
    el('h2', {}, `${plural(hours, 'hour')} in the air`), flags(s.countries));

  if (!year) return [opening, count, far, world, longest, summary].filter(Boolean);
  return [
    opening, count, far, world,
    top('Your airport away from home', s.topAirport, a => `${a.item.city} (${a.key})`),
    top('Your route', s.routes[0], r => r.key),
    top('Your airline', s.airlines[0], a => a.key),
    top('Your aircraft', s.aircraft[0], a => a.key),
    longest,
    s.shortest && s.shortest !== s.longest && slide('Shortest hop', journeyLine(s.shortest, miles)),
    s.furthest && home && slide('Furthest from home', el('h2', {}, s.furthest.airport.city),
      el('p', {}, `${distance(s.furthest.km, miles)} from ${home.city}.`)),
    s.busiestMonth && slide('Busiest month', el('h2', {}, periodLabel({ type: 'month', key: s.busiestMonth.key })),
      el('p', {}, plural(s.busiestMonth.count, 'flight')), monthChart(s, period.key)),
    summary,
  ].filter(Boolean);
}

export function openWrapped(app, s, period, { today, replay }) {
  if (!s.flights) return;
  const user = app.user();
  const all = slides(s, period, { miles: user.miles, today, home: user.home });
  let at = 0;
  const close = () => overlay.remove();
  const overlay = el('div', { class: 'overlay story', onclick: e => {
    if (e.target.closest('button')) return;
    step(e.clientX < window.innerWidth * 0.3 ? -1 : 1);
  } });
  const step = by => { at = Math.max(0, Math.min(all.length - 1, at + by)); draw(); };

  function draw() {
    overlay.className = `overlay story ${'abcd'[at % 4]}`;
    const last = at === all.length - 1;
    overlay.replaceChildren(
      el('div', { class: 'bars' }, all.map((_, i) => el('i', { class: i <= at ? 'on' : '' }))),
      el('button', { class: 'close', onclick: close }, 'Close'),
      el('div', { class: 'slide' }, all[at], last ? el('button', { class: 'btn', onclick: () => { close(); replay(); } }, 'Watch the replay') : null));
  }
  draw();
  document.body.append(overlay);
}

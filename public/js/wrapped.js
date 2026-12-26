// Story-style recap. It plays by itself: tap or swipe to move, hold to pause, swipe down to close.
import { el, flag, countryName, number, distance, longDate, plural } from './dom.js';
import { periodLabel } from './logic.js';
import { loadWorld, setup, drawGlobe, geoOrthographic, geoPath, geoInterpolate, isVisible, line, dot } from './map.js';

const AROUND_EARTH = 40075, TO_MOON = 384400;
const SLIDE_SECONDS = 6;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = t => 1 - (1 - t) ** 3;

/** A number that rolls up from zero when its slide appears. */
const counter = value => el('div', { class: 'huge', 'data-to': String(Math.round(value)) }, '0');

function rollUp(root) {
  for (const node of root.querySelectorAll('[data-to]')) {
    const to = +node.dataset.to, begun = performance.now();
    const tick = now => {
      const t = still() ? 1 : Math.min(1, (now - begun) / 1400);
      node.textContent = number(to * ease(t));
      if (t < 1 && node.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

/** Guess before seeing the real distance. The slide waits for an answer. */
function guess(km, miles) {
  const real = miles ? km * 0.621371 : km;
  const unit = miles ? 'miles' : 'km';
  const round = v => Math.round(v / 100) * 100 || Math.round(v);
  const choices = [round(real * 0.55), Math.round(real), round(real * 1.7)];
  // Shuffle by the distance itself, so the answer moves around but stays put on replay.
  const order = [[0, 1, 2], [1, 0, 2], [2, 0, 1], [0, 2, 1]][Math.round(km) % 4];
  const verdict = el('p', { class: 'verdict', role: 'status' });
  const buttons = order.map(i => el('button', { class: 'choice', onclick: e => {
    const right = i === 1;
    for (const b of buttons) b.disabled = true;
    e.currentTarget.classList.add(right ? 'right' : 'wrong');
    buttons[order.indexOf(1)].classList.add('right');
    verdict.textContent = right ? 'Spot on. Tap to see more.' : `It was ${number(real)} ${unit}. Tap to see more.`;
  } }, `${number(choices[i])} ${unit}`));
  return { waits: true, nodes: [el('div', { class: 'kicker' }, 'Quick guess'), el('h2', {}, 'How far did you fly?'), ...buttons, verdict] };
}

/** Every flight drawing itself on a globe you can spin with a finger. */
function globeSlide(s) {
  const canvas = el('canvas', { class: 'globe', 'aria-label': 'Globe of your flights' });
  return {
    seconds: 9,
    nodes: [el('div', { class: 'kicker' }, 'Your routes'), el('h2', {}, plural(s.legs.length, 'line') + ' across the world'),
      canvas, el('p', { class: 'hint' }, 'Drag to spin')],
    start() {
      let frame, world, spin = 0, tilt = 0, last = null, stopped = false;
      const view = setup(canvas), begun = performance.now();
      const first = s.legs[0].from;
      canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); last = [e.clientX, e.clientY]; };
      canvas.onpointermove = e => {
        if (!last) return;
        spin += (e.clientX - last[0]) * 0.4;
        tilt = Math.max(-60, Math.min(60, tilt - (e.clientY - last[1]) * 0.3));
        last = [e.clientX, e.clientY];
      };
      canvas.onpointerup = canvas.onpointercancel = () => { last = null; };
      const draw = now => {
        const { ctx, w, h } = view;
        const seconds = (now - begun) / 1000;
        const projection = geoOrthographic().rotate([-first.lon + spin + (still() ? 0 : seconds * 6), -20 + tilt])
          .translate([w / 2, h / 2]).scale(Math.min(w, h) * 0.47).clipAngle(90);
        ctx.clearRect(0, 0, w, h);
        drawGlobe(ctx, projection, world, s.countries);
        const path = geoPath(projection, ctx);
        const reached = still() ? s.legs.length : seconds / Math.min(1, 5 / s.legs.length);
        ctx.lineCap = 'round'; ctx.strokeStyle = '#ffb547'; ctx.lineWidth = 2.2;
        s.legs.forEach((leg, i) => {
          const t = Math.min(1, reached - i);
          if (t <= 0) return;
          const along = geoInterpolate([leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]);
          ctx.beginPath();
          path(t < 1 ? { type: 'LineString', coordinates: [along(0), along(t)] } : line(leg));
          ctx.stroke();
          for (const a of t < 1 ? [leg.from] : [leg.from, leg.to]) {
            if (isVisible(projection, a)) dot(ctx, ...projection([a.lon, a.lat]), 3, '#fff');
          }
        });
        if (!stopped) frame = requestAnimationFrame(draw);
      };
      loadWorld().then(loaded => { world = loaded; if (!stopped) frame = requestAnimationFrame(draw); });
      return () => { stopped = true; cancelAnimationFrame(frame); };
    },
  };
}

function flagSlide(s) {
  const name = el('p', { class: 'verdict', role: 'status' }, 'Tap a flag');
  const fresh = s.newCountries.length;
  return { nodes: [el('div', { class: 'kicker' }, 'You visited'), counter(s.countries.length),
    el('h2', {}, s.countries.length === 1 ? 'country' : 'countries'),
    el('div', { class: 'flags' }, s.countries.map((c, i) => el('button', { class: 'pop', style: `animation-delay:${.4 + i * .12}s`,
      'aria-label': countryName(c), onclick: () => { name.textContent = countryName(c); } }, flag(c)))),
    name, fresh ? el('p', {}, `${plural(fresh, 'new country', 'new countries')} in your log.`) : null] };
}

function monthChart(s, year) {
  const counts = Array.from({ length: 12 }, (_, i) =>
    s.journeys.filter(j => j.date.startsWith(`${year}-${String(i + 1).padStart(2, '0')}`)).length);
  const most = Math.max(...counts, 1);
  const picked = el('p', { class: 'verdict', role: 'status' }, 'Tap a month');
  const bars = counts.map((n, i) => el('button', { 'aria-label': `Month ${i + 1}: ${n}`, onclick: () => {
    picked.textContent = `${periodLabel({ type: 'month', key: `${year}-${String(i + 1).padStart(2, '0')}` })}: ${plural(n, 'flight')}`;
  } }, el('i', { style: `height:${n / most * 100}px;animation-delay:${i * .06}s` }), 'JFMAMJJASOND'[i]));
  return [el('div', { class: 'months' }, bars), picked];
}

export function slides(s, period, { miles, today, home }) {
  const year = period.type === 'year';
  const name = year ? period.key : periodLabel(period).split(' ')[0];
  const unfinished = today.startsWith(period.key);
  const slide = (kicker, ...content) => ({ nodes: [el('div', { class: 'kicker' }, kicker), ...content.flat().filter(Boolean)] });
  const km = s.km;
  const compare = km >= AROUND_EARTH ? `That is ${(km / AROUND_EARTH).toFixed(1)} times around the Earth.`
    : km >= AROUND_EARTH / 4 ? `That is ${Math.round(km / AROUND_EARTH * 100)}% of the way around the Earth.`
      : `That is ${Math.max(1, Math.round(km / TO_MOON * 100))}% of the way to the Moon.`;
  const hours = Math.round(s.min / 60);
  const top = (label, item, text) => item && slide(label, el('div', { class: 'emblem' }, '✈'), el('h2', { class: 'xl' }, text(item)),
    el('p', {}, plural(item.count, 'time', 'times')));
  const journey = (label, j) => slide(label, el('div', { class: 'hop' }, el('b', {}, j.from.iata),
    el('span', {}, el('i', {}, '✈')), el('b', {}, j.to.iata)),
    el('h2', {}, `${j.from.city} to ${j.to.city}`), el('p', {}, `${distance(j.km, miles)} · ${longDate(j.date)}`));

  const opening = slide(year ? 'Your year in the air' : 'Your month in the air', el('div', { class: 'huge zoom' }, name),
    el('p', {}, unfinished ? 'So far.' : 'Here is how it went.'), el('p', { class: 'hint' }, 'Tap to go on · hold to pause'));
  const count = slide('You took', counter(s.flights), el('h2', {}, s.flights === 1 ? 'flight' : 'flights'),
    el('p', {}, `${plural(s.legs.length, 'take-off')} through ${plural(s.airports.length, 'airport')}.`));
  const far = slide('You travelled', counter(miles ? km * 0.621371 : km), el('h2', {}, miles ? 'miles' : 'kilometres'),
    el('p', {}, compare), el('p', {}, `About ${plural(hours, 'hour')} in the air.`));
  const summary = { waits: true, party: true, nodes: [el('div', { class: 'kicker' }, `${periodLabel(period)} wrapped`),
    el('div', { class: 'tiles' }, [[s.flights, s.flights === 1 ? 'flight' : 'flights'], [miles ? km * 0.621371 : km, miles ? 'miles' : 'km'],
      [s.countries.length, s.countries.length === 1 ? 'country' : 'countries'], [hours, hours === 1 ? 'hour' : 'hours']].map(([v, label], i) =>
      el('div', { class: 'pop', style: `animation-delay:${i * .12}s` }, el('b', { 'data-to': String(Math.round(v)) }, '0'), el('span', {}, label)))),
    el('div', { class: 'flags' }, s.countries.map(flag).join(' '))] };
  const longest = s.longest && journey('Longest trip', s.longest);
  const shared = [opening, count, guess(km, miles), far, globeSlide(s), flagSlide(s)];

  if (!year) return [...shared, longest, summary].filter(Boolean);
  return [
    ...shared,
    top('Your airport away from home', s.topAirport, a => `${a.item.city} (${a.key})`),
    top('Your route', s.routes[0], r => r.key),
    top('Your airline', s.airlines[0], a => a.key),
    top('Your aircraft', s.aircraft[0], a => a.key),
    longest,
    s.shortest && s.shortest !== s.longest && journey('Shortest hop', s.shortest),
    s.furthest && home && slide('Furthest from home', el('h2', { class: 'xl' }, s.furthest.airport.city),
      counter(miles ? s.furthest.km * 0.621371 : s.furthest.km), el('p', {}, `${miles ? 'miles' : 'km'} from ${home.city}.`)),
    s.busiestMonth && slide('Busiest month', el('h2', { class: 'xl' }, periodLabel({ type: 'month', key: s.busiestMonth.key })),
      el('p', {}, plural(s.busiestMonth.count, 'flight')), monthChart(s, period.key)),
    summary,
  ].filter(Boolean);
}

const confetti = () => el('div', { class: 'confetti', 'aria-hidden': 'true' }, Array.from({ length: 40 }, (_, i) =>
  el('i', { style: `left:${(i * 37) % 100}%;background:${['#ffb547', '#ff7a59', '#5ee0c0', '#8ea2ff'][i % 4]};` +
    `animation-delay:${(i % 10) * .15}s;animation-duration:${2.4 + (i % 5) * .35}s` })));

export function openWrapped(app, s, period, { today, replay }) {
  if (!s.flights) return;
  const user = app.user();
  const all = slides(s, period, { miles: user.miles, today, home: user.home });
  let at = 0, spent = 0, held = false, frame, previous, stop, press = null;

  const bars = all.map(() => el('i', {}, el('u')));
  const stage = el('div', { class: 'stage' });
  const close = () => { cancelAnimationFrame(frame); stop?.(); overlay.remove(); };
  const overlay = el('div', { class: 'overlay story' },
    el('div', { class: 'blobs', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')),
    el('div', { class: 'bars' }, bars),
    el('button', { class: 'close', onclick: close }, 'Close'),
    stage);

  const touchable = e => e.target.closest('button, canvas');
  overlay.addEventListener('pointerdown', e => {
    if (touchable(e)) return;
    press = { x: e.clientX, y: e.clientY, at: performance.now() };
    held = true;
  });
  overlay.addEventListener('pointercancel', () => { press = null; held = false; });
  overlay.addEventListener('pointerup', e => {
    held = false;
    if (!press) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y, long = performance.now() - press.at > 350;
    press = null;
    if (dy > 90 && dy > Math.abs(dx)) return close();
    if (Math.abs(dx) > 50) return step(dx < 0 ? 1 : -1);
    if (!long) step(e.clientX < window.innerWidth * 0.3 ? -1 : 1);
  });

  const step = by => {
    const next = Math.max(0, Math.min(all.length - 1, at + by));
    if (next !== at) { at = next; show(); }
  };

  function show() {
    stop?.(); stop = null; spent = 0;
    const slide = all[at];
    overlay.className = `overlay story ${'abcd'[at % 4]}`;
    bars.forEach((bar, i) => { bar.firstChild.style.width = i < at ? '100%' : '0'; });
    const last = at === all.length - 1;
    stage.replaceChildren(...[slide.party && !still() ? confetti() : null,
      el('div', { class: 'slide' }, slide.nodes,
        last ? el('button', { class: 'btn', onclick: () => { close(); replay(); } }, 'Watch the replay') : null,
        last ? el('button', { class: 'btn alt', onclick: () => { at = 0; show(); } }, 'Play again') : null)].filter(Boolean));
    rollUp(stage);
    stop = slide.start?.();
  }

  function tick(now) {
    const gone = previous ? Math.min(0.1, (now - previous) / 1000) : 0;
    previous = now;
    const slide = all[at];
    if (!slide.waits && !held && !still()) {
      spent += gone;
      const share = Math.min(1, spent / (slide.seconds || SLIDE_SECONDS));
      bars[at].firstChild.style.width = `${share * 100}%`;
      if (share >= 1) step(1);
    } else if (slide.waits || still()) bars[at].firstChild.style.width = '100%';
    frame = requestAnimationFrame(tick);
  }

  document.body.append(overlay);
  show();
  frame = requestAnimationFrame(tick);
}

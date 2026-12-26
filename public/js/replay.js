// Flies every flight in order on a globe that follows the plane.
import { el, number, longDate, distance } from './dom.js';
import { MODES, modeOf, label as short } from './logic.js';
import { loadWorld, setup, drawGlobe, geoOrthographic, geoPath, geoInterpolate, isVisible, line, dot } from './map.js';

const TURN = 0.7; // seconds spent swinging round to the next departure
const smooth = t => t * t * (3 - 2 * t);
const flyTime = km => Math.max(1.6, Math.min(4.5, 1.4 + km / 3000));
// Short trips on land get a much closer camera than flights.
const zoomFor = leg => Math.max(1.1, modeOf(leg) === 'flight' ? Math.min(4.5, 3600 / (leg.km + 400)) : Math.min(30, 4000 / (leg.km + 100)));

// A plane seen from above, nose pointing right: one side is listed and mirrored for the other.
const WING = [[17, 0], [15, -2], [5, -2.5], [-3, -15], [-7, -15], [-3, -2.5], [-10, -2], [-14, -7], [-16.5, -7], [-14.5, 0]];
function drawPlane(ctx) {
  ctx.beginPath();
  for (const [x, y] of WING) ctx.lineTo(x, y);
  for (const [x, y] of WING.slice(1, -1).reverse()) ctx.lineTo(x, -y);
  ctx.closePath();
  ctx.lineJoin = 'round';
}

export async function openReplay(app, s, label) {
  const world = await loadWorld();
  const { home, miles, countLayovers } = app.user();
  // One segment per leg, remembering which journey each belongs to.
  const segments = [];
  let clock = 0;
  s.journeys.forEach((journey, j) => journey.legs.forEach((leg, i) => {
    const seg = { leg, journey: j, last: i === journey.legs.length - 1, start: clock, turn: segments.length ? TURN : 0, fly: flyTime(leg.km) };
    seg.end = clock = seg.start + seg.turn + seg.fly;
    seg.path = geoInterpolate([leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]);
    segments.push(seg);
  }));
  const total = clock;

  const canvas = el('canvas');
  const date = el('div', { class: 'date' }), big = el('div', { class: 'big' }), sub = el('div', { class: 'dim' });
  const value = () => el('b', {});
  const nFlights = value(), nDistance = value(), nCountries = value();
  const play = el('button', { class: 'chip' }, 'Pause');
  const speed = el('button', { class: 'chip' }, '1×');
  const scrub = el('input', { type: 'range', min: 0, max: total, step: 0.01, value: 0, 'aria-label': 'Position' });
  let time = 0, rate = 1, playing = true, frame, previous;
  const close = () => { cancelAnimationFrame(frame); overlay.remove(); };
  const overlay = el('div', { class: 'overlay' },
    el('div', { class: 'map' }, canvas, el('div', { class: 'hud' }, date, big, sub)),
    el('div', { class: 'controls' },
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, nFlights, el('span', {}, s.trips === s.flights ? 'flights' : 'trips')),
        el('div', { class: 'stat' }, nDistance, el('span', {}, miles ? 'miles' : 'km')),
        el('div', { class: 'stat' }, nCountries, el('span', {}, 'countries'))),
      el('div', { class: 'line' }, play, scrub, speed),
      el('div', { class: 'line' }, el('button', { class: 'btn alt', onclick: close }, `Close replay · ${label}`))));
  document.body.append(overlay);
  let view = setup(canvas);
  const onResize = () => { if (overlay.isConnected) view = setup(canvas); else window.removeEventListener('resize', onResize); };
  window.addEventListener('resize', onResize);

  play.onclick = () => {
    if (time >= total) time = 0;
    playing = !playing || time === 0;
    play.textContent = playing ? 'Pause' : 'Play';
  };
  speed.onclick = () => { rate = rate === 4 ? 1 : rate * 2; speed.textContent = `${rate}×`; };
  scrub.oninput = () => { time = +scrub.value; playing = false; play.textContent = 'Play'; };

  function draw() {
    const index = Math.max(0, segments.findIndex(seg => time <= seg.end));
    const seg = segments[index];
    const into = time - seg.start;
    const progress = into < seg.turn ? 0 : smooth(Math.min(1, (into - seg.turn) / seg.fly));
    const plane = seg.path(progress);

    // Camera: swing between legs, then stay on the plane.
    let look = plane, zoom = zoomFor(seg.leg);
    if (into < seg.turn) {
      const before = segments[index - 1], t = smooth(into / seg.turn);
      look = geoInterpolate([before.leg.to.lon, before.leg.to.lat], plane)(t);
      zoom = zoomFor(before.leg) * (1 - t) + zoom * t;
    }
    const { ctx, w, h } = view;
    const projection = geoOrthographic().rotate([-look[0], -look[1]]).translate([w / 2, h / 2 + 20])
      .scale(Math.min(w, h) * 0.42 * zoom).clipAngle(90);

    const done = segments.slice(0, index + (progress >= 1 ? 1 : 0));
    const points = segments.slice(0, index + 1).flatMap(x => (countLayovers
      ? [x.leg.from, x === seg && progress < 1 ? null : x.leg.to]
      : [s.journeys[x.journey].from, x.last && (x !== seg || progress >= 1) ? x.leg.to : null])).filter(Boolean);
    const countries = [...new Set(points.map(p => p.cc).filter(Boolean))];

    ctx.clearRect(0, 0, w, h);
    drawGlobe(ctx, projection, world, countries);
    const path = geoPath(projection, ctx);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,181,71,.55)'; ctx.lineWidth = 1.6;
    for (const d of done) { ctx.beginPath(); path(line(d.leg)); ctx.stroke(); }
    if (progress > 0 && progress < 1) {
      ctx.strokeStyle = '#ffb547'; ctx.lineWidth = 3;
      ctx.beginPath(); path({ type: 'LineString', coordinates: [seg.path(0), plane] }); ctx.stroke();
    }
    ctx.font = '700 12px -apple-system, sans-serif'; ctx.textAlign = 'center';
    for (const a of [seg.leg.from, seg.leg.to]) {
      if (!isVisible(projection, a)) continue;
      const [x, y] = projection([a.lon, a.lat]);
      dot(ctx, x, y, 4, '#fff'); ctx.fillStyle = '#fff'; ctx.fillText(short(a), x, y - 14);
    }
    if (home && isVisible(projection, home)) { const [x, y] = projection([home.lon, home.lat]); dot(ctx, x, y, 3, '#5ee0c0'); }

    // The plane points along its path on screen. Other transport stays upright and faces the way it is going.
    const here = projection(plane);
    const a = projection(seg.path(Math.max(0, progress - 0.01))), b = projection(seg.path(Math.min(1, progress + 0.01)));
    ctx.save(); ctx.translate(here[0], here[1]);
    const mode = modeOf(seg.leg);
    if (mode === 'flight') {
      ctx.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
      drawPlane(ctx);
      ctx.fillStyle = '#ffb547'; ctx.strokeStyle = '#20140a'; ctx.lineWidth = 1.5; ctx.fill(); ctx.stroke();
    } else {
      if (b[0] > a[0]) ctx.scale(-1, 1); // the emoji face left
      ctx.font = '30px sans-serif'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      ctx.fillText(MODES[mode].icon, 0, 0);
    }
    ctx.restore();

    date.textContent = longDate(seg.leg.date);
    big.textContent = `${short(seg.leg.from)} → ${short(seg.leg.to)}`;
    sub.textContent = [`${seg.leg.from.city} to ${seg.leg.to.city}`, distance(seg.leg.km, miles), seg.leg.airline].filter(Boolean).join(' · ');
    const flown = done.reduce((sum, d) => sum + d.leg.km, 0) + (progress < 1 ? seg.leg.km * progress : 0);
    nFlights.textContent = done.filter(d => d.last).length;
    nDistance.textContent = number(miles ? flown * 0.621371 : flown);
    nCountries.textContent = countries.length;
  }

  function tick(now) {
    const step = previous ? Math.min(0.05, (now - previous) / 1000) : 0;
    previous = now;
    if (playing) {
      time = Math.min(total, time + step * rate);
      scrub.value = time;
      if (time >= total) { playing = false; play.textContent = 'Again'; }
    }
    draw();
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}

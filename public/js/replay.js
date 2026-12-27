// Flies every trip in order on a globe that follows the plane, including the ones that went wrong.
import { el, number, longDate, distance, duration } from './dom.js';
import { MODES, modeOf, label as short, distanceKm } from './logic.js';
import { loadWorld, setup, drawGlobe, geoOrthographic, geoPath, geoInterpolate, isVisible, line, dot } from './map.js';

const smooth = t => t * t * (3 - 2 * t);
const smoother = t => t * t * t * (t * (6 * t - 15) + 10);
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

const OUT = 0.4, HIT = 0.65; // how a turned-back leg divides up: out, the crash into the X, then back

const bounce = t => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};
const overshoot = t => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

/** Where along its path a leg has got to, `t` being how far through its animation it is. */
function position(kind, t) {
  if (kind === 'off') return 0;
  if (kind !== 'back') return smooth(t);
  if (t < OUT) return 0.5 * smooth(t / OUT);
  return t < HIT ? 0.5 : 0.5 * (1 - bounce((t - HIT) / (1 - HIT)));
}

function drawCross(ctx, x, y, size) {
  if (size <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(size, size);
  dot(ctx, 0, 0, 17, '#ff5a6a');
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-6, -6); ctx.lineTo(6, 6); ctx.moveTo(6, -6); ctx.lineTo(-6, 6); ctx.stroke();
  ctx.restore();
}

export async function openReplay(app, s, label) {
  const world = await loadWorld();
  const { home, miles, countLayovers } = app.user();
  // One segment per leg, plus one for a short hop, remembering which journey each belongs to.
  const segments = [];
  let clock = 0;
  const add = (journey, j, leg, kind, last) => {
    const fly = kind === 'back' ? 4.2 : kind === 'off' ? 1.7 : kind === 'hop' ? 1.4 : flyTime(leg.km);
    const seg = { leg, journey: j, reached: journey.reached, kind, last, start: clock, fly, turn: 0, jump: 0 };
    const before = segments.at(-1);
    if (before) {
      // Swinging round takes longer when the next departure is far off or needs a very different zoom.
      seg.jump = distanceKm(before.stops, leg.from);
      seg.turn = Math.min(1.8, 0.7 + seg.jump / 5000 + Math.abs(Math.log(zoomFor(leg) / zoomFor(before.leg))) * 0.25);
    }
    seg.end = clock = seg.start + seg.turn + seg.fly;
    seg.path = geoInterpolate([leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]);
    seg.stops = kind === 'back' || kind === 'off' ? leg.from : leg.to; // where it leaves you
    segments.push(seg);
  };
  s.all.forEach((journey, j) => {
    const legs = journey.legs.filter(l => l.status !== 'missed');
    legs.forEach((leg, i) => add(journey, j, leg,
      leg.status === 'returned' ? 'back' : leg.status === 'cancelled' ? 'off' : 'go', i === legs.length - 1 && !journey.hop));
    if (journey.hop) {
      const from = journey.done.at(-1).to;
      add(journey, j, { from, to: journey.hop, mode: 'car', date: journey.done.at(-1).date, km: distanceKm(from, journey.hop), airline: '' }, 'hop', true);
    }
  });
  if (!segments.length) return;
  const total = clock;

  const canvas = el('canvas');
  const date = el('div', { class: 'date' }), big = el('div', { class: 'big' }), sub = el('div', { class: 'dim' });
  const value = () => el('b', {});
  const nFlights = value(), nDistance = value(), nCountries = value();
  const play = el('button', { class: 'chip' }, 'Pause');
  const speed = el('button', { class: 'chip' }, '1×');
  const scrub = el('input', { type: 'range', min: 0, max: total, step: 0.01, value: 0, 'aria-label': 'Position' });
  let time = 0, rate = 1, playing = true, frame, previous, step = 0, heading = null;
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
  // Two dots per pixel is as sharp as a moving globe needs, and much quicker than three.
  let view = setup(canvas, 2);
  const onResize = () => { if (overlay.isConnected) view = setup(canvas, 2); else window.removeEventListener('resize', onResize); };
  window.addEventListener('resize', onResize);

  play.onclick = () => {
    if (time >= total) time = 0;
    playing = !playing || time === 0;
    play.textContent = playing ? 'Pause' : 'Play';
  };
  speed.onclick = () => { rate = rate === 4 ? 1 : rate * 2; speed.textContent = `${rate}×`; };
  scrub.oninput = () => { time = +scrub.value; playing = false; play.textContent = 'Play'; };

  // Writing the same words again still makes the phone lay the text out again.
  const write = (node, text) => { if (node.textContent !== String(text)) node.textContent = text; };

  function draw() {
    const index = Math.max(0, segments.findIndex(seg => time <= seg.end));
    const seg = segments[index];
    const into = time - seg.start;
    const t = into < seg.turn ? 0 : Math.min(1, (into - seg.turn) / seg.fly);
    const progress = position(seg.kind, t);
    const finished = t >= 1;
    const plane = seg.path(progress);

    // Camera: swing between legs, then stay on the plane.
    let look = plane, zoom = zoomFor(seg.leg);
    // A bounce home is followed gently rather than shaking the whole globe with it.
    if (seg.kind === 'back' && t >= HIT) look = seg.path(0.5 * (1 - smooth((t - HIT) / (1 - HIT))));
    if (into < seg.turn) {
      const before = segments[index - 1], k = smoother(into / seg.turn);
      look = geoInterpolate([before.stops.lon, before.stops.lat], plane)(k);
      // Zoom evenly by ratio, pulling back on the way if the next departure is somewhere else.
      const from = zoomFor(before.leg);
      zoom = from * (zoom / from) ** k * (1 - Math.min(0.6, seg.jump / 8000) * Math.sin(Math.PI * k));
    }
    const { ctx, w, h } = view;
    const projection = geoOrthographic().rotate([-look[0], -look[1]]).translate([w / 2, h / 2 + 20])
      .scale(Math.min(w, h) * 0.42 * zoom).clipAngle(90);

    const done = segments.slice(0, index + (finished ? 1 : 0));
    const points = segments.slice(0, index + 1).flatMap(x => {
      if (!x.reached) return [];
      const over = x !== seg || finished;
      const arrived = over && (x.kind === 'go' || x.kind === 'hop');
      if (countLayovers) return x.kind === 'go' ? [x.leg.from, arrived ? x.leg.to : null] : [arrived ? x.leg.to : null];
      return [s.all[x.journey].from, x.last && over ? s.all[x.journey].to : null];
    }).filter(Boolean);
    const countries = [...new Set(points.map(p => p.cc).filter(Boolean))];

    ctx.clearRect(0, 0, w, h);
    drawGlobe(ctx, projection, world, countries);
    const path = geoPath(projection, ctx);
    const stretch = (x, to) => ({ type: 'LineString', coordinates: [x.path(0), x.path(to / 3), x.path(to * 2 / 3), x.path(to)] });
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.6;
    for (const d of done) {
      if (d.kind === 'off') continue;
      ctx.setLineDash(d.kind === 'go' ? [] : [4, 5]);
      ctx.strokeStyle = d.kind === 'back' ? 'rgba(255,90,106,.75)' : 'rgba(255,181,71,.55)';
      ctx.beginPath(); path(d.kind === 'back' ? stretch(d, 0.5) : line(d.leg)); ctx.stroke();
    }
    if (!finished && t > 0 && seg.kind !== 'off') {
      ctx.setLineDash(seg.kind === 'hop' ? [4, 5] : []);
      ctx.strokeStyle = seg.kind === 'back' && t >= OUT ? '#ff5a6a' : '#ffb547'; ctx.lineWidth = 3;
      ctx.beginPath(); path(stretch(seg, seg.kind === 'back' && t >= OUT ? 0.5 : progress)); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = '700 12px -apple-system, sans-serif'; ctx.textAlign = 'center';
    for (const a of [seg.leg.from, seg.leg.to]) {
      if (!isVisible(projection, a)) continue;
      const [x, y] = projection([a.lon, a.lat]);
      dot(ctx, x, y, 4, '#fff'); ctx.fillStyle = '#fff'; ctx.fillText(short(a), x, y - 14);
    }
    if (home && isVisible(projection, home)) { const [x, y] = projection([home.lon, home.lat]); dot(ctx, x, y, 3, '#5ee0c0'); }

    // The plane points along its path on screen. Other transport stays upright and faces the way it is going.
    const here = projection(plane);
    const homeward = seg.kind === 'back' && t >= HIT;
    let a = projection(seg.path(Math.max(0, progress - 0.01))), b = projection(seg.path(Math.min(1, progress + 0.01)));
    if (homeward) [a, b] = [b, a];
    // On hitting the X it judders, and squashes against it.
    const crash = seg.kind === 'back' && t >= OUT && t < HIT ? (t - OUT) / (HIT - OUT) : null;
    const shake = crash !== null ? Math.sin(crash * 40) * 5 * (1 - crash)
      : seg.kind === 'off' ? Math.sin(t * 45) * 5 * Math.max(0, 0.6 - t) : 0;
    ctx.save(); ctx.translate(here[0] + shake, here[1]);
    const mode = modeOf(seg.leg);
    if (mode !== 'flight') heading = null;
    else {
      // Turn towards the new direction instead of snapping to it.
      const aim = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (heading === null) heading = aim;
      heading += Math.atan2(Math.sin(aim - heading), Math.cos(aim - heading)) * (1 - Math.exp(-step * 9));
      ctx.rotate(heading);
    }
    if (crash !== null) ctx.scale(1 - 0.35 * Math.sin(Math.min(1, crash * 3) * Math.PI), 1 + 0.25 * Math.sin(Math.min(1, crash * 3) * Math.PI));
    if (mode === 'flight') {
      drawPlane(ctx);
      ctx.fillStyle = seg.kind === 'off' ? '#8a90a8' : '#ffb547'; ctx.strokeStyle = '#20140a'; ctx.lineWidth = 1.5; ctx.fill(); ctx.stroke();
    } else {
      if (b[0] > a[0]) ctx.scale(-1, 1); // the emoji face left
      ctx.font = '30px sans-serif'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      ctx.fillText(MODES[mode].icon, 0, 0);
    }
    ctx.restore();

    // The X pops up where the way is barred.
    if (seg.kind === 'back' && t >= OUT * 0.8) {
      const ahead = projection(seg.path(0.5)), before = projection(seg.path(0.49));
      const far = Math.hypot(ahead[0] - before[0], ahead[1] - before[1]) || 1;
      const x = ahead[0] + (ahead[0] - before[0]) / far * 30, y = ahead[1] + (ahead[1] - before[1]) / far * 30;
      drawCross(ctx, x, y, overshoot(Math.min(1, (t - OUT * 0.8) / 0.12)) * Math.min(1, (1 - t) / 0.12));
    } else if (seg.kind === 'off' && t > 0) {
      drawCross(ctx, here[0], here[1] - 38, overshoot(Math.min(1, t / 0.35)));
    }

    write(date, longDate(seg.leg.date));
    write(big, `${short(seg.leg.from)} → ${short(seg.leg.to)}`);
    const trouble = seg.kind === 'off' ? 'Cancelled' : seg.kind === 'back' && t >= OUT ? 'Turned back!'
      : seg.leg.delay ? `Delayed ${duration(seg.leg.delay)}` : seg.kind === 'hop' ? 'Short hop' : null;
    write(sub, [trouble, `${seg.leg.from.city || seg.leg.from.name} to ${seg.leg.to.city || seg.leg.to.name}`,
      seg.kind === 'hop' ? null : distance(seg.leg.km, miles), seg.leg.airline].filter(Boolean).join(' · '));
    sub.classList.toggle('bad', seg.kind === 'off' || (seg.kind === 'back' && t >= OUT));
    const counted = x => (x.kind === 'go' || x.kind === 'back' ? x.leg.km : 0);
    const share = seg.kind === 'back' ? (t < HIT ? progress : 1 - progress) : progress;
    const flown = done.reduce((sum, d) => sum + counted(d), 0) + (finished ? 0 : counted(seg) * share);
    write(nFlights, done.filter(d => d.last && d.reached).length);
    write(nDistance, number(miles ? flown * 0.621371 : flown));
    write(nCountries, countries.length);
  }

  function tick(now) {
    step = previous ? Math.min(0.05, (now - previous) / 1000) : 0;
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

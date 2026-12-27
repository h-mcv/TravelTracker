import { isFlight, label } from './logic.js';
import { geoPath, geoNaturalEarth1, geoOrthographic, geoInterpolate, geoGraticule10, geoDistance, feature, mesh } from '../vendor/geo.js';

const C = { sea: '#0d1428', land: '#1d2744', border: '#35436d', visited: '#4a6cc0', been: '#e8993a', grid: 'rgba(255,255,255,.05)',
  route: '#ffb547', future: 'rgba(255,181,71,.55)', dot: '#fff', home: '#5ee0c0' };

let worldPromise;
export function loadWorld() {
  worldPromise ||= Promise.all(['data/world.json', 'data/iso.json']
    .map(u => fetch(u).then(r => r.json()))).then(([world, iso]) => ({
      iso, shapes: feature(world, world.objects.countries).features, borders: mesh(world, world.objects.countries),
    }));
  return worldPromise;
}

const line = l => ({ type: 'LineString', coordinates: [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]] });
const visitedShapes = (world, codes) => {
  const ids = new Set(codes.map(c => world.iso[c]).filter(Boolean));
  return { type: 'FeatureCollection', features: world.shapes.filter(f => ids.has(f.id)) };
};

const GROUND = '#5ee0c0';
const MAX_ZOOM = 160;

// Above this zoom the flat map draws finer coastlines. Preparing them starts well before, a few countries
// at a time, because doing it all at once froze the app for seconds in the middle of a pinch.
const PREPARE_ZOOM = 6, FINE_ZOOM = 12;
let finePromise;
const loadFine = () => (finePromise ||= fetch('data/world-10m.json').then(r => r.json())
  .then(w => feature(w, w.objects.countries).features)
  .catch(() => { finePromise = null; return null; }));

async function prepareFine(projection, done) {
  const shapes = await loadFine();
  if (!shapes) return;
  const path = geoPath(projection), bits = [];
  let from = 0;
  const chunk = () => {
    const started = performance.now();
    while (from < shapes.length && performance.now() - started < 8) {
      const f = shapes[from++];
      bits.push({ id: f.id, path: new Path2D(path(f) || ''), box: path.bounds(f) });
    }
    if (from < shapes.length) setTimeout(chunk, 16); else done(bits);
  };
  chunk();
}

// Flat-map routes bow towards the top of the screen, like an airline route map.
function arc(projection, leg) {
  if (!isFlight(leg)) return geoPath(projection)(line(leg)) || ''; // land and sea trips stay direct
  // Across the date line an arc would cross the whole map, so keep the true path, which wraps round.
  if (Math.abs(leg.to.lon - leg.from.lon) > 180) return geoPath(projection)(line(leg)) || '';
  let a = projection([leg.from.lon, leg.from.lat]), b = projection([leg.to.lon, leg.to.lat]);
  if (a[0] > b[0]) [a, b] = [b, a]; // there and back share one arc
  const bend = .4;
  const x = (a[0] + b[0]) / 2 + (b[1] - a[1]) * bend, y = (a[1] + b[1]) / 2 - (b[0] - a[0]) * bend;
  return `M${a}Q${x},${y} ${b}`;
}

function setup(canvas, sharpest = 3) {
  const ratio = Math.min(window.devicePixelRatio || 1, sharpest);
  const { clientWidth: w, clientHeight: h } = canvas;
  canvas.width = w * ratio; canvas.height = h * ratio;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, w, h, ratio };
}

function dot(ctx, x, y, r, colour) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = colour; ctx.fill();
}

/** The interactive map on the main screen: flat, or a globe you can spin. */
export class Atlas {
  constructor(canvas, world) {
    this.canvas = canvas; this.world = world;
    this.data = { legs: [], future: [], countries: [], home: null };
    this.mode = 'flat';
    this.pointers = new Map();
    for (const [type, fn] of [['pointerdown', 'down'], ['pointermove', 'move'], ['pointerup', 'up'], ['pointercancel', 'up']]) {
      canvas.addEventListener(type, e => this[fn](e));
    }
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY / 300), e.offsetX, e.offsetY); this.draw();
    }, { passive: false });
    this.observer = new ResizeObserver(() => this.reset());
    this.observer.observe(canvas);
  }

  /** Redraws in place when `view` is unchanged, so ticking a country does not undo the user's zoom. */
  set(data) {
    const same = data.view && data.view === this.data.view && this.ctx;
    this.data = data;
    if (!same) return this.reset();
    this.paths = null; this.draw();
  }
  toggle() { this.mode = this.mode === 'flat' ? 'globe' : 'flat'; this.reset(); }

  airports() {
    const all = new Map();
    for (const l of [...this.data.legs, ...this.data.future]) { all.set(label(l.from), l.from); all.set(label(l.to), l.to); }
    return [...all.values()];
  }

  reset() {
    if (!this.canvas.clientWidth) return;
    Object.assign(this, setup(this.canvas));
    this.paths = null;
    const points = this.airports();
    if (!points.length && this.data.home) points.push(this.data.home);
    const world = !!this.data.view; // the countries map: the whole world, or one continent
    const focus = world ? this.data.focus : points.length ? points : [{ lat: 50, lon: 5 }];
    if (this.mode === 'globe') {
      const at = world && focus.length ? { lat: (focus[0].lat + focus[1].lat) / 2, lon: (focus[0].lon + focus[1].lon) / 2 }
        : this.data.home || focus[0] || { lat: 30, lon: 0 };
      this.rotate = [-at.lon, -Math.max(-50, Math.min(50, at.lat)) + 8];
      this.k = 1;
    } else {
      this.base = geoNaturalEarth1().fitExtent([[6, 6], [this.w - 6, this.h - 6]], { type: 'Sphere' });
      const xy = focus.map(p => this.base([p.lon, p.lat]));
      const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
      const spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
      this.k = Math.max(1, Math.min(60, (this.w - 80) / (spanX || 1), (this.h - 130) / (spanY || 1)));
      this.tx = this.w / 2 - this.k * (Math.max(...xs) + Math.min(...xs)) / 2;
      this.ty = this.h / 2 - this.k * (Math.max(...ys) + Math.min(...ys)) / 2;
      if (world && !focus.length) {
        this.k = 1.08;
        this.tx = this.w / 2 * (1 - this.k); this.ty = this.h / 2 * (1 - this.k) + 14;
      }
    }
    this.draw();
  }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    this.tap = this.pointers.size === 1 ? [e.offsetX, e.offsetY] : null;
  }
  up(e) {
    this.pointers.delete(e.pointerId); this.draw();
    if (e.type === 'pointerup' && this.tap && Math.hypot(e.offsetX - this.tap[0], e.offsetY - this.tap[1]) < 6) this.tapped(e.offsetX, e.offsetY);
    this.tap = null;
  }

  /** Tells the page which country was touched. */
  tapped(x, y) {
    if (!this.data.onCountry) return;
    const flat = this.mode === 'flat';
    const projection = flat ? this.base : geoOrthographic().rotate(this.rotate).scale(this.radius()).translate([this.w / 2, this.h / 2]).clipAngle(90);
    const path = geoPath(projection);
    const at = flat ? [(x - this.tx) / this.k, (y - this.ty) / this.k] : [x, y];
    this.ctx.save(); this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    const hit = this.world.shapes.find(f => this.ctx.isPointInPath(new Path2D(path(f) || ''), ...at));
    this.ctx.restore();
    const code = hit && Object.keys(this.world.iso).find(c => this.world.iso[c] === hit.id);
    if (code) this.data.onCountry(code);
  }
  move(e) {
    const last = this.pointers.get(e.pointerId);
    if (!last) return;
    const now = [e.offsetX, e.offsetY];
    const others = [...this.pointers].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
    if (others.length) {
      const before = Math.hypot(last[0] - others[0][0], last[1] - others[0][1]);
      const after = Math.hypot(now[0] - others[0][0], now[1] - others[0][1]);
      if (before > 0) this.zoomBy(after / before, (now[0] + others[0][0]) / 2, (now[1] + others[0][1]) / 2);
    } else if (this.mode === 'globe') {
      const step = 57.3 / this.radius();
      this.rotate = [this.rotate[0] + (now[0] - last[0]) * step,
        Math.max(-90, Math.min(90, this.rotate[1] - (now[1] - last[1]) * step))];
    } else {
      this.tx += now[0] - last[0]; this.ty += now[1] - last[1];
    }
    this.pointers.set(e.pointerId, now);
    this.draw();
  }

  zoomBy(factor, x, y) {
    const k = Math.max(this.mode === 'globe' ? .8 : 1, Math.min(MAX_ZOOM, this.k * factor));
    const real = k / this.k;
    if (this.mode === 'flat') { this.tx = x - (x - this.tx) * real; this.ty = y - (y - this.ty) * real; }
    this.k = k;
  }

  radius() { return Math.min(this.w, this.h) * .43 * this.k; }

  draw() {
    if (this.frame || !this.ctx) return;
    this.frame = requestAnimationFrame(() => { this.frame = null; this.render(); });
  }

  render() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = C.sea; ctx.fillRect(0, 0, w, h);
    if (this.mode === 'globe') return this.renderGlobe();

    const size = `${w}x${h}`;
    if (this.k > PREPARE_ZOOM && this.fineFor !== size) {
      this.fineFor = size; this.fine = null;
      prepareFine(this.base, bits => { if (this.fineFor === size) { this.fine = bits; this.draw(); } });
    }
    // The flat map only ever moves and scales, so its shapes are built once per size.
    if (!this.paths) {
      const path = geoPath(this.base), world = this.world;
      const p = geo => new Path2D(path(geo) || '');
      this.paths = {
        grid: p(geoGraticule10()), land: p({ type: 'FeatureCollection', features: world.shapes }),
        visited: p(visitedShapes(world, this.data.countries)), borders: p(world.borders),
        routes: this.data.legs.filter(isFlight).map(l => new Path2D(arc(this.base, l))),
        ground: this.data.legs.filter(l => !isFlight(l)).map(l => new Path2D(arc(this.base, l))),
        future: this.data.future.map(l => new Path2D(arc(this.base, l))),
      };
    }
    const { paths, k } = this;
    ctx.save();
    ctx.translate(this.tx, this.ty); ctx.scale(k, k);
    ctx.strokeStyle = C.grid; ctx.lineWidth = .6 / k; ctx.stroke(paths.grid);
    const visitedColour = this.data.view ? C.been : C.visited;
    ctx.strokeStyle = C.border; ctx.lineWidth = .6 / k;
    if (this.fine && this.fineFor === size && k > FINE_ZOOM) {
      const ids = new Set(this.data.countries.map(c => this.world.iso[c]));
      for (const { id, path, box: [[x0, y0], [x1, y1]] } of this.fine) {
        // Only the countries on screen, which keeps each frame quick.
        if (x1 * k + this.tx < 0 || x0 * k + this.tx > w || y1 * k + this.ty < 0 || y0 * k + this.ty > h) continue;
        ctx.fillStyle = ids.has(id) ? visitedColour : C.land; ctx.fill(path);
        ctx.stroke(path);
      }
    } else {
      ctx.fillStyle = C.land; ctx.fill(paths.land);
      ctx.fillStyle = visitedColour; ctx.fill(paths.visited);
      ctx.stroke(paths.borders);
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.route; ctx.lineWidth = 1.6 / k;
    for (const r of paths.routes) ctx.stroke(r);
    ctx.strokeStyle = GROUND;
    for (const r of paths.ground) ctx.stroke(r);
    ctx.strokeStyle = C.future; ctx.setLineDash([5 / k, 4 / k]);
    for (const r of paths.future) ctx.stroke(r);
    ctx.restore();
    this.renderPoints(p => {
      const [x, y] = this.base([p.lon, p.lat]);
      return [x * k + this.tx, y * k + this.ty];
    });
  }

  renderGlobe() {
    const { ctx, w, h } = this;
    const projection = geoOrthographic().rotate(this.rotate).scale(this.radius()).translate([w / 2, h / 2]).clipAngle(90);
    drawGlobe(ctx, projection, this.world, this.data.countries, this.data.view ? C.been : C.visited);
    const path = geoPath(projection, ctx);
    ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    for (const [legs, colour, dash] of [[this.data.legs, C.route, []], [this.data.future, C.future, [5, 4]]]) {
      ctx.strokeStyle = colour; ctx.setLineDash(dash);
      for (const l of legs) { ctx.strokeStyle = isFlight(l) ? colour : GROUND; ctx.beginPath(); path(line(l)); ctx.stroke(); }
    }
    ctx.setLineDash([]);
    this.renderPoints(p => (isVisible(projection, p) ? projection([p.lon, p.lat]) : null));
  }

  renderPoints(project) {
    const { ctx } = this;
    const home = this.data.home;
    const points = this.airports();
    const labelled = points.length <= 14 || this.k > 2.5;
    ctx.font = '600 10px -apple-system, sans-serif'; ctx.textAlign = 'center';
    const taken = [];
    for (const p of points) {
      const xy = project(p);
      if (!xy) continue;
      dot(ctx, xy[0], xy[1], 2.6, C.dot);
      if (labelled && !taken.some(t => Math.abs(t[0] - xy[0]) < 34 && Math.abs(t[1] - xy[1]) < 12)) {
        taken.push(xy);
        ctx.fillStyle = '#dfe5fb'; ctx.fillText(label(p), xy[0], xy[1] - 7);
      }
    }
    const xy = home && project(home);
    if (xy) {
      dot(ctx, xy[0], xy[1], 5, C.home);
      ctx.strokeStyle = C.home; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(xy[0], xy[1], 9, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

/** True when a point is on the near side of an orthographic globe. */
export function isVisible(projection, p) {
  const [lambda, phi] = projection.rotate();
  const rad = d => d * Math.PI / 180;
  const lat0 = rad(-phi), lon0 = rad(-lambda), lat = rad(p.lat), lon = rad(p.lon);
  return Math.sin(lat0) * Math.sin(lat) + Math.cos(lat0) * Math.cos(lat) * Math.cos(lon - lon0) > 0;
}

// A globe is redrawn from scratch every frame, so it only projects the countries that can be on screen,
// with no more points in their outlines than can be told apart at this size.
const DETAIL = [0.3, 0.12, 0]; // degrees between points, coarsest first
const prepared = new WeakMap();

function thin(ring, gap) {
  let last = ring[0];
  const kept = [last];
  for (const p of ring) {
    if (Math.abs(p[0] - last[0]) >= gap || Math.abs(p[1] - last[1]) >= gap) kept.push(last = p);
  }
  kept.push(ring.at(-1));
  return kept.length > 4 ? kept : ring; // small islands stay as they are
}

function simpler(shape, gap) {
  const { type, coordinates } = shape.geometry || {};
  if (!gap || !type) return shape;
  const polygon = rings => rings.map(r => thin(r, gap));
  return { ...shape, geometry: { type, coordinates: type === 'Polygon' ? polygon(coordinates) : coordinates.map(polygon) } };
}

/** A circle on the globe that holds the whole country. */
function cap(shape) {
  const { type, coordinates } = shape.geometry || {};
  const points = !type ? [] : (type === 'Polygon' ? coordinates : coordinates.flat()).flat();
  const rad = Math.PI / 180, sum = [0, 0, 0];
  for (const [lon, lat] of points) {
    sum[0] += Math.cos(lat * rad) * Math.cos(lon * rad);
    sum[1] += Math.cos(lat * rad) * Math.sin(lon * rad);
    sum[2] += Math.sin(lat * rad);
  }
  const centre = [Math.atan2(sum[1], sum[0]) / rad, Math.atan2(sum[2], Math.hypot(sum[0], sum[1])) / rad];
  return { centre, radius: points.reduce((most, p) => Math.max(most, geoDistance(centre, p)), 0) };
}

function levels(world) {
  if (!prepared.has(world)) {
    const caps = world.shapes.map(cap);
    prepared.set(world, DETAIL.map(gap => world.shapes.map((s, i) => ({ shape: simpler(s, gap), ...caps[i] }))));
  }
  return prepared.get(world);
}

export function drawGlobe(ctx, projection, world, countries, colour = C.visited) {
  const path = geoPath(projection, ctx);
  ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = '#111a33'; ctx.fill();
  ctx.strokeStyle = '#3a4a7a'; ctx.lineWidth = 1; ctx.stroke();

  const scale = projection.scale(), [cx, cy] = projection.translate(), [lambda, phi] = projection.rotate();
  const pixel = 180 / Math.PI / scale; // degrees under one pixel at the middle of the globe
  const shapes = levels(world)[DETAIL.findIndex(gap => gap <= pixel * 0.8)];
  const reach = Math.hypot(cx, cy) + 40; // middle of the canvas to its corner
  const view = reach < scale ? Math.asin(reach / scale) : Math.PI / 2;
  const centre = [-lambda, -phi];
  const near = shapes.filter(s => geoDistance(centre, s.centre) < view + s.radius);

  const ids = new Set(countries.map(c => world.iso[c]).filter(Boolean));
  ctx.strokeStyle = C.border; ctx.lineWidth = .6;
  for (const [fill, wanted] of [[C.land, false], [colour, true]]) {
    ctx.beginPath();
    path({ type: 'FeatureCollection', features: near.filter(s => ids.has(s.shape.id) === wanted).map(s => s.shape) });
    ctx.fillStyle = fill; ctx.fill(); ctx.stroke();
  }
}

export { geoNaturalEarth1, geoInterpolate, geoOrthographic, geoPath, setup, line, dot };

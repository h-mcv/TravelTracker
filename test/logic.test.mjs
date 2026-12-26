import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, stats, connectFlights, removeFlight, checkConnection, shiftPeriod, toJourneys, withYear } from '../public/js/logic.js';
import { toTimes, withTime, withoutTime, hasTime } from '../public/js/people.js';
import { CONTINENTS, TOTAL, worldStats, matchesCountry } from '../public/js/continents.js';

const P = {
  DUB: { iata: 'DUB', cc: 'IE', lat: 53.4287, lon: -6.2621, city: 'Dublin' },
  LHR: { iata: 'LHR', cc: 'GB', lat: 51.4707, lon: -0.4599, city: 'London' },
  LGW: { iata: 'LGW', cc: 'GB', lat: 51.1481, lon: -0.1903, city: 'London' },
  DXB: { iata: 'DXB', cc: 'AE', lat: 25.2528, lon: 55.3644, city: 'Dubai' },
  SIN: { iata: 'SIN', cc: 'SG', lat: 1.3502, lon: 103.994, city: 'Singapore' },
};
const flight = (id, a, b, date, extra = {}) =>
  ({ id, number: id, date, from: P[a], to: P[b], km: Math.round(distanceKm(P[a], P[b])), min: 60, journeyId: null, ...extra });
const out = [flight('a', 'DUB', 'DXB', '2026-03-01'), flight('b', 'DXB', 'SIN', '2026-03-02')];
const year = { type: 'year', key: '2026' };
const opts = { today: '2026-12-25' };

test('distance Dublin to Heathrow is about 449 km', () => assert.ok(Math.abs(distanceKm(P.DUB, P.LHR) - 449) < 5));

test('two legs join into one journey and the layover country is left out', () => {
  const { flights } = connectFlights(out, ['a', 'b'], 'j1');
  const s = stats(flights, year, opts);
  assert.equal(s.flights, 1);
  assert.equal(s.legs.length, 2);
  assert.deepEqual(s.countries, ['IE', 'SG']);
  assert.deepEqual(stats(flights, year, { ...opts, countLayovers: true }).countries, ['AE', 'IE', 'SG']);
  assert.equal(s.km, out[0].km + out[1].km);
});

test('same day manual legs are put in flying order, whichever order they were added', () => {
  const legs = [flight('z', 'LHR', 'DXB', '2026-03-01'), flight('y', 'DUB', 'LHR', '2026-03-01')];
  const { flights } = connectFlights(legs, ['z', 'y'], 'j');
  assert.deepEqual(toJourneys(flights)[0].legs.map(l => l.id), ['y', 'z']);
});

test('changing airport within a city is still a connection', () => {
  assert.ok(checkConnection([flight('a', 'DUB', 'LHR', '2026-03-01'), flight('b', 'LGW', 'DXB', '2026-03-01')]).ok);
});

test('return trips, gaps and unrelated flights cannot be joined', () => {
  const there = flight('a', 'DUB', 'LHR', '2026-03-01');
  assert.ok(!checkConnection([there, flight('b', 'LHR', 'DUB', '2026-03-02')]).ok);
  assert.ok(!checkConnection([there, flight('b', 'LHR', 'DXB', '2026-03-09')]).ok);
  assert.ok(!checkConnection([there, flight('b', 'DXB', 'SIN', '2026-03-01')]).ok);
});

test('known times are respected: cannot leave before landing', () => {
  const a = flight('a', 'DUB', 'LHR', '2026-03-01', { arrUtc: '2026-03-01T12:00:00Z', depUtc: '2026-03-01T11:00:00Z' });
  const b = flight('b', 'LHR', 'DXB', '2026-03-01', { depUtc: '2026-03-01T09:00:00Z', arrUtc: '2026-03-01T16:00:00Z' });
  assert.ok(!checkConnection([a, b]).ok);
});

test('deleting the middle leg splits the journey', () => {
  const three = [flight('a', 'DUB', 'LHR', '2026-03-01'), flight('b', 'LHR', 'DXB', '2026-03-01'), flight('c', 'DXB', 'SIN', '2026-03-02')];
  const joined = connectFlights(three, ['a', 'b', 'c'], 'j').flights;
  assert.ok(removeFlight(joined, 'b').every(f => f.journeyId === null));
  assert.ok(removeFlight(joined, 'c').every(f => f.journeyId === 'j'));
});

test('future flights are not counted yet, and periods filter', () => {
  const flights = [...out, flight('c', 'DUB', 'LHR', '2027-01-05')];
  assert.equal(stats(flights, { type: 'all', key: '' }, opts).flights, 2);
  assert.equal(stats(flights, { type: 'month', key: '2026-03' }, opts).flights, 2);
  assert.equal(stats(flights, { type: 'month', key: '2026-04' }, opts).flights, 0);
});

test('new countries compares with everything before', () => {
  const flights = [flight('o', 'DUB', 'LHR', '2025-05-05'), ...out];
  assert.deepEqual(stats(flights, year, opts).newCountries, ['AE', 'SG']);
});

test('periods step across a year boundary', () => {
  assert.equal(shiftPeriod({ type: 'month', key: '2026-01' }, -1).key, '2025-12');
});

const spot = (city, cc, lat, lon) => ({ iata: '', city, name: city, cc, lat, lon });
const drive = { id: 'r', mode: 'car', number: '', date: '2026-03-01', journeyId: null, km: 250, min: 200,
  from: spot('Galway', 'IE', 53.27, -9.05), to: spot('Dublin', 'IE', 53.35, -6.26) };

test('drives are counted apart from flights and never make a connection', () => {
  const s = stats([drive, out[0]], year, opts);
  assert.equal(s.flights, 1);
  assert.equal(s.trips, 2);
  assert.deepEqual(s.modes.map(m => m.key).sort(), ['car', 'flight']);
  assert.equal(s.airports.length, 2);
  assert.equal(checkConnection([drive, out[0]]).ok, false);
});

test('a ticket with no year gets the latest sensible one', () => {
  assert.equal(withYear('12-20', '2026-12-26'), '2026-12-20');
  assert.equal(withYear('01-05', '2026-12-26'), '2027-01-05');
  assert.equal(withYear('08-01', '2026-03-01'), '2025-08-01');
  assert.equal(withYear('2024-05-05', '2026-03-01'), '2024-05-05');
  assert.equal(withYear('03-05', '2026-12-26'), '2026-03-05');
  assert.equal(withYear('', '2026-03-01'), '');
});

test('there are 195 countries, each on one continent', () => {
  assert.equal(TOTAL, 195);
  assert.equal(new Set(CONTINENTS.flatMap(c => c.countries)).size, 195);
  assert.equal(worldStats(['IE', 'US', 'HK']).seen, 3);
  assert.equal(worldStats(['IE', 'US', 'HK']).countries, 2);
});

test('country search matches the start of a name, including other names', () => {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const found = q => CONTINENTS.flatMap(c => [...c.countries, ...c.territories]).filter(c => matchesCountry(c, names.of(c), q));
  for (const q of ['England', 'uk', 'U.K.', 'united king', 'Scotland', 'britain']) assert.ok(found(q).includes('GB'), q);
  assert.deepEqual(found('england'), ['GB']);
  assert.ok(!found('land').includes('IE'));
  assert.equal(found('europe').length, 0);
  assert.ok(found('holland').includes('NL'));
  assert.ok(found('saint lu').includes('LC'));
  assert.ok(found('turk').includes('TR'));
});

test('a country keeps each different set of people once, and reads the older shape', () => {
  assert.deepEqual(toTimes(['a']), [['a']]);
  let times = withTime(withTime([['a', 'b']], ['c']), ['b', 'a']);
  assert.deepEqual(times, [['a', 'b'], ['c']]);
  times = withTime(times, []);
  assert.equal(times.length, 3);
  assert.ok(hasTime(times, ['b', 'a']));
  assert.deepEqual(withoutTime(times, ['b', 'a']), [['c'], []]);
});

// ---- journeys built leg by leg, delays, cancellations and short hops
const { changeJourney } = await import('../public/js/logic.js');
const ids = () => { let n = 0; return () => `n${n++}`; };
const timed = (a, b, date, dep, arr, extra = {}) => ({ mode: 'flight', number: `${a}${b}`, date, from: P[a], to: P[b],
  km: Math.round(distanceKm(P[a], P[b])), min: 60, depLocal: dep, arrLocal: arr, depUtc: null, arrUtc: null, ...extra });
const build = legs => changeJourney([], { action: 'add', legs }, ids()).flights;
const two = () => build([timed('DUB', 'LHR', '2026-03-01', '08:00', '09:00'), timed('LHR', 'DXB', '2026-03-01', '11:00', '21:00', { min: 420 })]);
const one = flights => toJourneys(flights)[0];

test('a journey counts its layover and only where it starts and ends', () => {
  const j = one(two());
  assert.equal(j.min, 60 + 120 + 420);
  assert.deepEqual(stats(two(), year, opts).countries, ['AE', 'IE']);
});

test('a short hop moves the destination without adding a leg', () => {
  const annecy = spot('Annecy', 'FR', 45.9, 6.13);
  const flights = build([timed('DUB', 'LHR', '2026-03-01', '08:00', '09:00', { hop: annecy })]);
  const s = stats(flights, year, opts);
  assert.equal(s.legs.length, 1);
  assert.deepEqual(s.countries, ['FR', 'IE']);
  const cleared = changeJourney(flights, { action: 'hop', id: flights[0].id, place: null }, ids()).flights;
  assert.deepEqual(stats(cleared, year, opts).countries, ['GB', 'IE']);
});

test('a delay that keeps the connection shortens the wait and not the arrival', () => {
  const flights = changeJourney(two(), { action: 'delay', id: 'n1', minutes: 30, missed: false }, ids()).flights;
  const j = one(flights);
  assert.equal(j.late, 0);
  assert.equal(j.min, 600);
  assert.equal(j.delay, 30);
});

test('a missed connection keeps the old plan and says how much later you arrived', () => {
  const next = ids(); next(); next(); next();
  let flights = changeJourney(two(), { action: 'delay', id: 'n1', minutes: 180, missed: true }, next).flights;
  assert.equal(one(flights).to.iata, 'LHR');
  flights = changeJourney(flights, { action: 'replace', id: 'n1', legs: [timed('LHR', 'DXB', '2026-03-01', '15:00', '23:30', { min: 420 })] }, next).flights;
  const j = one(flights);
  assert.equal(j.legs.length, 3);
  assert.deepEqual(j.done.map(l => l.to.iata), ['LHR', 'DXB']);
  assert.equal(j.late, 150);
  assert.equal(j.min, 180 + 60 + 180 + 420); // delay, first flight, wait, new flight
  assert.equal(stats(flights, year, opts).legs.length, 2);
  const undone = one(changeJourney(flights, { action: 'reset', id: 'n1' }, next).flights);
  assert.equal(undone.legs.length, 2);
  assert.equal(undone.disrupted, false);
});

test('a flight turned back in the air goes nowhere until a new route is added', () => {
  let flights = build([timed('DUB', 'DXB', '2026-03-01', '08:00', '19:00', { min: 420 })]);
  flights = changeJourney(flights, { action: 'cancel', id: 'n0', how: 'returned', missed: false }, ids()).flights;
  let s = stats(flights, year, opts);
  assert.equal(s.trips, 0);
  assert.equal(s.all.length, 1);
  assert.equal(s.cancelled, 1);
  assert.deepEqual(s.countries, []);
  const next = ids(); next();
  flights = changeJourney(flights, { action: 'replace', id: 'n0', legs: [timed('DUB', 'DXB', '2026-03-02', '08:00', '19:00', { min: 420 })] }, next).flights;
  s = stats(flights, year, opts);
  assert.equal(s.flights, 1);
  assert.equal(s.journeys[0].late, 24 * 60);
});

test('cancelling before departure, with later legs lost', () => {
  const flights = changeJourney(two(), { action: 'cancel', id: 'n1', how: 'before', missed: true }, ids()).flights;
  assert.deepEqual(one(flights).legs.map(l => l.status), ['cancelled', 'missed']);
  assert.equal(one(flights).min, 0);
});

test('a journey cannot end where it started, and the same thing is not added twice', () => {
  const back = [timed('DUB', 'LHR', '2026-03-01', '08:00', '09:00'), timed('LHR', 'DUB', '2026-03-01', '11:00', '12:00')];
  assert.match(changeJourney([], { action: 'add', legs: back }, ids()).error, /ends where it started/);
  assert.equal(changeJourney(two(), { action: 'add', legs: [timed('DUB', 'LHR', '2026-03-01', '08:00', '09:00')] }, ids()).status, 409);
});

test('a short hop counts only once you get to the end, and survives new routes', () => {
  const next = ids();
  const annecy = spot('Annecy', 'FR', 45.9, 6.13);
  let flights = changeJourney([], { action: 'add', legs: [timed('DUB', 'LHR', '2026-03-01', '08:00', '09:00'),
    timed('LHR', 'DXB', '2026-03-01', '11:00', '21:00', { hop: annecy })] }, next).flights;
  flights = changeJourney(flights, { action: 'delay', id: 'n1', minutes: 300, missed: true }, next).flights;
  assert.equal(one(flights).to.iata, 'LHR');
  const rebook = (id, date) => { flights = changeJourney(flights, { action: 'replace', id, legs: [timed('LHR', 'DXB', date, '15:00', '23:30')] }, next).flights; };
  rebook('n1', '2026-03-01');
  assert.equal(one(flights).to.city, 'Annecy');
  const added = one(flights).done.at(-1).id;
  flights = changeJourney(flights, { action: 'cancel', id: added, how: 'returned', missed: false }, next).flights;
  assert.equal(one(flights).to.iata, 'LHR');
  rebook(added, '2026-03-02');
  assert.equal(one(flights).to.city, 'Annecy');
  assert.equal(one(changeJourney(flights, { action: 'reset', id: 'n1' }, next).flights).to.city, 'Annecy');
});

const { gapIn, onwardAfter } = await import('../public/js/logic.js');

test('the next leg is only asked about when the times cannot settle it', () => {
  const legs = one(two()).legs; // lands 09:00, next leaves 11:00
  assert.equal(onwardAfter(legs, 'n1', 30).safe, true);
  assert.equal(onwardAfter(legs, 'n1', 100).safe, false);
  assert.equal(onwardAfter(legs, 'n1', 100).spare, 20);
  assert.equal(onwardAfter(legs, 'n2', 600), null);
});

test('a cancelled first leg leaves a gap before the next one, which a new leg fills', () => {
  const next = ids(); next(); next(); next();
  let flights = changeJourney(two(), { action: 'cancel', id: 'n1', how: 'before', missed: false }, next).flights;
  const gap = one(flights).gap;
  assert.deepEqual([gap.from.iata, gap.to.iata, gap.like.id, gap.cause], ['DUB', 'LHR', 'n1', 'n1']);
  assert.equal(one(flights).from.iata, 'DUB');
  flights = changeJourney(flights, { action: 'replace', id: 'n1', legs: [timed('DUB', 'LHR', '2026-03-01', '08:30', '09:30')] }, next).flights;
  assert.equal(one(flights).gap, null);
  assert.deepEqual(one(flights).done.map(l => l.from.iata), ['DUB', 'LHR']);
});

test('lost legs are filled one at a time, in order', () => {
  const next = ids(); next(); next(); next();
  let flights = changeJourney(two(), { action: 'cancel', id: 'n1', how: 'before', missed: true }, next).flights;
  const add = leg => { flights = changeJourney(flights, { action: 'replace', id: gapIn(one(flights).legs).cause, legs: [leg] }, next).flights; };
  add(timed('DUB', 'LHR', '2026-03-01', '14:00', '15:00'));
  assert.equal(one(flights).gap.to.iata, 'DXB');
  add(timed('LHR', 'DXB', '2026-03-01', '17:00', '23:00'));
  assert.equal(one(flights).gap, null);
  assert.deepEqual(one(flights).done.map(l => l.to.iata), ['LHR', 'DXB']);
});

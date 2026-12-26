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

const town = (city, cc, lat, lon) => ({ iata: '', city, name: city, cc, lat, lon });
const drive = { id: 'r', mode: 'car', number: '', date: '2026-03-01', journeyId: null, km: 250, min: 200,
  from: town('Galway', 'IE', 53.27, -9.05), to: town('Dublin', 'IE', 53.35, -6.26) };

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

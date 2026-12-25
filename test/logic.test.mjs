import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, stats, connectFlights, removeFlight, checkConnection, shiftPeriod, toJourneys } from '../public/js/logic.js';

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

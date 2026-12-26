// Made-up flights for trying the app out. Dates are relative to today.
import { distanceKm, estimateMinutes, estimateTrip } from './logic.js';

const A = (iata, city, cc, lat, lon) => ({ iata, name: city, city, cc, lat, lon });
const P = {
  DUB: A('DUB', 'Dublin', 'IE', 53.4287, -6.2621), LHR: A('LHR', 'London', 'GB', 51.4707, -0.4599),
  MAD: A('MAD', 'Madrid', 'ES', 40.4934, -3.5722), JFK: A('JFK', 'New York', 'US', 40.6394, -73.7793),
  CDG: A('CDG', 'Paris', 'FR', 49.0097, 2.5479), DXB: A('DXB', 'Dubai', 'AE', 25.2528, 55.3644),
  SIN: A('SIN', 'Singapore', 'SG', 1.3502, 103.994), FCO: A('FCO', 'Rome', 'IT', 41.8045, 12.2509),
  KEF: A('KEF', 'Reykjavík', 'IS', 63.985, -22.6056), FAO: A('FAO', 'Faro', 'PT', 37.0144, -7.9659),
};

export function demoData(today) {
  const ago = days => new Date(Date.parse(today) - days * 864e5).toISOString().slice(0, 10);
  const rows = [
    [430, 'EI164', 'DUB', 'LHR', 'Aer Lingus', 'Airbus A320'], [427, 'EI165', 'LHR', 'DUB', 'Aer Lingus', 'Airbus A320'],
    [300, 'EK162', 'DUB', 'DXB', 'Emirates', 'Boeing 777', 'x'], [299, 'EK354', 'DXB', 'SIN', 'Emirates', 'Airbus A380', 'x'],
    [285, 'EK355', 'SIN', 'DXB', 'Emirates', 'Airbus A380', 'y'], [285, 'EK161', 'DXB', 'DUB', 'Emirates', 'Boeing 777', 'y'],
    [240, 'FI417', 'DUB', 'KEF', 'Icelandair', 'Boeing 737 MAX'], [236, 'FI416', 'KEF', 'DUB', 'Icelandair', 'Boeing 737 MAX'],
    [170, 'FR7034', 'DUB', 'FAO', 'Ryanair', 'Boeing 737'], [160, 'FR7035', 'FAO', 'DUB', 'Ryanair', 'Boeing 737'],
    [95, 'EI105', 'DUB', 'JFK', 'Aer Lingus', 'Airbus A330'], [88, 'EI104', 'JFK', 'DUB', 'Aer Lingus', 'Airbus A330'],
    [40, 'AF1817', 'DUB', 'CDG', 'Air France', 'Airbus A220'], [39, 'AF1404', 'CDG', 'FCO', 'Air France', 'Airbus A320'],
    [35, 'EI403', 'FCO', 'DUB', 'Aer Lingus', 'Airbus A320'], [3, 'IB1885', 'DUB', 'MAD', 'Iberia', 'Airbus A320'],
  ];
  const flights = rows.map(([days, number, a, b, airline, aircraft, journey], i) => {
    const km = Math.round(distanceKm(P[a], P[b]));
    return { id: `d${i}`, journeyId: journey || null, number, date: ago(days), from: P[a], to: P[b], airline, aircraft,
      km, min: estimateMinutes(km), depLocal: null, arrLocal: null, depUtc: null, arrUtc: null, source: 'manual' };
  });
  const town = (city, cc, lat, lon) => ({ iata: '', name: city, city, cc, lat, lon });
  const ground = [
    [130, 'car', town('Dublin', 'IE', 53.3498, -6.2603), town('Galway', 'IE', 53.2707, -9.0568)],
    [60, 'train', town('Dublin', 'IE', 53.3498, -6.2603), town('Belfast', 'GB', 54.5973, -5.9301)],
    [200, 'ferry', town('Rosslare Harbour', 'IE', 52.2497, -6.3401), town('Cherbourg', 'FR', 49.6337, -1.6222)],
  ];
  ground.forEach(([days, mode, from, to], i) => {
    const { km, min } = estimateTrip(mode, distanceKm(from, to));
    flights.push({ id: `g${i}`, journeyId: null, mode, number: '', date: ago(days), from, to, airline: '', aircraft: '',
      km, min, depLocal: null, arrLocal: null, depUtc: null, arrUtc: null, source: 'manual' });
  });
  return { user: { name: 'Demo', email: '', home: P.DUB, countLayovers: false, miles: false, visited: ['ES', 'GR', 'MA'], social: {
    people: [{ id: 'steve', name: 'Steve' }, { id: 'bob', name: 'Bob' }, { id: 'john', name: 'John' }],
    groups: [{ id: 'fam', name: 'Fam', members: ['steve', 'bob', 'john'] }], countries: { GR: [['steve']] } } }, flights };
}

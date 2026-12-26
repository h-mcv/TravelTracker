import { connectFlights, splitJourney, removeFlight, distanceKm, estimateTrip } from './logic.js';
import { demoData } from './demo.js';

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw Object.assign(new Error('You appear to be offline.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
  return data;
}

export const remote = {
  demo: false,
  me: () => call('GET', '/api/me'),
  lookup: (number, date) => call('POST', '/api/lookup', { number, date }),
  addFlight: flight => call('POST', '/api/flights', { flight }),
  deleteFlight: id => call('DELETE', `/api/flights/${id}`),
  connect: flightIds => call('POST', '/api/journeys', { flightIds }),
  disconnect: id => call('DELETE', `/api/journeys/${id}`),
  settings: s => call('PUT', '/api/settings', s),
  signUp: (email, password) => call('POST', '/auth/signup', { email, password }),
  signIn: (email, password) => call('POST', '/auth/password', { email, password }),
  ticket: (data, type) => call('POST', '/api/ticket', { data, type }),
  visited: codes => call('PUT', '/api/visited', { codes }),
  social: data => call('PUT', '/api/social', data),
  tagTrip: (id, ids) => call('PUT', `/api/flights/${id}`, { with: ids }),
  logout: () => call('POST', '/auth/logout'),
  deleteAccount: () => call('DELETE', '/api/account'),
};

// The demo keeps everything in memory, so nothing is sent or saved anywhere.
export function demo(today) {
  const data = demoData(today);
  let next = 1;
  const flights = () => ({ flights: data.flights.map(f => ({ ...f })) });
  return {
    demo: true,
    me: async () => ({ user: data.user, ...flights() }),
    lookup: async () => { throw new Error('Flight lookup is switched off in the demo. Enter it by hand to try it.'); },
    addFlight: async flight => {
      const guess = estimateTrip(flight.mode || 'flight', distanceKm(flight.from, flight.to));
      const full = { ...flight, km: guess.km, min: flight.min || guess.min, id: `new${next++}`, journeyId: null };
      data.flights.push(full);
      return { flight: full };
    },
    deleteFlight: async id => { data.flights = removeFlight(data.flights, id); return flights(); },
    connect: async ids => {
      const result = connectFlights(data.flights, ids, `j${next++}`);
      if (result.error) throw new Error(result.error);
      data.flights = result.flights;
      return flights();
    },
    disconnect: async id => { data.flights = splitJourney(data.flights, id); return flights(); },
    settings: async s => { Object.assign(data.user, s); },
    ticket: async () => { throw new Error('Ticket reading is switched off in the demo.'); },
    visited: async codes => { data.user.visited = codes; },
    social: async s => { data.user.social = s; },
    tagTrip: async (id, ids) => { data.flights = data.flights.map(f => f.id === id ? { ...f, with: ids } : f); },
    logout: async () => {},
    deleteAccount: async () => {},
  };
}

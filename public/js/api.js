import { connectFlights, splitJourney, removeFlight, changeJourney, distanceKm, estimateTrip } from './logic.js';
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
  change: change => call('POST', '/api/changes', change),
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
  friends: () => call('GET', '/api/friends'),
  addFriend: code => call('POST', '/api/friends', { code }),
  acceptFriend: code => call('PUT', `/api/friends/${code}`),
  removeFriend: code => call('DELETE', `/api/friends/${code}`),
  setNickname: name => call('PUT', '/api/friends', { name }),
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
    change: async change => {
      const filled = leg => {
        const guess = estimateTrip(leg.mode || 'flight', distanceKm(leg.from, leg.to));
        return { ...leg, km: guess.km, min: leg.min || guess.min };
      };
      const result = changeJourney(data.flights, change.legs ? { ...change, legs: change.legs.map(filled) } : change,
        () => `new${next++}`);
      if (result.error) throw Object.assign(new Error(result.error), { status: result.status || 400 });
      data.flights = result.flights;
      return flights();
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
    friends: async () => {
      const of = (countries, flights, km, hours) => ({ countries, flights, km, hours, trips: flights + 2, continents: 3 });
      return { me: { code: 'DEMO2345', name: 'Demo', stats: { year: of(9, 12, 46508, 85), all: of(12, 16, 52000, 96) } },
        friends: [{ code: 'STEVE234', name: 'Steve', stats: { year: of(5, 8, 12000, 22), all: of(21, 60, 140000, 250) } },
          { code: 'AOXFE234', name: 'Aoife', stats: { year: of(11, 6, 30000, 48), all: of(18, 25, 70000, 120) } }],
        incoming: [], outgoing: [] };
    },
    addFriend: async () => { throw new Error('Adding friends is switched off in the demo.'); },
    acceptFriend: async () => {}, removeFriend: async () => {}, setNickname: async () => {},
    logout: async () => {},
    deleteAccount: async () => {},
  };
}

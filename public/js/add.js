// The add screen. A journey is built leg by leg: flights by number, drives, trains and ferries by place,
// or any of them from a ticket. The same screen adds the new legs after a delay or cancellation.
import { el, localDay, longDate, flag, countryName } from './dom.js';
import { loadAirports, searchAirports, completeAirport } from './airports.js';
import { searchPlaces } from './places.js';
import { whoPicker } from './people.js';
import { openSheet, busy, boardingPass, airportPicker, placePicker, credit } from './sheets.js';
import { connectionCandidates, checkConnection, arrives, distanceKm, estimateTrip, isFlight, modeOf, withYear, MODES } from './logic.js';

const TABS = [['flight', '✈️', 'Flight'], ['car', '🚗', 'Drive'], ['train', '🚆', 'Train'], ['ferry', '⛴️', 'Ferry']];
const tidy = v => v.toUpperCase().replace(/\s+/g, '');
const tooOld = day => Date.parse(localDay()) - Date.parse(day) > 365 * 864e5;
const minutesBetween = (a, b) => {
  const m = t => +t.slice(0, 2) * 60 + +t.slice(3);
  return Math.abs(m(a) - m(b));
};
const clockTime = t => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null);

/** Shrink a photo before sending it, which also turns iPhone HEIC photos into JPEG. */
async function prepare(file) {
  const read = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('That file could not be opened.'));
    reader.readAsDataURL(blob);
  });
  if (file.type === 'application/pdf') {
    if (file.size > 4e6) throw new Error('That PDF is too big. Take a screenshot of the ticket instead.');
    return { data: await read(file), type: file.type };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That picture could not be opened.'));
      img.src = url;
    });
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    const canvas = el('canvas');
    canvas.width = image.width * scale; canvas.height = image.height * scale;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return { data: await read(await new Promise(r => canvas.toBlob(r, 'image/jpeg', .85))), type: 'image/jpeg' };
  } finally { URL.revokeObjectURL(url); }
}

/** `replace` is the saved leg that went wrong, when what is being added is the way onwards from it. */
export function addFlight(app, { replace = null, done } = {}) {
  const sheet = openSheet(replace ? 'Your new route' : 'Add a journey');
  // `legs` is the journey so far; `more` holds the later flights of a connection; `found` saves repeat lookups, which cost allowance.
  const draft = { legs: [], hop: null, who: replace?.with || [], tab: 'flight', number: '', date: replace?.date || localDay(), more: [],
    road: 'car', from: null, to: null, operator: '', depLocal: '', arrLocal: '' };
  const found = new Map();
  const textInput = (value, placeholder, caps) => el('input', { type: 'text', placeholder, autocomplete: 'off', autocorrect: 'off',
    autocapitalize: caps ? 'characters' : 'words', value });

  /** Where the next leg most likely starts: where the last one ended, or where you are stuck. */
  const standing = () => {
    const last = draft.legs.at(-1)?.trip;
    if (last) return last.to;
    if (!replace) return null;
    return replace.status === 'missed' || !replace.status ? replace.to : replace.from;
  };
  const asPlace = p => p && { iata: '', name: p.name, city: p.city, cc: p.cc, lat: p.lat, lon: p.lon };

  /** Clear the form for another leg, starting where the last one finished. */
  const next = () => {
    const last = draft.legs.at(-1)?.trip;
    if (last) {
      const landed = arrives(last);
      draft.date = landed === null ? last.date : new Date(landed * 6e4).toISOString().slice(0, 10);
    }
    Object.assign(draft, { number: '', more: [], from: asPlace(standing()), to: null, operator: '', depLocal: '', arrLocal: '' });
    ask();
  };

  const ask = () => {
    sheet.title(draft.legs.length ? 'Add the next leg' : replace ? 'Your new route' : 'Add a journey');
    const tabs = el('div', { class: 'seg tabs' }, TABS.map(([key, icon, name]) => el('button', { type: 'button',
      class: draft.tab === key ? 'on' : '', onclick: () => {
        if (draft.tab === key) return;
        Object.assign(draft, { tab: key, from: asPlace(standing()), to: null, operator: '' }); ask();
      } }, el('span', {}, icon), name)));
    const scanError = el('p', { class: 'error' });
    const file = el('input', { type: 'file', accept: 'image/*,application/pdf', hidden: true });
    const scanButton = el('button', { type: 'button', class: 'btn scan', onclick: () => file.click() }, '📷 Upload a ticket or boarding pass');
    file.addEventListener('change', () => {
      if (!file.files[0]) return;
      scanButton.textContent = 'Reading your ticket…';
      busy(scanButton, scanError, () => scan(file.files[0]))
        .finally(() => { scanButton.textContent = '📷 Upload a ticket or boarding pass'; file.value = ''; });
    });
    sheet.show(draft.legs.length ? el('button', { type: 'button', class: 'btn alt', onclick: review }, '‹ Back to your journey') : null,
      replace && !draft.legs.length ? el('p', { class: 'note' }, 'Add how you are getting there now, one leg at a time. The old plan is kept, to work out how much later you arrive.') : null,
      tabs, scanButton, file, scanError, el('p', { class: 'or' }, 'or type it in'),
      ...(draft.tab === 'flight' ? flightForm() : groundForm()));
  };

  // ------------------------------------------------------------ flights

  const flightForm = () => {
    const number = textInput(draft.number, 'e.g. EI154', true);
    const date = el('input', { type: 'date', value: draft.date });
    const extras = draft.more.map((leg, i) => {
      const nth = i ? 'Third' : 'Second';
      const n = textInput(leg.number, 'e.g. EI154', true), d = el('input', { type: 'date', value: leg.date || draft.date });
      // Until it is changed, a later flight's date follows the first one.
      d.addEventListener('change', () => { leg.date = d.value; });
      date.addEventListener('change', () => { if (!leg.date) d.value = date.value; });
      return { n, leg, node: el('div', { class: 'leg' },
        el('div', { class: 'leg-head' }, el('b', {}, `${nth} flight`),
          el('button', { type: 'button', class: 'link-danger', onclick: () => { keep(); draft.more.splice(i, 1); ask(); } }, 'Remove')),
        el('label', {}, 'Flight number'), n, el('label', {}, 'Date of departure'), d) };
    });
    const error = el('p', { class: 'error' });
    const button = el('button', { class: 'btn', type: 'submit' }, extras.length ? 'Find flights' : 'Find flight');
    const keep = () => {
      draft.number = tidy(number.value); draft.date = date.value;
      for (const x of extras) x.leg.number = tidy(x.n.value);
    };
    const submit = e => {
      e.preventDefault(); keep();
      const wanted = [{ number: draft.number, date: draft.date },
        ...draft.more.map(l => ({ number: l.number, date: l.date || draft.date }))];
      if (wanted.some(w => !w.number || !w.date)) { error.textContent = 'Enter the flight number and date for each flight.'; return; }
      if (wanted.some(w => tooOld(w.date))) {
        if (wanted.length === 1) return byHand({}, 'Automatic lookup only reaches back one year, so this one needs its airports.');
        error.textContent = 'Automatic lookup only reaches back one year. Add older flights one at a time by hand.';
        return;
      }
      busy(button, error, async () => {
        const airports = await loadAirports();
        const legs = [];
        for (const w of wanted) {
          const matches = (await lookup(w)).map(c => complete(c, airports, w.number)).filter(Boolean);
          if (!matches.length) {
            if (wanted.length === 1) return byHand({}, 'No flight found for that number and date. Check them, or enter the airports yourself.');
            throw new Error(`No flight found for ${w.number} on ${longDate(w.date)}. Check the number and date.`);
          }
          legs.push(matches);
        }
        if (legs.length > 1) return include(combine(legs).map(trip => ({ trip })));
        if (legs[0].length === 1) include([{ trip: legs[0][0] }]); else choose(legs[0]);
      });
    };
    const addLeg = draft.more.length < 2 ? el('button', { type: 'button', class: 'btn alt', onclick: () => {
      keep(); draft.more.push({ number: '', date: '' }); ask();
    } }, '+ Add connection') : null;
    if (extras.length) requestAnimationFrame(() => extras[extras.length - 1].node.scrollIntoView({ block: 'nearest' }));
    return [el('form', { onsubmit: submit }, el('label', {}, 'Flight number'), number, el('label', {}, 'Date of departure'), date,
      ...extras.map(x => x.node), addLeg, button), error,
    extras.length ? null : el('button', { class: 'btn alt', onclick: () => { keep(); byHand(); } }, 'Enter it by hand')];
  };

  let lastLookup = 0;
  const lookup = async ({ number, date }) => {
    const key = `${number} ${date}`;
    if (!found.has(key)) {
      // The free flight data plan allows one request a second.
      const wait = lastLookup + 1200 - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      const { candidates } = await app.api.lookup(number, date);
      lastLookup = Date.now();
      if (!candidates.length) return candidates;
      found.set(key, candidates);
    }
    return found.get(key);
  };

  const complete = (c, airports, typed) => {
    const from = completeAirport(airports, c.from), to = completeAirport(airports, c.to);
    if (!from.iata || !to.iata || from.lat === null || to.lat === null) return null;
    const timed = c.depUtc && c.arrUtc ? Math.round((Date.parse(c.arrUtc) - Date.parse(c.depUtc)) / 60000) : 0;
    const guess = estimateTrip('flight', distanceKm(from, to));
    return { ...c, mode: 'flight', from, to, km: guess.km, number: c.number || typed, source: 'api',
      min: timed > 0 ? timed : guess.min, minEstimated: !(timed > 0) };
  };

  /** A number can fly several routes in a day, so take the combination that joins up. */
  const combine = options => {
    const combos = options.reduce((all, matches) => all.flatMap(c => matches.map(m => [...c, m])), [[]]);
    return combos.find(c => joinedOrder(c)) || combos[0];
  };
  const joinedOrder = trips => {
    const check = checkConnection(trips.map((t, i) => ({ ...t, id: String(i) })));
    return check.ok ? check.legs : null;
  };

  const choose = options => {
    sheet.title('Which one?');
    sheet.show(el('p', { class: 'note' }, 'That number flew more than one route that day.'),
      ...options.map(f => el('button', { class: 'row', onclick: () => include([{ trip: f }]) },
        el('div', { class: 'grow' }, el('b', {}, `${f.from.iata} → ${f.to.iata}`),
          el('small', {}, `${f.from.city} to ${f.to.city} ${f.depLocal || ''}`)))),
      el('button', { class: 'btn alt', onclick: ask }, 'Back'));
  };

  const byHand = (prefill = {}, message) => {
    sheet.title('Enter by hand');
    let from = prefill.from || (standing()?.iata ? standing() : null), to = prefill.to || null;
    const typed = prefill.number ?? draft.number;
    const number = textInput(typed, 'Optional', true);
    const date = el('input', { type: 'date', value: prefill.date || draft.date });
    const known = app.flights().find(f => isFlight(f) && f.airline && typed && f.number.slice(0, 2) === typed.slice(0, 2));
    const airline = textInput(prefill.airline || known?.airline || '', 'Optional');
    const times = timeInputs(prefill.depLocal, prefill.arrLocal);
    const error = el('p', { class: 'error' });
    const add = () => {
      const day = date.value;
      if (!from || !to || !day) { error.textContent = 'Pick a date and both airports from the list.'; return; }
      if (from.iata === to.iata) { error.textContent = 'The two airports are the same.'; return; }
      const guess = estimateTrip('flight', distanceKm(from, to));
      include([{ trip: { mode: 'flight', number: tidy(number.value), date: day, from, to, airline: airline.value.trim(), aircraft: '', reg: '',
        ...times.read(), depUtc: null, arrUtc: null, ...guess, minEstimated: true, source: prefill.source || 'manual' } }]);
    };
    sheet.show(message ? el('p', { class: 'note' }, message) : null,
      airportPicker('From', from, a => { from = a; }), airportPicker('To', to, a => { to = a; }),
      el('label', {}, 'Date of departure'), date, times.node, el('label', {}, 'Flight number'), number, el('label', {}, 'Airline'), airline, error,
      el('button', { class: 'btn', onclick: add }, 'Add this flight'), el('button', { class: 'btn alt', onclick: ask }, 'Back'));
  };

  /** Optional clock times, which are what waits between legs are worked out from. */
  const timeInputs = (dep, arr) => {
    const a = el('input', { type: 'time', value: dep || '', 'aria-label': 'Leaves at' });
    const b = el('input', { type: 'time', value: arr || '', 'aria-label': 'Arrives at' });
    return { read: () => ({ depLocal: clockTime(a.value), arrLocal: clockTime(b.value) }),
      node: el('div', {}, el('div', { class: 'pair' }, el('div', {}, el('label', {}, 'Leaves'), a), el('div', {}, el('label', {}, 'Arrives'), b)),
        el('p', { class: 'note' }, 'Times are optional. They let waiting time and lateness be counted.')) };
  };

  // ------------------------------------------------------------ drives, buses, trains, ferries

  const groundTrip = ({ mode, from, to, date, airline = '', number = '', depLocal = null, arrLocal = null, source = 'manual' }) => {
    const guess = estimateTrip(mode, distanceKm(from, to));
    // Land and sea trips rarely change time zone, so printed times give the length.
    let depUtc = null, arrUtc = null, min = guess.min;
    if (depLocal && arrLocal) {
      const start = Date.parse(`${date}T${depLocal}:00Z`);
      let end = Date.parse(`${date}T${arrLocal}:00Z`);
      if (end <= start) end += 864e5;
      depUtc = new Date(start).toISOString(); arrUtc = new Date(end).toISOString(); min = (end - start) / 60000;
    }
    return { mode, number, date, from, to, airline, aircraft: '', reg: '', depLocal, arrLocal, depUtc, arrUtc,
      km: guess.km, min, minEstimated: !depUtc, source };
  };

  const groundForm = () => {
    const road = draft.tab === 'car';
    const mode = road ? draft.road : draft.tab;
    const choice = road ? el('div', { class: 'seg' }, [['car', '🚗 Car'], ['bus', '🚌 Bus']].map(([key, name]) =>
      el('button', { type: 'button', class: draft.road === key ? 'on' : '', onclick: () => { keep(); draft.road = key; ask(); } }, name))) : null;
    const date = el('input', { type: 'date', value: draft.date });
    const operator = mode === 'car' ? null : textInput(draft.operator, 'Optional');
    const times = timeInputs(draft.depLocal, draft.arrLocal);
    const keep = () => {
      draft.date = date.value; draft.operator = operator?.value.trim() || '';
      const t = times.read(); draft.depLocal = t.depLocal || ''; draft.arrLocal = t.arrLocal || '';
    };
    const error = el('p', { class: 'error' });
    const add = () => {
      keep();
      if (!draft.from || !draft.to || !draft.date) { error.textContent = 'Pick a date, and a start and end from the list.'; return; }
      if (distanceKm(draft.from, draft.to) < 0.3) { error.textContent = 'The start and end are the same place.'; return; }
      include([{ trip: groundTrip({ mode, from: draft.from, to: draft.to, date: draft.date, airline: draft.operator, ...times.read() }) }]);
    };
    return [choice, placePicker('From', draft.from, mode, p => { draft.from = p; }), placePicker('To', draft.to, mode, p => { draft.to = p; }),
      el('label', {}, 'Date'), date, times.node, operator && el('label', {}, 'Operator'), operator, error,
      el('button', { class: 'btn', onclick: add }, 'Add this leg'),
      el('p', { class: 'note' }, 'Place search by Photon, © OpenStreetMap contributors.')];
  };

  /** Open the right form with whatever is already known. */
  const edit = (trip, message) => {
    if (isFlight(trip)) return byHand(trip, message);
    const mode = modeOf(trip);
    Object.assign(draft, { tab: mode === 'bus' ? 'car' : mode, road: mode === 'bus' ? 'bus' : 'car',
      from: trip.from, to: trip.to, date: trip.date || draft.date, operator: trip.airline || '',
      depLocal: trip.depLocal || '', arrLocal: trip.arrLocal || '' });
    ask();
    if (message) sheet.body.prepend(el('p', { class: 'note' }, message));
  };

  // ------------------------------------------------------------ tickets

  async function scan(chosen) {
    const { data, type } = await prepare(chosen);
    const { legs } = await app.api.ticket(data, type);
    if (!legs.length) throw new Error('No journey found on that. Try a clearer photo of the ticket.');
    const items = [], unread = [];
    for (const leg of legs) {
      const item = await fromTicket(leg);
      (item.trip ? items : unread).push(item);
    }
    if (!items.length) return edit(unread[0].partial, 'Only part of the ticket could be read. Fill in the rest.');
    const skipped = unread.length ? `${unread.length} part of the ticket could not be read, so add it separately.` : null;
    include(items, skipped);
  }

  async function fromTicket(leg) {
    const mode = MODES[leg.mode] ? leg.mode : 'flight';
    const date = withYear(leg.date, localDay());
    const depLocal = clockTime(leg.depTime), arrLocal = clockTime(leg.arrTime);
    const number = tidy(leg.number).replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const notes = [];
    if (date && leg.date !== date) notes.push(`The ticket shows no year, so check ${longDate(date)} is right.`);
    const known = { mode, number, date, depLocal, arrLocal, airline: leg.operator, source: 'ticket' };

    if (mode !== 'flight') {
      const place = async text => {
        try { return (await searchPlaces(text))[0] || (await searchPlaces(text.split(',')[0]))[0] || null; }
        catch { return null; }
      };
      const from = await place(leg.fromPlace), to = await place(leg.toPlace);
      if (!from || !to || !date) return { partial: { ...known, from, to } };
      notes.push(`Ticket says ${leg.fromPlace} to ${leg.toPlace}. Check the places match.`);
      return { trip: groundTrip({ ...known, from, to }), notes };
    }

    const airports = await loadAirports();
    const airport = (code, text) => airports.find(a => a.iata === code.toUpperCase()) || searchAirports(airports, text.split(',')[0], 1)[0] || null;
    const from = airport(leg.fromCode, leg.fromPlace), to = airport(leg.toCode, leg.toPlace);
    if (number && date && !tooOld(date)) {
      try {
        const matches = (await lookup({ number, date })).map(c => complete(c, airports, number)).filter(Boolean);
        const match = matches.find(m => (!from || m.from.iata === from.iata) && (!to || m.to.iata === to.iata));
        if (match) {
          notes.push('✓ The route matches the flight data.');
          if (depLocal && match.depLocal && minutesBetween(depLocal, match.depLocal) > 10) {
            notes.push(`Your ticket says it leaves at ${depLocal}, the flight data says ${match.depLocal}. It may have been delayed or rescheduled.`);
          }
          return { trip: match, notes };
        }
        notes.push(matches.length
          ? `The flight data has ${number} flying ${matches[0].from.iata} → ${matches[0].to.iata}, which is not what your ticket says, so these are the ticket’s details.`
          : `No flight data for ${number}, so these are the ticket’s details.`);
      } catch (e) {
        notes.push(`Could not check the flight data (${e.message}) These are the ticket’s details.`);
      }
    } else notes.push('Taken from the ticket, without checking flight data.');
    if (!from || !to || !date || from.iata === to.iata) return { partial: { ...known, from, to } };
    const guess = estimateTrip('flight', distanceKm(from, to));
    return { trip: { ...known, from, to, aircraft: '', reg: '', depUtc: null, arrUtc: null, ...guess, minEstimated: true }, notes };
  }

  // ------------------------------------------------------------ checking and saving

  const noteList = notes => (notes || []).map(n => el('p', { class: n.startsWith('✓') ? 'note good' : 'note' }, n));

  /** Put found legs on the end of the journey and show it. */
  const include = (items, warning) => {
    draft.legs.push(...items);
    draft.warning = warning;
    review();
  };

  const review = () => {
    if (!draft.legs.length) return ask();
    sheet.title(replace ? 'Your new route' : draft.legs.length > 1 ? 'Your journey' : 'Is this right?');
    const trips = draft.legs.map(i => i.trip);
    const error = el('p', { class: 'error' });
    const yes = el('button', { class: 'btn', onclick: () => busy(yes, error, save) },
      replace ? 'Save new route' : trips.length > 1 ? `Save journey · ${trips.length} legs` : 'Yes, add it');
    const passes = draft.legs.flatMap((item, i) => [
      ...noteList(item.notes), boardingPass(item.trip, app.user().miles),
      el('div', { class: 'pass-actions' },
        el('button', { type: 'button', class: 'link', onclick: () => { draft.legs.splice(i, 1); edit(item.trip); } }, 'Change'),
        el('button', { type: 'button', class: 'link-danger', onclick: () => { draft.legs.splice(i, 1); review(); } }, 'Remove')),
    ]);
    sheet.show(draft.warning ? el('p', { class: 'note' }, draft.warning) : null, ...passes,
      trips.some(t => t.source === 'api') ? credit() : null,
      el('button', { type: 'button', class: 'btn alt', onclick: next }, '+ Add another leg'),
      hopRow(), replace ? null : who(), error, yes);
  };

  /** A taxi or short drive at the end, which only changes where the journey finished. */
  const hopRow = () => {
    const box = el('div', {});
    const open = () => box.replaceChildren(placePicker('Short hop to', draft.hop, 'car', p => {
      draft.hop = p;
      if (p) review();
    }), el('p', { class: 'note' }, 'This becomes your destination. No extra drive is added.'));
    box.append(draft.hop
      ? el('div', { class: 'hop-set' }, el('span', {}, `🚕 Then a short hop to ${draft.hop.city || draft.hop.name} ${flag(draft.hop.cc)} ${countryName(draft.hop.cc)}`),
        el('button', { type: 'button', class: 'link-danger', onclick: () => { draft.hop = null; review(); } }, 'Remove'))
      : el('button', { type: 'button', class: 'btn alt', onclick: open }, '🚕 Finish somewhere else (short hop)'));
    return box;
  };

  const who = () => whoPicker(app, draft.who, ids => { draft.who = ids; });

  const save = async () => {
    const legs = draft.legs.map((i, n) => ({ ...i.trip, with: draft.who,
      ...(draft.hop && n === draft.legs.length - 1 ? { hop: draft.hop } : {}) }));
    if (replace) {
      await app.change({ action: 'replace', id: replace.id, legs });
      sheet.close();
      return done?.();
    }
    const added = await app.addJourney(legs);
    if (added.length === 1 && !draft.hop) offerConnection(added[0]); else sheet.close();
  };

  const offerConnection = added => {
    const matches = isFlight(added) && !added.pending ? connectionCandidates(app.flights(), added) : [];
    if (!matches.length) return sheet.close();
    sheet.title('Connecting flight?');
    const error = el('p', { class: 'error' });
    sheet.show(el('p', { class: 'note' }, `${added.from.iata} → ${added.to.iata} is added. It lines up with:`),
      ...matches.slice(0, 4).map(m => {
        const button = el('button', { class: 'row', onclick: () => busy(button, error, async () => {
          await app.connect([added.id, m.id]); sheet.close();
        }) }, el('div', { class: 'grow' }, el('b', {}, `Join with ${m.number || 'flight'} ${m.from.iata} → ${m.to.iata}`),
          el('small', {}, longDate(m.date))));
        return button;
      }), error, el('button', { class: 'btn alt', onclick: () => sheet.close() }, 'Keep them separate'));
  };

  ask();
}

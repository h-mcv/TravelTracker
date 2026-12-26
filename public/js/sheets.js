// The slide-up screens: add a flight, flight list, one journey, settings.
import { el, flag, countryName, distance, duration, longDate, localDay, plural } from './dom.js';
import { loadAirports, searchAirports, completeAirport } from './airports.js';
import { toJourneys, connectionCandidates, checkConnection, distanceKm, estimateMinutes } from './logic.js';

const credit = () => el('p', { class: 'note' }, 'Flight data by ',
  el('a', { href: 'https://aerodatabox.com', target: '_blank', rel: 'noopener' }, 'AeroDataBox'));

export function openSheet(title) {
  document.querySelector('.sheet-back')?.remove();
  const heading = el('h2', {}, title);
  const body = el('div', { class: 'body' });
  const close = () => back.remove();
  const header = el('header', {}, heading, el('button', { class: 'x', 'aria-label': 'Close', onclick: close }, '×'));
  const sheet = el('div', { class: 'sheet', role: 'dialog' }, header, body);
  const back = el('div', { class: 'sheet-back', onclick: e => { if (e.target === back) close(); } }, sheet);
  swipeToClose(header, sheet, close);
  document.body.append(back);
  return { body, close, title: t => { heading.textContent = t; }, show: (...nodes) => { body.replaceChildren(...nodes.filter(Boolean)); body.scrollTop = 0; } };
}

/** Drag the top of a sheet down to dismiss it. */
function swipeToClose(handle, sheet, close) {
  let from = null, moved = 0;
  handle.addEventListener('touchstart', e => { from = e.touches[0].clientY; moved = 0; }, { passive: true });
  handle.addEventListener('touchmove', e => {
    moved = Math.max(0, e.touches[0].clientY - from);
    sheet.style.animation = 'none';
    sheet.style.transform = `translateY(${moved}px)`;
  }, { passive: true });
  const end = () => { if (moved > 90) close(); else sheet.style.transform = ''; moved = 0; };
  handle.addEventListener('touchend', end);
  handle.addEventListener('touchcancel', end);
}

/** Run an action with the button disabled, showing any failure underneath. */
async function busy(button, errorBox, action) {
  button.disabled = true; errorBox.textContent = '';
  try { await action(); }
  catch (e) { errorBox.textContent = e.message; }
  finally { button.disabled = false; }
}

function airportPicker(label, initial, onPick) {
  const input = el('input', { type: 'search', placeholder: 'City, airport or code', autocomplete: 'off', autocorrect: 'off',
    value: initial ? `${initial.city || initial.name} (${initial.iata})` : '' });
  const options = el('div', { class: 'options' });
  input.addEventListener('input', async () => {
    onPick(null);
    const found = searchAirports(await loadAirports(), input.value);
    options.replaceChildren(...found.map(a => el('button', { type: 'button', onclick: () => {
      input.value = `${a.city || a.name} (${a.iata})`; options.replaceChildren(); onPick(a);
    } }, `${flag(a.cc)} ${a.city || a.name} · ${a.iata}`, el('small', {}, a.name))));
  });
  return el('div', {}, el('label', {}, label), input, options);
}

export function boardingPass(f, miles) {
  const end = (a, time) => el('div', {}, el('b', {}, a.iata), el('small', {}, a.city || a.name), el('small', {}, time || ''));
  const fact = (label, value) => value ? el('div', {}, el('span', {}, label), value) : null;
  return el('div', { class: 'pass' },
    el('div', { class: 'route' }, end(f.from, f.depLocal), el('div', { class: 'mid' }), end(f.to, f.arrLocal)),
    el('div', { class: 'facts' },
      fact('Date', longDate(f.date)), fact('Flight', f.number),
      fact('Airline', f.airline), fact('Aircraft', f.aircraft),
      fact('Distance', distance(f.km, miles)), fact(f.minEstimated ? 'Time (estimate)' : 'Time', duration(f.min)),
      fact('From', `${flag(f.from.cc)} ${countryName(f.from.cc)}`), fact('To', `${flag(f.to.cc)} ${countryName(f.to.cc)}`)));
}

// ---------------------------------------------------------------- add a flight

export function addFlight(app) {
  const sheet = openSheet('Add a flight');
  const draft = { number: '', date: localDay() };

  const ask = () => {
    sheet.title('Add a flight');
    const number = el('input', { type: 'text', placeholder: 'e.g. EI154', autocapitalize: 'characters', autocomplete: 'off',
      autocorrect: 'off', value: draft.number });
    const date = el('input', { type: 'date', value: draft.date });
    const error = el('p', { class: 'error' });
    const button = el('button', { class: 'btn', type: 'submit' }, 'Find flight');
    const keep = () => { draft.number = number.value.toUpperCase().replace(/\s+/g, ''); draft.date = date.value; };
    const submit = e => {
      e.preventDefault(); keep();
      if (!draft.number || !draft.date) { error.textContent = 'Enter the flight number and date.'; return; }
      if (Date.parse(localDay()) - Date.parse(draft.date) > 365 * 864e5) {
        return manual('Automatic lookup only reaches back one year, so this one needs its airports.');
      }
      busy(button, error, async () => {
        const [{ candidates }, airports] = await Promise.all([app.api.lookup(draft.number, draft.date), loadAirports()]);
        const found = candidates.map(c => complete(c, airports)).filter(Boolean);
        if (!found.length) return manual('No flight found for that number and date. Check them, or enter the airports yourself.');
        if (found.length === 1) confirm(found[0], ask); else choose(found);
      });
    };
    sheet.show(el('form', { onsubmit: submit }, el('label', {}, 'Flight number'), number, el('label', {}, 'Date of departure'), date, button), error,
      el('button', { class: 'btn alt', onclick: () => { keep(); manual(); } }, 'Enter it by hand'));
  };

  const complete = (c, airports) => {
    const from = completeAirport(airports, c.from), to = completeAirport(airports, c.to);
    if (!from.iata || !to.iata || from.lat === null || to.lat === null) return null;
    const km = Math.round(distanceKm(from, to));
    const timed = c.depUtc && c.arrUtc ? Math.round((Date.parse(c.arrUtc) - Date.parse(c.depUtc)) / 60000) : 0;
    return { ...c, from, to, km, number: c.number || draft.number, source: 'api',
      min: timed > 0 ? timed : estimateMinutes(km), minEstimated: !(timed > 0) };
  };

  const choose = found => {
    sheet.title('Which one?');
    sheet.show(el('p', { class: 'note' }, 'That number flew more than one route that day.'),
      ...found.map(f => el('button', { class: 'row', onclick: () => confirm(f, () => choose(found)) },
        el('div', { class: 'grow' }, el('b', {}, `${f.from.iata} → ${f.to.iata}`),
          el('small', {}, `${f.from.city} to ${f.to.city} ${f.depLocal || ''}`)))),
      el('button', { class: 'btn alt', onclick: ask }, 'Back'));
  };

  const manual = message => {
    sheet.title('Enter by hand');
    let from = null, to = null;
    const number = el('input', { type: 'text', placeholder: 'Optional', autocapitalize: 'characters', value: draft.number });
    const date = el('input', { type: 'date', value: draft.date });
    const known = app.flights().find(f => f.airline && draft.number && f.number.slice(0, 2) === draft.number.slice(0, 2));
    const airline = el('input', { type: 'text', placeholder: 'Optional', value: known?.airline || '' });
    const error = el('p', { class: 'error' });
    const next = () => {
      draft.number = number.value.toUpperCase().replace(/\s+/g, ''); draft.date = date.value;
      if (!from || !to || !draft.date) { error.textContent = 'Pick a date and both airports from the list.'; return; }
      if (from.iata === to.iata) { error.textContent = 'The two airports are the same.'; return; }
      const km = Math.round(distanceKm(from, to));
      confirm({ number: draft.number, date: draft.date, from, to, airline: airline.value.trim(), aircraft: '', reg: '',
        depLocal: null, arrLocal: null, depUtc: null, arrUtc: null, km, min: estimateMinutes(km), minEstimated: true, source: 'manual' },
      () => manual(message));
    };
    sheet.show(message ? el('p', { class: 'note' }, message) : null,
      airportPicker('From', null, a => { from = a; }), airportPicker('To', null, a => { to = a; }),
      el('label', {}, 'Date of departure'), date, el('label', {}, 'Flight number'), number, el('label', {}, 'Airline'), airline, error,
      el('button', { class: 'btn', onclick: next }, 'Continue'), el('button', { class: 'btn alt', onclick: ask }, 'Back'));
  };

  const confirm = (flight, back) => {
    sheet.title('Is this right?');
    const error = el('p', { class: 'error' });
    const yes = el('button', { class: 'btn', onclick: () => busy(yes, error, async () => {
      const added = await app.add(flight);
      offerConnection(added);
    }) }, 'Yes, add it');
    sheet.show(boardingPass(flight, app.user().miles), flight.source === 'api' ? credit() : null, error, yes,
      el('button', { class: 'btn alt', onclick: back }, 'No, go back'));
  };

  const offerConnection = added => {
    const matches = connectionCandidates(app.flights(), added);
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

// ---------------------------------------------------------------- flight list and detail

const title = j => [j.from.iata, ...j.layovers.map(a => a.iata), j.to.iata].join(' → ');

export function flightList(app, journeys, label) {
  const sheet = openSheet(`Flights · ${label}`);
  const picked = new Set();
  let selecting = false;

  const draw = () => {
    const error = el('p', { class: 'error' });
    const connect = el('button', { class: 'btn', disabled: picked.size < 2, onclick: () => busy(connect, error, async () => {
      await app.connect([...picked]); sheet.close();
    }) }, picked.size < 2 ? 'Tick two or more flights' : `Connect ${picked.size} flights`);
    // Connecting can reach outside the period on screen, so choose from every flight.
    const shown = selecting ? toJourneys(app.flights()) : journeys;
    const rows = [...shown].reverse().map(j => {
      const ids = j.legs.map(l => l.id);
      const on = ids.every(id => picked.has(id));
      return el('button', { class: `row${on ? ' picked' : ''}`, onclick: () => {
        if (!selecting) return journeyDetail(app, j);
        for (const id of ids) on ? picked.delete(id) : picked.add(id);
        draw();
      } },
      selecting ? el('span', {}, on ? '☑' : '☐') : el('span', {}, flag(j.to.cc)),
      el('div', { class: 'grow' }, el('b', {}, title(j)),
        el('small', {}, `${longDate(j.date)} · ${j.legs.map(l => l.number).filter(Boolean).join(', ') || 'entered by hand'} · ${distance(j.km, app.user().miles)}`)),
      j.legs.length > 1 ? el('span', { class: 'tag' }, 'Connection') : null);
    });
    const toggle = el('button', { class: 'btn alt', onclick: () => { selecting = !selecting; picked.clear(); draw(); } },
      selecting ? 'Cancel' : 'Connect flights together');
    const scroll = sheet.body.scrollTop;
    sheet.show(app.flights().length > 1 ? toggle : null, selecting ? connect : null, error, ...rows,
      rows.length ? credit() : el('p', { class: 'note' }, 'No flights in this period yet.'));
    sheet.body.scrollTop = scroll;
  };
  draw();
}

function journeyDetail(app, journey) {
  const sheet = openSheet(title(journey));
  const error = el('p', { class: 'error' });
  const legs = journey.legs.map(leg => {
    const remove = el('button', { class: 'btn danger', onclick: () => {
      if (window.confirm(`Delete ${leg.from.iata} → ${leg.to.iata} on ${longDate(leg.date)}?`)) {
        busy(remove, error, async () => { await app.remove(leg.id); sheet.close(); });
      }
    } }, 'Delete this flight');
    return el('div', {}, boardingPass(leg, app.user().miles), remove);
  });
  const split = journey.legs.length > 1 ? el('button', { class: 'btn alt', onclick: () => busy(split, error, async () => {
    await app.disconnect(journey.id); sheet.close();
  }) }, 'Split into separate flights') : null;
  const layover = journey.layovers.length
    ? el('p', { class: 'note' }, `${plural(journey.legs.length, 'leg')}, connecting in ${journey.layovers.map(a => a.city).join(' and ')}.`) : null;
  sheet.show(layover, ...legs, split, error);
}

// ---------------------------------------------------------------- settings

export function settings(app) {
  const sheet = openSheet('Settings');
  const user = app.user();
  const error = el('p', { class: 'error' });
  const save = change => app.saveSettings(change).then(() => { error.textContent = ''; }, e => { error.textContent = e.message; });
  const check = (label, key) => el('label', { class: 'check' },
    el('input', { type: 'checkbox', checked: !!user[key], onchange: e => save({ [key]: e.target.checked }) }), label);
  const picker = airportPicker('Home airport', user.home, a => {
    if (a) save({ home: { iata: a.iata, name: a.name, city: a.city, cc: a.cc, lat: a.lat, lon: a.lon } });
  });
  sheet.show(picker, check('Show distances in miles', 'miles'), check('Count layover countries as visited', 'countLayovers'), error,
    el('p', { class: 'note' }, app.api.demo ? 'Demo mode: nothing is saved.' : `Signed in as ${user.email}`),
    el('button', { class: 'btn alt', onclick: () => app.signOut() }, app.api.demo ? 'Leave the demo' : 'Sign out'),
    app.api.demo ? null : el('button', { class: 'btn danger', onclick: () => {
      if (window.confirm('Delete your account and every saved flight? This cannot be undone.')) app.deleteAccount().catch(e => { error.textContent = e.message; });
    } }, 'Delete my account and data'),
    credit());
}

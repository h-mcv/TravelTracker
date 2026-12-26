// The slide-up screens: add a flight, flight list, one journey, settings.
import { el, flag, countryName, distance, duration, longDate, localDay, plural } from './dom.js';
import { loadAirports, searchAirports, nearestAirports } from './airports.js';
import { whoText, whoPicker, newTag } from './people.js';
import { toJourneys, MODES, modeOf, isFlight, label } from './logic.js';

export const credit = () => el('p', { class: 'note' }, 'Flight data by ',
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
export async function busy(button, errorBox, action) {
  button.disabled = true; errorBox.textContent = '';
  try { await action(); }
  catch (e) { errorBox.textContent = e.message; }
  finally { button.disabled = false; }
}

const whereAmI = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error('This device cannot share its location.'));
  navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
    e => reject(new Error(e.code === 1 ? 'Location is blocked. Allow it in your iPhone settings, or type the place.'
      : 'Your location could not be found. Type the place instead.')),
    { timeout: 15000, maximumAge: 120000 });
});

/** A button under a From or To box: `find` turns a position into choices, `show` lists them. */
export function hereButton(find, show) {
  const error = el('p', { class: 'error' });
  const button = el('button', { type: 'button', class: 'here', onclick: () => {
    button.textContent = 'Finding you…';
    busy(button, error, async () => {
      const choices = await find(await whereAmI());
      if (!choices.length) throw new Error('Nothing found near you. Type the place instead.');
      show(choices);
    }).finally(() => { button.textContent = '📍 Use current location'; });
  } }, '📍 Use current location');
  return [button, error];
}

export function airportPicker(label, initial, onPick) {
  const input = el('input', { type: 'search', placeholder: 'City, airport or code', autocomplete: 'off', autocorrect: 'off',
    value: initial ? `${initial.city || initial.name} (${initial.iata})` : '' });
  const options = el('div', { class: 'options' });
  const show = found => options.replaceChildren(...found.map(a => el('button', { type: 'button', onclick: () => {
    input.value = `${a.city || a.name} (${a.iata})`; options.replaceChildren(); onPick(a);
  } }, `${flag(a.cc)} ${a.city || a.name} · ${a.iata}`, el('small', {}, a.name))));
  input.addEventListener('input', async () => {
    onPick(null);
    show(searchAirports(await loadAirports(), input.value));
  });
  return el('div', {}, el('label', {}, label), input,
    ...hereButton(async here => nearestAirports(await loadAirports(), here), found => { onPick(null); input.value = ''; show(found); }), options);
}

export function boardingPass(f, miles) {
  const flight = isFlight(f);
  const end = (a, time) => el('div', {}, el('b', { class: flight ? '' : 'town' }, label(a)),
    el('small', {}, flight ? a.city || a.name : a.detail || countryName(a.cc)), el('small', {}, time || ''));
  const fact = (name, value) => value ? el('div', {}, el('span', {}, name), value) : null;
  return el('div', { class: 'pass' },
    el('div', { class: 'route' }, end(f.from, f.depLocal), el('div', { class: 'mid', 'data-icon': MODES[modeOf(f)].icon }), end(f.to, f.arrLocal)),
    el('div', { class: 'facts' },
      fact('Date', longDate(f.date)), fact(flight ? 'Flight' : 'Service', f.number),
      fact(flight ? 'Airline' : 'Operator', f.airline), fact('Aircraft', f.aircraft),
      fact(flight ? 'Distance' : 'Distance (estimate)', distance(f.km, miles)), fact(f.minEstimated ? 'Time (estimate)' : 'Time', duration(f.min)),
      fact('From', `${flag(f.from.cc)} ${countryName(f.from.cc)}`), fact('To', `${flag(f.to.cc)} ${countryName(f.to.cc)}`)));
}

// ---------------------------------------------------------------- flight list and detail

const title = j => [j.from, ...j.layovers, j.to].map(label).join(' → ');

export function flightList(app, journeys, period) {
  const sheet = openSheet(`Trips · ${period}`);
  const picked = new Set();
  let selecting = false;

  const draw = () => {
    const error = el('p', { class: 'error' });
    const connect = el('button', { class: 'btn', disabled: picked.size < 2, onclick: () => busy(connect, error, async () => {
      await app.connect([...picked]); sheet.close();
    }) }, picked.size < 2 ? 'Tick two or more flights' : `Connect ${picked.size} flights`);
    // Connecting can reach outside the period on screen, so choose from every flight.
    const shown = selecting ? toJourneys(app.flights().filter(isFlight)) : journeys;
    const rows = [...shown].reverse().map(j => {
      const ids = j.legs.map(l => l.id);
      const on = ids.every(id => picked.has(id));
      return el('button', { class: `row${on ? ' picked' : ''}`, onclick: () => {
        if (!selecting) return journeyDetail(app, j);
        for (const id of ids) on ? picked.delete(id) : picked.add(id);
        draw();
      } },
      selecting ? el('span', {}, on ? '☑' : '☐') : el('span', {}, MODES[modeOf(j.legs[0])].icon),
      el('div', { class: 'grow' }, el('b', {}, `${title(j)} ${flag(j.to.cc)}`),
        el('small', {}, `${longDate(j.date)} · ${j.legs.map(l => l.number).filter(Boolean).join(', ') || (j.legs[0].source === 'ticket' ? 'from a ticket' : 'entered by hand')} · ${distance(j.km, app.user().miles)}`),
        j.legs[0].with?.length ? el('small', {}, `With ${whoText(app.social(), j.legs[0].with)}`) : null),
      j.legs.some(l => l.pending) ? el('span', { class: 'tag' }, 'Waiting to sync') : null,
      j.legs.length > 1 ? el('span', { class: 'tag' }, 'Connection') : null);
    });
    const toggle = el('button', { class: 'btn alt', onclick: () => { selecting = !selecting; picked.clear(); draw(); } },
      selecting ? 'Cancel' : 'Connect flights together');
    const scroll = sheet.body.scrollTop;
    sheet.show(app.flights().filter(isFlight).length > 1 ? toggle : null, selecting ? connect : null, error, ...rows,
      rows.length ? credit() : el('p', { class: 'note' }, 'No trips in this period yet.'));
    sheet.body.scrollTop = scroll;
  };
  draw();
}

function journeyDetail(app, journey) {
  const sheet = openSheet(title(journey));
  const error = el('p', { class: 'error' });
  const legs = journey.legs.map(leg => {
    const remove = el('button', { class: 'btn danger', onclick: () => {
      if (window.confirm(`Delete ${label(leg.from)} → ${label(leg.to)} on ${longDate(leg.date)}?`)) {
        busy(remove, error, async () => { await app.remove(leg.id); sheet.close(); });
      }
    } }, 'Delete this trip');
    return el('div', {}, boardingPass(leg, app.user().miles), remove);
  });
  const split = journey.legs.length > 1 ? el('button', { class: 'btn alt', onclick: () => busy(split, error, async () => {
    await app.disconnect(journey.id); sheet.close();
  }) }, 'Split into separate flights') : null;
  const layover = journey.layovers.length
    ? el('p', { class: 'note' }, `${plural(journey.legs.length, 'leg')}, connecting in ${journey.layovers.map(a => a.city).join(' and ')}.`) : null;
  // Changes are saved as they are made, to every leg of the trip.
  const who = whoPicker(app, journey.legs[0].with || [], ids => {
    error.textContent = '';
    app.tag(journey.legs.map(l => l.id), ids).catch(e => { error.textContent = `Not saved: ${e.message}`; });
  });
  sheet.show(layover, who, ...legs, split, error);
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
    el('button', { class: 'btn alt', onclick: () => peopleSheet(app) }, '👥 People and groups'),
    el('p', { class: 'note' }, app.api.demo ? 'Demo mode: nothing is saved.' : `Signed in as ${user.email}`),
    el('button', { class: 'btn alt', onclick: () => app.signOut() }, app.api.demo ? 'Leave the demo' : 'Sign out'),
    app.api.demo ? null : el('button', { class: 'btn danger', onclick: () => {
      if (window.confirm('Delete your account and every saved trip? This cannot be undone.')) app.deleteAccount().catch(e => { error.textContent = e.message; });
    } }, 'Delete my account and data'),
    credit());
}

// ---------------------------------------------------------------- people and groups

function peopleSheet(app) {
  const sheet = openSheet('People and groups');
  const members = new Set(); // ticked for the group being made
  let groupName = '';

  const draw = () => {
    const social = app.social();
    const save = change => { app.saveSocial({ ...social, ...change }); draw(); };
    const person = el('input', { type: 'text', placeholder: 'Name, e.g. Steve', autocapitalize: 'words', autocomplete: 'off', maxlength: '40' });
    const addPerson = e => {
      e.preventDefault();
      const name = person.value.trim();
      if (!name || social.people.some(p => p.name.toLowerCase() === name.toLowerCase())) return;
      save({ people: [...social.people, { id: newTag(), name }] });
    };
    const group = el('input', { type: 'text', placeholder: 'Group name, e.g. Fam', autocapitalize: 'words', autocomplete: 'off', maxlength: '40', value: groupName,
      oninput: () => { groupName = group.value; } });
    const error = el('p', { class: 'error' });
    const addGroup = () => {
      if (!groupName.trim() || !members.size) { error.textContent = 'Name the group and pick who is in it.'; return; }
      const next = { id: newTag(), name: groupName.trim(), members: [...members] };
      groupName = ''; members.clear();
      save({ groups: [...social.groups, next] });
    };
    const row = (title, detail, remove) => el('div', { class: 'row' }, el('div', { class: 'grow' }, el('b', {}, title), detail ? el('small', {}, detail) : null),
      el('button', { type: 'button', class: 'link-danger', onclick: remove }, 'Delete'));

    sheet.show(
      el('h3', {}, 'People'),
      ...social.people.map(p => row(p.name, null, () => {
        if (!window.confirm(`Delete ${p.name}? They come off every trip and country.`)) return;
        members.delete(p.id);
        const without = ids => ids.filter(id => id !== p.id);
        save({ people: social.people.filter(x => x.id !== p.id), groups: social.groups.map(g => ({ ...g, members: without(g.members) })),
          countries: Object.fromEntries(Object.entries(social.countries).map(([c, times]) =>
            [c, times.filter(t => !t.includes(p.id) || t.length > 1).map(without)])) });
      })),
      el('form', { class: 'add-name', onsubmit: addPerson }, person, el('button', { type: 'submit' }, 'Add')),
      el('h3', {}, 'Groups'),
      ...social.groups.map(g => row(g.name, social.people.filter(p => g.members.includes(p.id)).map(p => p.name).join(', '),
        () => save({ groups: social.groups.filter(x => x.id !== g.id) }))),
      ...(social.people.length ? [group, el('div', { class: 'who' }, social.people.map(p => el('button', { type: 'button',
        class: members.has(p.id) ? 'on' : '', onclick: () => { members.has(p.id) ? members.delete(p.id) : members.add(p.id); draw(); } }, p.name))),
      error, el('button', { class: 'btn alt', onclick: addGroup }, 'Create group')]
        : [el('p', { class: 'note' }, 'Add some people first, then group them.')]));
  };
  draw();
}

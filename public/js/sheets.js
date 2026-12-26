// The slide-up screens: add a flight, flight list, one journey, settings.
import { el, flag, countryName, distance, duration, longDate, localDay, plural } from './dom.js';
import { loadAirports, searchAirports } from './airports.js';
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

export function airportPicker(label, initial, onPick) {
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
  const flight = isFlight(f);
  const end = (a, time) => el('div', {}, el('b', { class: flight ? '' : 'town' }, label(a)),
    el('small', {}, flight ? a.city || a.name : a.detail || countryName(a.cc)), el('small', {}, time || ''));
  const fact = (name, value) => value ? el('div', {}, el('span', {}, name), value) : null;
  return el('div', { class: 'pass' },
    el('div', { class: 'route' }, end(f.from, f.depLocal), el('div', { class: 'mid', 'data-icon': MODES[modeOf(f)].icon }), end(f.to, f.arrLocal)),
    el('div', { class: 'facts' },
      fact('Date', longDate(f.date)), fact(flight ? 'Flight' : 'Service', f.number),
      fact(flight ? 'Airline' : 'Operator', f.airline), fact('Aircraft', f.aircraft),
      fact(flight ? 'Distance' : 'Distance (estimate)', distance(f.km, miles)), fact(f.measured ? 'Time on board (measured)' : f.minEstimated ? 'Time (estimate)' : 'Time', duration(f.min)),
      f.measured ? fact('Usual time', duration(f.scheduledMin)) : null,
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
        el('small', {}, `${longDate(j.date)} · ${j.legs.map(l => l.number).filter(Boolean).join(', ') || (j.legs[0].source === 'ticket' ? 'from a ticket' : 'entered by hand')} · ${distance(j.km, app.user().miles)}`)),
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
    app.api.demo ? null : el('button', { class: 'btn alt', onclick: () => timingSheet(app) }, '⏱ Measure my time on board'),
    el('p', { class: 'note' }, app.api.demo ? 'Demo mode: nothing is saved.' : `Signed in as ${user.email}`),
    el('button', { class: 'btn alt', onclick: () => app.signOut() }, app.api.demo ? 'Leave the demo' : 'Sign out'),
    app.api.demo ? null : el('button', { class: 'btn danger', onclick: () => {
      if (window.confirm('Delete your account and every saved trip? This cannot be undone.')) app.deleteAccount().catch(e => { error.textContent = e.message; });
    } }, 'Delete my account and data'),
    credit());
}

// ---------------------------------------------------------------- timing with an iPhone shortcut

const steps = (title, ...items) => [el('h3', {}, title), el('ol', { class: 'steps' }, items.map(i => el('li', {}, i)))];

async function timingSheet(app) {
  const sheet = openSheet('Time on board');
  const error = el('p', { class: 'error' });
  const link = el('div');
  const status = el('p', { class: 'note' }, 'Checking…');
  const make = el('button', { class: 'btn', onclick: () => busy(make, error, async () => {
    const { link: address } = await app.api.timingLink();
    const copy = el('button', { class: 'btn alt', onclick: () => navigator.clipboard.writeText(address)
      .then(() => { copy.textContent = 'Copied'; }, () => { error.textContent = 'Press and hold the link to copy it.'; }) }, 'Copy link');
    link.replaceChildren(el('p', { class: 'secret' }, address), copy,
      el('p', { class: 'note' }, 'This is shown once. Keep it private: anyone with it can add times to your log.'));
  }) }, 'Make my private link');

  const check = async () => {
    try {
      const { linked, last } = await app.api.timing();
      if (linked) make.textContent = 'Make a new link (turns off the old one)';
      status.textContent = last
        ? `Last received: ${Math.round((last.end - last.start) / 60000)} min, ending ${new Date(last.end).toLocaleString('en-IE')}.`
        : 'Nothing received yet.';
    } catch (e) { status.textContent = e.message; }
  };

  sheet.show(
    el('p', { class: 'note' }, 'Turn Airplane Mode on when you sit down and off when you land, as usual. Two iPhone automations note the times, and matching flights use them. Set them up once.'),
    make, link, error,
    ...steps('1. When Airplane Mode turns on',
      'Open Shortcuts, then Automation, then +. Choose Airplane Mode, "Is Turned On" and "Run Immediately".',
      'Choose "New Blank Automation" and add "Current Date".',
      'Add "Format Date": Date Format "ISO 8601", with time included.',
      'Add "Save File". Turn off "Ask Where To Save", set the path to flight-start.txt and turn on "Overwrite If File Exists".'),
    ...steps('2. When Airplane Mode turns off',
      'Make another automation: Airplane Mode, "Is Turned Off", "Run Immediately".',
      'Add "Get File" from the Shortcuts folder, path flight-start.txt, with the file picker off.',
      'Add "Current Date", then "Format Date" set to ISO 8601 with time.',
      'Add "Wait" for 30 seconds, so the phone can reconnect.',
      'Add "Get Contents of URL" and paste your link. Set Method to POST and Request Body to JSON.',
      'Add two Text fields: "start" set to the File, and "end" set to the Formatted Date.'),
    el('h3', {}, 'Test it'),
    el('p', { class: 'note' }, 'Turn Airplane Mode on, wait two minutes, turn it off, wait a minute, then tap Check.'),
    el('button', { class: 'btn alt', onclick: check }, 'Check'), status);
  check();
}

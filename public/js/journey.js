// One journey as a list of legs, and what to do when one goes wrong. The aim is few taps:
// say what happened, answer a question only if the times cannot, then say how you are getting there instead.
import { el, longDate, duration, localDay } from './dom.js';
import { openSheet, busy, boardingPass, placePicker } from './sheets.js';
import { whoPicker } from './people.js';
import { loadAirports } from './airports.js';
import { addFlight, findFlights } from './add.js';
import { toJourneys, timeline, onwardAfter, arrives, departs, label, isFlight, modeOf, MODES } from './logic.js';

const QUICK = [15, 30, 60, 120, 180];

// While part of the plan is uncovered, name the journey by where it is meant to end.
export const journeyTitle = j => (j.gap ? [j.from, j.legs.filter(l => !l.rebookedFor).at(-1).to] : [j.from, ...j.layovers, j.to]).map(label).join(' → ');

export function statusText(leg) {
  if (leg.status === 'cancelled') return '✕ Cancelled';
  if (leg.status === 'returned') return '↩ Turned back';
  if (leg.status === 'missed') return '✕ Missed';
  return leg.delay ? `⏱ ${duration(leg.delay)} late` : '';
}

const shortDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A leg on one line: the route, when, and anything that happened to it. */
export function legRow(leg, onclick) {
  const times = leg.depLocal ? `${leg.depLocal}${leg.arrLocal ? `–${leg.arrLocal}` : ''}` : null;
  const status = statusText(leg);
  return el('button', { type: 'button', class: `row legrow${leg.status ? ' off' : ''}`, onclick },
    el('span', {}, MODES[modeOf(leg)].icon),
    el('div', { class: 'grow' }, el('b', {}, `${label(leg.from)} → ${label(leg.to)}`),
      el('small', {}, [shortDate(leg.date), times, leg.number].filter(Boolean).join(' · '))),
    status ? el('span', { class: 'tag warn' }, status) : leg.rebookedFor ? el('span', { class: 'tag' }, 'New') : null);
}

const where = p => p.city || p.name;
const spareText = (next, spare) => (spare >= 0 ? `${duration(spare)} to change onto the ${next.depLocal} to ${where(next.to)}`
  : `That is after your ${next.depLocal} to ${where(next.to)} leaves`);

/** How it went against the plan. */
function summary(j) {
  const lines = [];
  if (!j.reached) lines.push(['You have not travelled.']);
  else if (j.legs.length > 1) lines.push([`${duration(j.min)} door to door.`]);
  if (j.late > 0) lines.push([`${duration(j.late)} later than first planned.`, 'late']);
  else if (j.disrupted && j.late === 0) lines.push(['Still arriving on time.']);
  else if (j.late < 0) lines.push([`${duration(-j.late)} earlier than first planned.`]);
  return lines.map(([text, cls]) => el('p', { class: cls ? `note ${cls}` : 'note' }, text));
}

/** `start` can open straight onto one leg, or onto the question of how you are getting there now. */
export function journeyDetail(app, journey, start = { name: 'list' }) {
  const sheet = openSheet(journeyTitle(journey));
  const anchors = journey.legs.map(l => l.id);
  let view = start;

  // Changes can reshape the journey, so find it again by any leg it has had.
  const current = () => {
    const j = toJourneys(app.flights()).find(x => x.legs.some(l => anchors.includes(l.id)));
    for (const l of j?.legs || []) if (!anchors.includes(l.id)) anchors.push(l.id);
    return j;
  };
  const show = next => { view = next; draw(); };
  const btn = (text, onclick, cls = 'btn alt') => el('button', { type: 'button', class: cls, onclick }, text);

  /** Save a change, then go wherever it leaves you: to the way onwards if there is now a hole in the plan. */
  const save = (button, error, change, message) => busy(button, error, async () => {
    await app.change(change);
    const j = current();
    if (j?.gap && change.action !== 'reset') show({ name: 'onward' });
    else show({ name: 'list', message });
  });

  /** Something is `minutes` late. Only ask about the next leg if the times cannot settle it. */
  const delay = (button, error, j, leg, minutes) => {
    const onward = onwardAfter(j.legs, leg.id, minutes);
    const change = { action: 'delay', id: leg.id, minutes, missed: false };
    if (!onward || !minutes) return save(button, error, change, 'Saved.');
    if (onward.safe) return save(button, error, change, `Saved. You still have ${spareText(onward.next, onward.spare)}.`);
    show({ name: 'ask', change, next: onward.next, spare: onward.spare, back: { name: 'leg', id: leg.id } });
  };
  const cancel = (button, error, j, leg, how) => {
    const onward = onwardAfter(j.legs, leg.id, 0);
    const change = { action: 'cancel', id: leg.id, how, missed: false };
    if (!onward) return save(button, error, change, 'Saved.');
    show({ name: 'ask', change, next: onward.next, spare: null, back: { name: 'leg', id: leg.id } });
  };

  // ------------------------------------------------------------ the whole journey

  const list = j => {
    const error = el('p', { class: 'error' });
    const waits = new Map(timeline(j.legs).map(x => [x.leg.id, x.gap]));
    const rows = j.legs.flatMap(leg => [
      !leg.status && waits.get(leg.id) ? el('p', { class: 'wait' }, `⏳ ${duration(waits.get(leg.id))} in ${where(leg.from)}`) : null,
      legRow(leg, () => show({ name: 'leg', id: leg.id })),
    ]);
    const hop = el('div', {});
    if (j.hop) {
      const drop = btn('Remove', () => save(drop, error, { action: 'hop', id: j.done.at(-1).id, place: null }), 'link-danger');
      hop.append(el('div', { class: 'hop-set' }, el('span', {}, `🚕 Then on to ${where(j.hop)}`), drop));
    } else if (j.reached && !j.gap && !j.done.at(-1).pending) {
      hop.append(btn('🚕 Finished somewhere else?', () => show({ name: 'hop' }), 'link'));
    }
    // Changes are saved as they are made, to every leg of the trip.
    const who = whoPicker(app, j.legs[0].with || [], ids => {
      error.textContent = '';
      app.tag(j.legs.map(l => l.id), ids).catch(e => { error.textContent = `Not saved: ${e.message}`; });
    });
    const split = j.legs.length > 1 && !j.disrupted ? btn('Split into separate trips',
      () => busy(split, error, async () => { await app.disconnect(j.id); sheet.close(); }), 'link') : null;
    return [view.message ? el('p', { class: 'note good' }, view.message) : null, ...summary(j),
      j.gap ? btn(`＋ How did you get to ${where(j.gap.to)}?`, () => show({ name: 'onward' }), 'btn') : null,
      el('p', { class: 'note' }, 'Tap a leg if it is delayed or cancelled.'),
      ...rows, hop, error, who, split];
  };

  // ------------------------------------------------------------ one leg

  const legView = (j, leg) => {
    const error = el('p', { class: 'error' });
    const back = btn('‹ Whole journey', () => show({ name: 'list' }), 'link back');
    const remove = btn('Delete this leg', () => {
      if (window.confirm(`Delete ${label(leg.from)} → ${label(leg.to)} on ${longDate(leg.date)}?`)) {
        busy(remove, error, async () => { await app.remove(leg.id); show({ name: 'list' }); });
      }
    }, 'link-danger centre');
    const pass = boardingPass(leg, app.user().miles);
    if (leg.pending) return [back, el('p', { class: 'note' }, 'Waiting to sync. Delays can be added once it has.'), pass, remove, error];

    const undo = text => {
      const button = btn(text, () => {
        const added = j.legs.some(l => l.rebookedFor === leg.id);
        if (!added || window.confirm('This also deletes the new legs you added because of it. Carry on?')) {
          save(button, error, { action: 'reset', id: leg.id }, 'Back to how it was.');
        }
      });
      return button;
    };
    if (leg.status) return [back, pass, undo('Undo, this did not happen'), error, remove];

    const chips = QUICK.map(minutes => {
      const chip = btn(duration(minutes).replace(' 00m', ''), () => delay(chip, error, j, leg, minutes), leg.delay === minutes ? 'on' : '');
      return chip;
    });
    const other = el('div', {});
    chips.push(btn('Other', () => {
      const field = (value, name) => el('input', { type: 'number', inputmode: 'numeric', min: '0', value: value || '', placeholder: '0', 'aria-label': name });
      const hours = field(Math.floor((leg.delay || 0) / 60), 'Hours'), minutes = field((leg.delay || 0) % 60, 'Minutes');
      const time = leg.depLocal ? el('input', { type: 'time', 'aria-label': 'Now leaves at' }) : null;
      const ok = btn('Save delay', () => {
        let total = (Number(hours.value) || 0) * 60 + (Number(minutes.value) || 0);
        // A new departure time, as shown on the board, is turned into a length. Earlier in the day means tomorrow.
        if (time?.value) total = (departs({ ...leg, depLocal: time.value }) - departs(leg) + 1440) % 1440;
        if (!total) { error.textContent = 'Enter how late it is.'; return; }
        delay(ok, error, j, leg, total);
      }, 'btn');
      other.replaceChildren(el('div', { class: 'pair' }, el('div', {}, el('label', {}, 'Hours'), hours), el('div', {}, el('label', {}, 'Minutes'), minutes)),
        time ? el('div', {}, el('label', {}, 'Or it now leaves at'), time) : '', ok);
    }, ''));
    const gone = btn('✕ Cancelled', () => cancel(gone, error, j, leg, 'before'));
    const returned = btn(isFlight(leg) ? '↩ Turned back mid-air' : '↩ Turned back', () => cancel(returned, error, j, leg, 'returned'));
    return [back, el('h3', {}, 'Running late?'), el('div', { class: 'chips' }, chips), other,
      el('div', { class: 'leg-actions' }, gone, returned), leg.delay ? undo('It is on time after all') : null, error, pass, remove];
  };

  // ------------------------------------------------------------ the one question

  const ask = () => {
    const { change, next, spare, back } = view;
    const error = el('p', { class: 'error' });
    const route = `${next.depLocal ? `${next.depLocal} ` : ''}${label(next.from)} → ${label(next.to)}`;
    const yes = btn('Yes, I will make it', () => save(yes, error, { ...change, missed: false }, 'Saved.'));
    const no = btn('No, I will miss it', () => save(no, error, { ...change, missed: true }), 'btn');
    return [el('h3', {}, `Can you still get the ${route}?`),
      spare === null ? null : el('p', { class: 'note' }, spare < 0 ? 'On these times it leaves before you get there.' : `You would have ${duration(spare)} to change.`),
      no, yes, error, btn('Never mind', () => show(back), 'link')];
  };

  // ------------------------------------------------------------ how are you getting there now?

  const onward = j => {
    const gap = j.gap;
    const error = el('p', { class: 'error' });
    const cause = j.legs.find(l => l.id === gap.cause);
    const other = btn('A different way', () => addFlight(app, {
      replace: { id: gap.cause, from: gap.from, date: gap.like?.date || cause.date, with: j.legs[0].with },
      done: () => journeyDetail(app, current() || j),
    }), gap.like ? 'btn alt' : 'btn');
    const later = btn('I will add it later', () => show({ name: 'list' }), 'link');
    const head = el('h3', {}, `How are you getting from ${where(gap.from)} to ${where(gap.to)}?`);
    if (!gap.like) return [head, other, later];

    // The usual case: the same trip, only later. A time, or a flight number, is all it needs.
    const like = gap.like;
    const date = el('input', { type: 'date', value: like.date > localDay() ? like.date : cause.date });
    const time = el('input', { type: 'time' });
    const number = isFlight(like) ? el('input', { type: 'text', placeholder: 'e.g. EI154', autocapitalize: 'characters', autocomplete: 'off' }) : null;
    const go = btn('Save', () => busy(go, error, async () => {
      const typed = number?.value.toUpperCase().replace(/\s+/g, '');
      let leg;
      if (typed) {
        const matches = await findFlights(app, await loadAirports(), typed, date.value);
        leg = matches.find(m => m.from.iata === like.from.iata && m.to.iata === like.to.iata);
        if (!leg) throw new Error(`No ${typed} from ${like.from.iata} to ${like.to.iata} that day. Enter the time it leaves instead.`);
      } else {
        if (!time.value) throw new Error(number ? 'Enter the new time, or the new flight number.' : 'Enter when it leaves.');
        // Assume it takes as long as the one first booked.
        const length = like.depLocal && like.arrLocal ? arrives(like) - departs(like) : null;
        const lands = length === null ? null : new Date((departs({ ...like, date: date.value, depLocal: time.value }) + length) * 6e4).toISOString().slice(11, 16);
        const { id, journeyId, seq, status, delay, hop, missedBy, rebookedFor, ...same } = like;
        leg = { ...same, date: date.value, depLocal: time.value, arrLocal: lands, depUtc: null, arrUtc: null, number: '', reg: '', source: 'manual' };
        // A time before you could possibly leave, with the date untouched, means the next day.
        const before = j.legs.find(l => l.id === gap.after);
        const ready = cause.status === 'returned' ? departs(cause)
          : before ? arrives(before) && arrives(before) + (before.delay || 0) : departs(cause) && departs(cause) - 180;
        if (date.value === date.defaultValue && ready && departs(leg) < ready) {
          leg.date = new Date((departs(leg) + 1440) * 6e4).toISOString().slice(0, 10);
        }
      }
      const change = { action: 'replace', id: gap.cause, legs: [{ ...leg, with: j.legs[0].with || [] }] };
      // Is that too late for something still booked further on?
      const next = j.legs.slice(j.legs.findIndex(l => l.id === gap.after) + 1).find(l => !l.status);
      const spare = next && arrives(leg) !== null && departs(next) !== null ? departs(next) - arrives(leg) : null;
      if (next && spare !== null && spare < 0) return show({ name: 'ask', change, next, spare, back: { name: 'onward' } });
      await app.change(change);
      show(current()?.gap ? { name: 'onward' } : { name: 'list', message: 'New route saved.' });
    }), 'btn');
    return [head, el('div', { class: 'question' }, el('b', {}, `Same ${MODES[modeOf(like)].one}, later`),
      el('div', { class: 'pair' }, el('div', {}, el('label', {}, 'Date'), date), el('div', {}, el('label', {}, 'Leaves at'), time)),
      number ? el('div', {}, el('label', {}, 'Or the new flight number'), number) : null, go), error, other, later];
  };

  const hopView = j => {
    const error = el('p', { class: 'error' });
    let place = null;
    const ok = btn('Save', () => {
      if (!place) { error.textContent = 'Pick the place from the list.'; return; }
      save(ok, error, { action: 'hop', id: j.done.at(-1).id, place }, 'Destination changed.');
    }, 'btn');
    return [placePicker('Where did you end up?', null, 'car', p => { place = p; }),
      el('p', { class: 'note' }, 'For a taxi or short drive at the end. It counts as your destination, with no extra drive added.'),
      error, ok, btn('Never mind', () => show({ name: 'list' }), 'link')];
  };

  const draw = () => {
    const j = current();
    if (!j) return sheet.close();
    sheet.title(journeyTitle(j));
    const leg = view.name === 'leg' && j.legs.find(l => l.id === view.id);
    sheet.show(...(leg ? legView(j, leg) : view.name === 'ask' ? ask() : view.name === 'onward' && j.gap ? onward(j)
      : view.name === 'hop' && j.reached ? hopView(j) : list(j)));
  };
  draw();
}

/** What to offer on the day: the next thing to happen on a journey, or the hole left in it. */
export function upNext(flights, now = new Date()) {
  const today = localDay(now);
  const near = offset => localDay(new Date(now.getTime() + offset * 864e5));
  const minute = Date.parse(`${today}T${now.toTimeString().slice(0, 5)}:00Z`) / 60000;
  for (const j of toJourneys(flights)) {
    if (!j.legs.some(l => l.date >= near(-1) && l.date <= near(1)) || j.legs.some(l => l.pending)) continue;
    if (j.gap) return { journey: j, view: { name: 'onward' }, text: `How are you getting to ${where(j.gap.to)}?` };
    const leg = j.done.find(l => {
      const lands = arrives(l);
      return lands === null ? l.date >= today : lands + (l.delay || 0) >= minute;
    });
    if (leg) {
      return { journey: j, view: { name: 'leg', id: leg.id },
        text: `${label(leg.from)} → ${label(leg.to)}${leg.depLocal ? ` at ${leg.depLocal}` : ''} · late or cancelled?` };
    }
  }
  return null;
}

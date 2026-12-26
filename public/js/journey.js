// One journey: its legs, the waits between them, and what to do when something goes wrong.
import { el, longDate, duration, plural } from './dom.js';
import { openSheet, busy, boardingPass, placePicker } from './sheets.js';
import { whoPicker } from './people.js';
import { addFlight } from './add.js';
import { toJourneys, timeline, label, isFlight } from './logic.js';

const SHORT_DELAY = 30;

export const journeyTitle = j => [j.from, ...j.layovers, j.to].map(label).join(' → ');

export function statusText(leg) {
  if (leg.status === 'cancelled') return '✕ Cancelled';
  if (leg.status === 'returned') return isFlight(leg) ? '↩ Turned back in the air' : '↩ Turned back';
  if (leg.status === 'missed') return '✕ Missed';
  return leg.delay ? `⏱ Delayed ${duration(leg.delay)}` : '';
}

/** A line or two on how it went against the plan. */
function summary(j) {
  const lines = [];
  if (!j.reached) lines.push('You did not travel.');
  else if (j.legs.length > 1) lines.push(`${duration(j.min)} from start to finish, counting waits.`);
  if (j.disrupted && j.reached) {
    if (j.late > 0) lines.push(`You got there ${duration(j.late)} later than first planned.`);
    else if (j.late === 0) lines.push('You got there on time.');
    else if (j.late < 0) lines.push(`You got there ${duration(-j.late)} earlier than first planned.`);
    else if (j.legs.some(l => l.rebookedFor)) lines.push('Give the old and new legs arrival times to see how much later you got there.');
  }
  return lines.map((text, i) => el('p', { class: i && j.late > 0 ? 'note late' : 'note' }, text));
}

export function journeyDetail(app, journey) {
  const sheet = openSheet(journeyTitle(journey));
  const anchors = journey.legs.map(l => l.id);
  let asking = null; // { id, step, ... } while a question about one leg is on screen

  const draw = () => {
    // Changes can reshape the journey, so find it again by any leg it started with.
    const j = toJourneys(app.flights()).find(x => x.legs.some(l => anchors.includes(l.id)));
    if (!j) return sheet.close();
    for (const l of j.legs) if (!anchors.includes(l.id)) anchors.push(l.id);
    sheet.title(journeyTitle(j));
    const error = el('p', { class: 'error' });
    const run = (button, change) => busy(button, error, async () => {
      await app.change(change);
      asking = null;
      draw();
    });
    const btn = (text, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick }, text);
    const ask = next => { asking = next; const at = sheet.body.scrollTop; draw(); sheet.body.scrollTop = at; };
    const newRoute = leg => addFlight(app, { replace: leg, done: () => journeyDetail(app, j) });

    // Trouble that has no new way onwards yet.
    const troubled = new Set(j.legs.flatMap(l => (l.status === 'missed' ? [l.missedBy] : l.status ? [l.id] : [])));
    const stranded = j.legs.filter(l => troubled.has(l.id) && !j.legs.some(x => x.rebookedFor === l.id));
    // One button is enough: for the latest thing that went wrong.
    const stuck = stranded.at(-1);

    /** The buttons or the question under one leg. */
    const controls = leg => {
      if (leg.pending) return el('p', { class: 'note' }, 'Waiting to sync.');
      const later = j.legs.slice(j.legs.indexOf(leg) + 1).filter(l => !l.status);
      const mine = asking?.id === leg.id ? asking : null;
      const apply = (button, change) => {
        if (later.length) return ask({ id: leg.id, step: 'missed', change });
        run(button, change);
      };

      if (mine?.step === 'missed') {
        const cancelling = mine.change.action === 'cancel';
        const yes = btn(cancelling ? 'No, I lose those too' : 'Yes, I miss it', () => run(yes, { ...mine.change, missed: true }), 'btn danger');
        const no = btn(cancelling ? 'Yes, still on' : 'No, I still make it', () => run(no, { ...mine.change, missed: false }), 'btn alt');
        return el('div', { class: 'question' },
          el('b', {}, cancelling ? `Are the ${plural(later.length, 'leg')} after this still on?` : 'Does this make you miss what comes after?'),
          no, yes, btn('Never mind', () => ask(null), 'link'));
      }
      if (mine?.step === 'cancel') {
        const before = btn('Cancelled before it left', () => apply(before, { action: 'cancel', id: leg.id, how: 'before' }), 'btn alt');
        const back = btn(isFlight(leg) ? 'Turned back in the air' : 'Turned back on the way',
          () => apply(back, { action: 'cancel', id: leg.id, how: 'returned' }), 'btn alt');
        return el('div', { class: 'question' }, el('b', {}, 'What happened?'), before, back, btn('Never mind', () => ask(null), 'link'));
      }
      if (mine?.step === 'custom') {
        const field = (value, name, max) => el('input', { type: 'number', inputmode: 'numeric', min: '0', max, value: value || '', placeholder: '0', 'aria-label': name });
        const hours = field(Math.floor((leg.delay || 0) / 60), 'Hours', '240'), minutes = field((leg.delay || 0) % 60, 'Minutes', '59');
        const save = btn('Save delay', () => {
          const total = (Number(hours.value) || 0) * 60 + (Number(minutes.value) || 0);
          if (!total) { error.textContent = 'Enter how long the delay was.'; return; }
          apply(save, { action: 'delay', id: leg.id, minutes: total });
        }, 'btn');
        return el('div', { class: 'question' },
          el('div', { class: 'pair' }, el('div', {}, el('label', {}, 'Hours'), hours), el('div', {}, el('label', {}, 'Minutes'), minutes)),
          save, btn('Never mind', () => ask(null), 'link'));
      }

      const undo = btn(leg.status ? 'Undo' : 'Remove delay', () => {
        const added = j.legs.some(l => l.rebookedFor === leg.id);
        if (!added || window.confirm('This also deletes the new legs you added because of it. Carry on?')) run(undo, { action: 'reset', id: leg.id });
      });
      if (leg.status) return el('div', { class: 'leg-actions' }, undo);
      const short = btn(`Short delay (${SHORT_DELAY}m)`, () => apply(short, { action: 'delay', id: leg.id, minutes: SHORT_DELAY }));
      return el('div', { class: 'leg-actions' }, short,
        btn('Custom delay', () => ask({ id: leg.id, step: 'custom' })),
        btn('Cancelled', () => ask({ id: leg.id, step: 'cancel' })),
        leg.delay ? undo : null);
    };

    const waits = new Map(timeline(j.legs).map(x => [x.leg.id, x.gap]));
    const legs = j.legs.map(leg => {
      const remove = btn('Delete', () => {
        if (window.confirm(`Delete ${label(leg.from)} → ${label(leg.to)} on ${longDate(leg.date)}?`)) {
          busy(remove, error, async () => { await app.remove(leg.id); draw(); });
        }
      }, 'link-danger');
      const wait = leg.status !== 'cancelled' && waits.get(leg.id);
      return el('div', {},
        wait ? el('p', { class: 'wait' }, `⏳ ${duration(wait)} wait in ${leg.from.city || leg.from.name}`) : null,
        leg.rebookedFor ? el('p', { class: 'wait' }, 'New route') : null,
        boardingPass(leg, app.user().miles), controls(leg), el('div', { class: 'pass-actions' }, remove));
    });

    // A short hop on from the end, which only changes where you finished.
    const hopBox = el('div', {});
    if (j.hop) {
      const drop = btn('Remove', () => run(drop, { action: 'hop', id: j.done.at(-1).id, place: null }), 'link-danger');
      hopBox.append(el('div', { class: 'hop-set' }, el('span', {}, `🚕 Then a short hop to ${j.hop.city || j.hop.name}`), drop));
    } else if (j.reached && !j.done.at(-1).pending) {
      const open = btn('🚕 Finish somewhere else (short hop)', () => {
        let place = null;
        const save = btn('Save', () => {
          if (!place) { error.textContent = 'Pick the place from the list.'; return; }
          run(save, { action: 'hop', id: j.done.at(-1).id, place });
        }, 'btn');
        hopBox.replaceChildren(placePicker('Short hop to', null, 'car', p => { place = p; }), save);
      }, 'btn alt');
      hopBox.append(open);
    }

    // Changes are saved as they are made, to every leg of the trip.
    const who = whoPicker(app, j.legs[0].with || [], ids => {
      error.textContent = '';
      app.tag(j.legs.map(l => l.id), ids).catch(e => { error.textContent = `Not saved: ${e.message}`; });
    });
    const split = j.legs.length > 1 && !j.disrupted ? btn('Split into separate trips',
      () => busy(split, error, async () => { await app.disconnect(j.id); sheet.close(); }), 'btn alt') : null;
    sheet.show(...summary(j),
      stuck ? btn('＋ Add your new route', () => newRoute(stuck), 'btn') : null,
      ...legs, hopBox, error, who, split);
  };
  draw();
}


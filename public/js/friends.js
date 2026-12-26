// The Friends page: your code, requests and leaderboards.
import { el, number, distance, plural } from './dom.js';
import { openSheet, busy } from './sheets.js';
import { newTag } from './people.js';
import { toJourneys, countryCodes } from './logic.js';

const METRICS = [['countries', 'Countries'], ['flights', 'Flights'], ['km', 'Distance'], ['hours', 'Hours'], ['trips', 'All trips']];
let metric = 'countries', span = 'all';
let data = null; // the last answer, so the page shows at once when you come back to it

const amount = (app, value) => (metric === 'km' ? distance(value, app.user().miles) : number(value));
const tagFor = (app, code) => app.social().people.find(p => p.friend === code);

/** Trips and countries tagged with the person linked to this friend. */
function together(app, code) {
  const tag = tagFor(app, code);
  if (!tag) return null;
  const trips = toJourneys(app.flights()).filter(j => j.reached && j.legs[0].with?.includes(tag.id));
  const countries = new Set([...countryCodes(trips, app.user().countLayovers),
    ...Object.entries(app.social().countries).filter(([, times]) => times.some(t => t.includes(tag.id))).map(([c]) => c)].filter(Boolean));
  return { tag, trips: trips.length, countries: countries.size };
}

/** Points one of your tags at a friend, taking it off any tag it was on before. */
function link(app, code, id, name) {
  const social = app.social();
  const people = social.people.map(p => {
    if (p.id === id) return { ...p, friend: code };
    if (p.friend !== code) return p;
    const { friend, ...rest } = p;
    return rest;
  });
  if (id === 'new') people.push({ id: newTag(), name, friend: code });
  app.saveSocial({ ...social, people });
}

function friendSheet(app, friend, refresh) {
  const sheet = openSheet(friend.name);
  const error = el('p', { class: 'error' });
  const stat = (value, name) => el('div', { class: 'stat' }, el('b', {}, value), el('span', {}, name));
  const draw = () => {
    const shared = together(app, friend.code);
    const s = friend.stats.all;
    const choose = el('select', { 'aria-label': 'Tag for this friend', onchange: () => { link(app, friend.code, choose.value, friend.name); draw(); } },
      el('option', { value: '' }, 'Not linked'),
      app.social().people.map(p => el('option', { value: p.id }, p.name)),
      el('option', { value: 'new' }, `+ New tag called ${friend.name}`));
    choose.value = shared?.tag.id || '';
    const remove = el('button', { class: 'btn danger', onclick: () => {
      if (!window.confirm(`Remove ${friend.name} as a friend?`)) return;
      busy(remove, error, async () => { await app.api.removeFriend(friend.code); sheet.close(); refresh(true); });
    } }, 'Remove friend');
    sheet.show(el('p', { class: 'note' }, 'All time'),
      el('div', { class: 'stats three' }, stat(number(s.countries), 'countries'), stat(number(s.flights), 'flights'), stat(`${s.continents}/7`, 'continents')),
      shared ? el('p', { class: 'note good' }, `Tagged together on ${plural(shared.trips, 'trip')} and in ${plural(shared.countries, 'country', 'countries')}.`) : null,
      el('label', {}, 'Your tag for them'), choose,
      el('p', { class: 'note' }, 'Link a tag to count what you have done together.'), error, remove);
  };
  draw();
}

/** Fills `page`. `reload` asks the server again. */
export async function showFriends(app, page, reload = true) {
  const refresh = again => showFriends(app, page, again);
  const draw = () => {
    if (!data) return;
    const { me, friends, incoming, outgoing } = data;
    const error = el('p', { class: 'error' });
    const act = (button, action) => busy(button, error, async () => { await action(); await refresh(true); });

    const name = el('input', { type: 'text', value: me.name, placeholder: 'Your name', maxlength: '30', autocomplete: 'nickname',
      'aria-label': 'Name your friends see', onchange: () => app.api.setNickname(name.value).then(() => refresh(true), e => { error.textContent = e.message; }) });
    const share = el('button', { class: 'chip', onclick: async () => {
      const text = `Add me on Flightlog with this friend code: ${me.code}`;
      try {
        if (navigator.share) await navigator.share({ text, url: location.origin });
        else { await navigator.clipboard.writeText(me.code); share.textContent = 'Copied'; }
      } catch { /* closed the share sheet */ }
    } }, 'Share');

    const theirs = el('input', { type: 'text', placeholder: 'Friend code', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', maxlength: '12' });
    const send = el('button', { type: 'submit' }, 'Add');

    const rank = [{ ...me, name: 'You', you: true }, ...friends]
      // Countries visited settles a tie on any other measure; flights settle a tie on countries.
      .sort((a, b) => [metric, 'countries', 'flights'].reduce((d, k) => d || b.stats[span][k] - a.stats[span][k], 0));
    const top = Math.max(1, rank[0].stats[span][metric]);
    const seg = (options, current, pick) => el('div', { class: 'seg' }, options.map(([key, text]) =>
      el('button', { class: key === current ? 'on' : '', onclick: () => { pick(key); draw(); } }, text)));

    page.replaceChildren(...[
      el('div', { class: 'card' }, el('label', {}, 'Name your friends see'), name,
        el('div', { class: 'code' }, el('div', {}, el('small', {}, 'Your friend code'), el('b', {}, me.code)), share)),
      ...incoming.map(f => {
        const yes = el('button', { class: 'chip on', onclick: () => act(yes, () => app.api.acceptFriend(f.code)) }, 'Accept');
        const no = el('button', { class: 'chip', onclick: () => act(no, () => app.api.removeFriend(f.code)) }, 'Decline');
        return el('div', { class: 'row' }, el('div', { class: 'grow' }, el('b', {}, f.name), el('small', {}, 'wants to be friends')), yes, no);
      }),
      el('h3', {}, 'Leaderboard'),
      seg([['all', 'All time'], ['year', 'This year']], span, key => { span = key; }),
      el('div', { class: 'chips' }, METRICS.map(([key, text]) => el('button', { class: key === metric ? 'on' : '', onclick: () => { metric = key; draw(); } }, text))),
      ...rank.map((r, i) => el('button', { class: `row rank${r.you ? ' picked' : ''}`, onclick: () => { if (!r.you) friendSheet(app, r, refresh); } },
        el('span', { class: 'place' }, ['🥇', '🥈', '🥉'][i] || String(i + 1)),
        el('div', { class: 'grow' }, el('b', {}, `${r.name}${!r.you && tagFor(app, r.code) ? ' 🔗' : ''}`),
          el('i', {}, el('u', { style: `width:${r.stats[span][metric] / top * 100}%` }))),
        el('b', {}, amount(app, r.stats[span][metric])))),
      friends.length ? el('p', { class: 'note' }, 'Tap a friend to link a tag to them. Friends see totals only, never your trips.')
        : el('p', { class: 'note' }, 'Swap friend codes to compare. Friends see totals only, never your trips.'),
      el('h3', {}, 'Add a friend'),
      el('form', { class: 'add-name', onsubmit: e => {
        e.preventDefault();
        if (theirs.value.trim()) act(send, () => app.api.addFriend(theirs.value.trim()));
      } }, theirs, send),
      error,
      ...outgoing.map(f => {
        const cancel = el('button', { class: 'link-danger', onclick: () => act(cancel, () => app.api.removeFriend(f.code)) }, 'Cancel');
        return el('div', { class: 'row' }, el('div', { class: 'grow' }, el('b', {}, f.name), el('small', {}, 'Waiting for them to accept')), cancel);
      }),
    ]);
  };

  if (data) draw(); else page.replaceChildren(el('p', { class: 'note' }, 'Loading…'));
  if (!reload) return;
  try {
    data = await app.api.friends();
    draw();
  } catch (e) {
    if (!data) page.replaceChildren(el('p', { class: 'note' }, e.status === 0 ? 'Friends needs a connection.' : e.message),
      el('button', { class: 'btn alt', onclick: () => refresh(true) }, 'Try again'));
  }
}

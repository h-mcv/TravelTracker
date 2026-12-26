// Who you travelled with: people, groups of them, and the chips for picking them.
import { el } from './dom.js';

export const emptySocial = () => ({ people: [], groups: [], countries: {} });
export const newTag = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

/*
 * A country keeps one set of people for each different time, e.g. [['steve'], ['fam-a', 'fam-b']]. An empty set
 * is a time alone. How often you went is not tracked, so the same set is only kept once.
 */
export function uniqueTimes(times) {
  const seen = new Set();
  return times.filter(t => { const key = [...t].sort().join(); return !seen.has(key) && seen.add(key); });
}
/** Also reads the older shape, which was a single list of ids. */
export const toTimes = value => (!value?.length ? [] : typeof value[0] === 'string' ? [value] : value);
export const hasTime = (times, ids) => times.some(t => sameSet(t, ids));
export const withTime = (times, ids) => uniqueTimes([...times, ids]);
export const withoutTime = (times, ids) => times.filter(t => !sameSet(t, ids));

/** "Solo", a group's name when it is exactly that group, or the people's names. */
export function whoText(social, ids = []) {
  const people = social.people.filter(p => ids.includes(p.id));
  if (!people.length) return 'Solo';
  const group = social.groups.find(g => sameSet(g.members, people.map(p => p.id)));
  return group ? group.name : people.map(p => p.name).join(', ');
}

/** Selecting a group selects everyone in it, and selecting it again takes them off. */
export function toggleGroup(picked, group) {
  const all = group.members.every(id => picked.has(id));
  for (const id of group.members) all ? picked.delete(id) : picked.add(id);
}

/** The chips themselves. `picked` is a Set of person ids that they change. */
export function whoChips(social, picked, changed) {
  const chip = (name, on, onclick) => el('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick }, name);
  return [
    chip('Solo', !picked.size, () => { picked.clear(); changed(); }),
    ...social.groups.filter(g => g.members.length).map(g => chip(`👥 ${g.name}`, g.members.every(id => picked.has(id)),
      () => { toggleGroup(picked, g); changed(); })),
    ...social.people.map(p => chip(p.name, picked.has(p.id), () => {
      picked.has(p.id) ? picked.delete(p.id) : picked.add(p.id);
      changed();
    })),
  ];
}

/** "Who with?" with a box for adding someone new on the spot. */
export function whoPicker(app, initial, onChange) {
  const picked = new Set(initial);
  const chips = el('div', { class: 'who' });
  const name = el('input', { type: 'text', placeholder: 'Add someone new', autocapitalize: 'words', autocomplete: 'off', maxlength: '40' });
  const draw = () => chips.replaceChildren(...whoChips(app.social(), picked, () => { draw(); onChange([...picked]); }));
  const add = () => {
    const text = name.value.trim();
    if (!text) return;
    const social = app.social();
    const known = social.people.find(p => p.name.toLowerCase() === text.toLowerCase());
    const id = known?.id || newTag();
    if (!known) app.saveSocial({ ...social, people: [...social.people, { id, name: text }] });
    picked.add(id); name.value = '';
    draw(); onChange([...picked]);
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  draw();
  return el('div', {}, el('label', {}, 'Who with?'), chips,
    el('div', { class: 'add-name' }, name, el('button', { type: 'button', onclick: add }, 'Add')));
}

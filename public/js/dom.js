// Tiny element builder. Text is always set as text, never parsed as HTML.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

export const flag = cc => (cc ? String.fromCodePoint(...[...cc].map(c => 127397 + c.charCodeAt(0))) : '');
const regions = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = cc => (cc ? regions.of(cc) : '');
export const number = n => Math.round(n).toLocaleString('en-IE');
export const distance = (km, miles) => `${number(miles ? km * 0.621371 : km)} ${miles ? 'mi' : 'km'}`;
export const duration = min => (min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`);
export const longDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IE',
  { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const localDay = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
export const plural = (n, one, many = one + 's') => `${number(n)} ${n === 1 ? one : many}`;

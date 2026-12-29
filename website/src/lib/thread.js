import { figure } from './poses.js';
import { esc } from './format.js';
export { byline } from './publicNames.js';

// Abstract tiles use only the filing ID for their palette and geometry.
const palettes = [
  ['#e1edf2', '#36576d', '#80abba'],
  ['#dff1ec', '#216964', '#79b7a6'],
  ['#ebe7f6', '#564f83', '#a69bc9'],
  ['#f5eddb', '#84652b', '#d6b572'],
  ['#e5eddd', '#486749', '#95b68a'],
];
const tiles = [
  'M0 0H16A16 16 0 0 1 0 16Z',
  'M0 0H16L0 16Z',
  'M0 0H16A16 16 0 0 1 0 16V9A9 9 0 0 0 9 0Z',
  'M0 16A16 16 0 0 1 16 0A16 16 0 0 1 0 16Z',
];

export function avatar(name, id, organization) {
  const author = name.replace(/\s*\(part \d+ of \d+\)$/i, '').trim().toLowerCase();
  const wrap = (body) => `<div aria-hidden="true" class="avatar">${body}</div>`;
  if (!author || /^(?:anonymous(?: (?:public )?comment(?:er)?)?|public comment)$/.test(author)) {
    return wrap(`<svg viewBox="0 0 40 40" focusable="false">
      <rect width="40" height="40" fill="#e2e9f1"/>
      <path fill="#526882" d="M6 15a7 7 0 0 1 7-7h14a7 7 0 0 1 7 7v7a7 7 0 0 1-7 7h-8l-7 5v-5a7 7 0 0 1-6-7Z"/>
      <g fill="white"><circle cx="14" cy="18.5" r="1.8"/><circle cx="20" cy="18.5" r="1.8"/><circle cx="26" cy="18.5" r="1.8"/></g>
    </svg>`);
  }
  if (!id || organization || /\b(council|department|association|tribe|coalition|foundation|inc|llc|agency|society|alliance|band|university|commission|institute)\b/.test(author)) {
    const words = author.match(/[\p{L}\p{N}]+/gu) || [];
    return wrap(esc(words.slice(0, 2).map((word) => [...word][0]).join('').toUpperCase() || '•'));
  }
  let seed = 2166136261;
  for (const char of id) seed = Math.imul(seed ^ char.codePointAt(0), 16777619);
  function pick(options) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return options[(seed >>> 0) % options.length];
  }
  const [base, dark, light] = pick(palettes);
  const paths = [0, 1, 2, 3].map((i) => {
    const rotation = pick([0, 90, 180, 270]);
    const x = (i % 2) * 16;
    const y = Math.floor(i / 2) * 16;
    return `<path transform="translate(${x} ${y}) rotate(${rotation} 8 8)" fill="${i === 0 || i === 3 ? dark : light}" d="${pick(tiles)}"/>`;
  });
  return wrap(`<svg viewBox="0 0 40 40" focusable="false">
    <rect width="40" height="40" fill="${base}"/>
    <g transform="scale(1.25)" opacity=".27">${paths.join('')}</g>
    ${figure(pick)}
  </svg>`);
}

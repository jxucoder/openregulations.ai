import { esc } from './format.js';
import { readable } from './reading.js';

export function byline(record) {
  const title = readable(record.title || '').trim();
  return (
    title.replace(/^comment (?:submitted by|from)\s+/i, '') ||
    record.organization ||
    'Public comment'
  );
}

export function avatar(name) {
  const words = name.match(/[\p{L}\p{N}]+/gu) || [];
  const initials = words
    .slice(0, 2)
    .map((word) => [...word][0])
    .join('')
    .toUpperCase();
  const tint = Array.from(name).reduce((value, c) => (value * 31 + c.codePointAt(0)) % 6, 0);
  return `<div aria-hidden="true" class="monogram tint-${tint}">${esc(initials || '•')}</div>`;
}

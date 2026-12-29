import { readable } from './reading.js';

const institution = /\b(?:association|tribes?|tribal|council|department|office|coalition|foundation|inc|llc|ltd|agency|society|alliance|band|university|commission|institute|community|nation|district|authority|government|committee|federation|bureau|corporation|company|manufacturers|lobby|center|network|fund|state of|city of|town of|friends of|citizens for|public comment|withdrawn record)\b/i;
const initial = (surname) => {
  const first = Array.from(surname.trim())[0] || '';
  return first && (/\p{Script=Han}/u.test(first) ? first : first.toUpperCase() + '.');
};

function identity(record) {
  const org = readable(record.organization).trim();
  const raw = readable(record.author || record.title).trim()
    .replace(/^comment (?:submitted by|from|by)\s+/i, '').replace(/\s+/g, ' ');
  const first = String(record.firstName || record.first_name || '').trim();
  const last = String(record.lastName || record.last_name || '').trim();
  if (last) return person(first, last, '');
  if (!raw) return { label: first || org || 'Public comment' };
  if (org && raw.toLowerCase().endsWith(', ' + org.toLowerCase())) {
    const who = identity({ title: raw.slice(0, -org.length - 2) });
    return { ...who, label: who.label + ', ' + org };
  }
  const suffix = raw.match(/(?:\s+\(part \d+ of \d+\)|\s+et al\.?)$/i)?.[0] || '';
  const name = raw.slice(0, raw.length - suffix.length);
  if (name.toLowerCase() === org.toLowerCase() || /^anonymous\b/i.test(name) ||
      institution.test(name) || /[&<>]/.test(name)) return { label: raw };
  const base = name.replace(/^(?:Dr|Mr|Ms|Mrs|Prof)\.?\s+/i, '')
    .replace(/,?\s+(?:Jr|Sr|II|III|IV|PhD|MD|Esq)\.?$/i, '');
  const comma = base.match(/^([^,]+),\s*([^,]+)/);
  if (comma) return person(comma[2], comma[1], suffix);
  const space = base.match(/^(.+?)\s+((?:(?:de|del|la|van|von|der|da|dos)\s+)*\S+)$/i);
  if (space) return person(space[1], space[2], suffix);
  return { label: raw };
}

function person(given, family, suffix) {
  const short = [given, initial(family)].filter(Boolean).join(' ');
  return { label: short + suffix, short, given, family };
}

export const byline = (record) => identity(record).label;

// Apply to plain display text before HTML escaping. Leave the source record and index intact.
export function publicText(record, text) {
  const { given, family, short } = identity(record);
  if (!given || !family || family.length < 2 || !text) return text;
  const escape = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const g = escape(given), f = escape(family);
  const pattern = new RegExp('(?<![\\p{L}\\p{N}])(?:' + g + '\\s+' + f + '|' + f + ',\\s*' + g + ')(?![\\p{L}\\p{N}])', 'giu');
  return text.replace(pattern, (match, index) => short.endsWith('.') && text[index + match.length] === '.' ? short.slice(0, -1) : short);
}

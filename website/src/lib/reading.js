import { esc } from './format.js';

// Match the index's token boundaries. Never parse user text as HTML.
export function highlight(text, query = '') {
  const words = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  if (!text || !words.size) return esc(text);
  const parts = [];
  let start = 0;
  for (const token of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (!words.has(token[0].toLowerCase())) continue;
    parts.push(esc(text.slice(start, token.index)), '<mark>', esc(token[0]), '</mark>');
    start = token.index + token[0].length;
  }
  return parts.join('') + esc(text.slice(start));
}

export function readable(text) {
  const entities = {
    rsquo: '’',
    lsquo: '‘',
    rdquo: '”',
    ldquo: '“',
    amp: '&',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    '#39': "'",
  };
  return String(text || '').replace(/&([a-z]+|#39);/gi, (all, name) =>
    Object.hasOwn(entities, name) ? entities[name] : all,
  );
}

export function notesCSV(items) {
  const rows = [['Comment ID', 'Docket ID', 'Agency', 'Posted', 'Title', 'Note', 'Source']];
  for (const item of items) {
    if (!item.note) continue;
    rows.push([
      item.id,
      item.docketId,
      item.agencyId,
      item.postedDate,
      item.title,
      item.note,
      'https://www.regulations.gov/comment/' + encodeURIComponent(item.id),
    ]);
  }
  return rows
    .map((row) =>
      row
        .map((value) => {
          const s = String(value ?? '');
          const safe = /^\s*[=+@-]/.test(s) ? "'" + s : s;
          return '"' + safe.replaceAll('"', '""') + '"';
        })
        .join(','),
    )
    .join('\r\n');
}

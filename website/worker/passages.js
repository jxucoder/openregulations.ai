import { publicText } from '../src/lib/publicNames.js';
// Short, on-demand context for an existing result. Search itself stays on
// our index. Only record identifiers are sent to the public file mirror.
const mirror = 'https://mirrulations.s3.amazonaws.com/';
const safeId = /^[\w][\w.-]{1,99}$/;
const limit = 768 * 1024;

export function excerpts(text, words, paginated = false) {
  if (!text || !words.length) return [];
  const tokens = words.filter((w) => /^[\p{L}\p{N}]+$/u.test(w));
  if (!tokens.length) return [];
  const pattern = new RegExp(
    '(?<![\\p{L}\\p{N}])(?:' + tokens.join('|') + ')(?![\\p{L}\\p{N}])',
    'iu',
  );
  const results = [];
  const pages = paginated && text.includes('\f') ? text.split('\f') : [text];
  for (let i = 0; i < pages.length && results.length < 3; i++) {
    const line = pages[i].replace(/\s+/g, ' ').trim();
    const hit = pattern.exec(line);
    if (!hit) continue;
    const left = Math.max(0, hit.index - 85);
    const right = Math.min(line.length, hit.index + hit[0].length + 105);
    const start = left ? Math.min(hit.index, line.indexOf(' ', left) + 1 || hit.index) : 0;
    const end =
      right === line.length
        ? right
        : Math.max(hit.index + hit[0].length, line.lastIndexOf(' ', right));
    results.push({
      text: (start ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : ''),
      page: pages.length > 1 ? i + 1 : null,
    });
  }
  return results;
}

async function previewFile(record, file, words) {
  const number = /^Attachment (\d+)$/.exec(file.title)?.[1];
  const { agencyId, docketId, id } = record;
  if (!number || ![agencyId, docketId, id].every((v) => typeof v === 'string' && safeId.test(v)))
    return [];
  const root =
    mirror +
    'derived-data/' +
    agencyId +
    '/' +
    docketId +
    '/mirrulations/extracted_txt/comments_extracted_text/';
  for (const tool of ['pdfminer', 'pypdf']) {
    const url = root + tool + '/' + id + '_attachment_' + number + '_extracted.txt';
    const r = await fetch(url, {
      headers: { Range: 'bytes=0-' + (limit - 1) },
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    if (
      !r.ok ||
      (r.status !== 206 &&
        (!r.headers.has('content-length') || Number(r.headers.get('content-length')) > limit))
    ) {
      await r.body?.cancel();
      continue;
    }
    const sections = excerpts(await r.text(), words, tool === 'pdfminer');
    if (sections.length) return sections.map((s) => ({ ...s, file: file.title, url: file.url }));
  }
  return [];
}

export async function preview(record, query) {
  if (record.withdrawn) return { passages: [] };
  const passages = query.scope === 'attachments' ? [] : excerpts(record.comment, query.words);
  const files =
    query.scope === 'comments'
      ? []
      : (record.files || []).filter((f) => f.format.toLowerCase() === 'pdf');
  // Bound response size and subrequests even for submissions with hundreds of exhibits.
  const results = await Promise.allSettled(
    files.slice(0, 10).map((file) => previewFile(record, file, query.words)),
  );
  const groups = results
    .filter((r) => r.status === 'fulfilled' && r.value.length)
    .map((r) => r.value);
  for (let i = 0; i < 3; i++)
    for (const group of groups) {
      if (group[i] && passages.length < 3) passages.push(group[i]);
    }
  for (const passage of passages) passage.text = publicText(record, passage.text);
  return { passages };
}

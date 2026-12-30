import { byline, publicText } from '../src/lib/publicNames.js';
import { enableGroups, groupHits } from './groups.js';
import { preview } from './passages.js';
import { textFilters } from './fulltext.js';
const idPattern = /^[\w][\w.-]{1,99}$/;
const response = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': status === 200 ? 'public, max-age=300, s-maxage=900' : 'no-store',
    },
  });

export function buildQuery(params) {
  const q = Object.fromEntries(params);
  q.type ||= 'documents';
  q.page = Number(q.page || 1);
  if (
    !['documents', 'comments', 'dockets'].includes(q.type) ||
    !Number.isInteger(q.page) ||
    q.page < 1 ||
    q.page > 20
  )
    return;
  if (
    q.cursor &&
    (q.type !== 'comments' ||
      q.feed !== '2' ||
      !q.docket ||
      q.page !== 1 ||
      !/^(?:g\d{1,5}|(?:-|\d{1,8}),(?:-|\d{1,8}))$/.test(q.cursor))
  )
    return;
  for (const k of ['id', 'agency', 'docket']) if (q[k] && !idPattern.test(q[k])) return;
  for (const k of ['after', 'before', 'dueFrom', 'dueTo'])
    if (q[k] && !/^\d{4}-\d{2}-\d{2}$/.test(q[k])) return;
  q.q = (q.q || '').trim().slice(0, 200);
  q.words = [...new Set(q.q.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])];
  if (
    q.copies &&
    (!idPattern.test(q.copies) || q.group !== '1' || !/^\d{1,5}$/.test(q.offset || '0'))
  )
    return;
  if (q.preview && (q.preview !== '1' || q.type !== 'comments' || !q.id || !q.words.length)) return;
  if (q.words.length > 12 || q.on) return;
  return q;
}

// Only trusted index metadata supplies storage paths. Never accept object names,
// credentials, byte ranges or destination hosts from the request.
export function storage(env) {
  const key = env.INDEX_STORAGE_KEY;
  const base =
    env.SUPABASE_URL.replace(/\/+$/, '') +
    '/storage/v1/object/authenticated/mirrulations-history/search/';
  const pending = new Map();
  return (path, ptr) => {
    const id = path + ':' + ptr;
    if (!pending.has(id))
      pending.set(
        id,
        (async () => {
          const headers = {
            apikey: key,
            'User-Agent': 'OpenRegulations/1.0',
            'Accept-Encoding': 'identity',
          };
          if (key.startsWith('ey')) headers.Authorization = 'Bearer ' + key;
          if (ptr) headers.Range = 'bytes=' + ptr[1] + '-' + (ptr[1] + ptr[2] - 1);
          const r = await fetch(base + path, {
            headers,
            redirect: 'manual',
            signal: AbortSignal.timeout(15000),
          });
          if (r.status !== (ptr ? 206 : 200))
            throw new Error((ptr ? 'range-' : 'manifest-') + r.status);
          const bytes = new Uint8Array(await r.arrayBuffer());
          if (bytes[0] !== 31 || bytes[1] !== 139) {
            if (!ptr && bytes[0] === 123) return JSON.parse(decode.decode(bytes));
            throw new Error(ptr ? 'range-format' : 'manifest-format');
          }
          const data = new Response(
            new Response(bytes).body.pipeThrough(new DecompressionStream('gzip')),
          );
          return ptr ? data.arrayBuffer() : data.json();
        })(),
      );
    return pending.get(id);
  };
}
const decode = new TextDecoder();

function collection(read, meta) {
  const raw = (ptr) => read(meta.prefix.slice('search/'.length) + '/' + ptr[0], ptr);
  const parsed = new Map();
  async function block(ptr) {
    const key = ptr.join();
    if (!parsed.has(key))
      parsed.set(
        key,
        raw(ptr).then((data) => JSON.parse(decode.decode(data))),
      );
    return parsed.get(key);
  }
  async function lookup(dir, key) {
    const part = dir.find(([last]) => key <= last);
    if (!part) return;
    const page = await block(part[1]);
    if (Object.hasOwn(page, key)) return page[key];
  }
  async function row(n, detail = false) {
    const page = await block(await lookup(meta.rows, n >> 8));
    const values = page[n & 255];
    const r = Object.fromEntries(meta.fields.map((field, i) => [field, values[i]]));
    if (r.withdrawn === 'true')
      return { id: r.id, docketId: r.docketId, title: 'Withdrawn record', withdrawn: true };
    delete r.withdrawn;
    r.openForComment =
      Date.parse(r.commentEndDate) >= Date.now() &&
      (!r.commentStartDate || Date.parse(r.commentStartDate) <= Date.now());
    if (detail && meta.texts) {
      const src = values[meta.fields.length];
      const texts = await block(await lookup(meta.texts, src >> 6));
      r[meta.fields.includes('docketType') ? 'dkAbstract' : 'comment'] = texts[src & 63];
    }
    if (detail && /^https:\/\/downloads\.regulations\.gov\//.test(r.fileUrl))
      r.files = [{ url: r.fileUrl, title: r.title }];
    delete r.fileUrl;
    return r;
  }
  async function message(n, feed) {
    if (feed === '2') {
      const item = await row(n);
      const [record, files] = await Promise.all([
        message(n, true),
        commentFiles(read, item).catch(() => null),
      ]);
      return files ? { ...record, files } : { ...record, attachmentsUnavailable: true };
    }
    if (!feed) return row(n);
    try {
      const record = await row(n, true);
      if (record.comment?.length > 12000) {
        record.comment = record.comment.slice(0, 12000);
        record.truncated = true;
      }
      return record;
    } catch {
      // Fall back to loading this message on demand if a text block is unavailable.
      return { ...(await row(n)), truncated: true };
    }
  }
  async function term(key) {
    const ref = await lookup(meta.terms, key);
    if (!ref || Array.isArray(ref)) return { list: ref || [] };
    const data = await raw(ref.ptr);
    return ref.n * 32 > meta.count
      ? { bits: new Uint8Array(data), count: ref.n }
      : { list: new Uint32Array(data) };
  }
  return { meta, block, row, message, term, id: (key) => lookup(meta.ids, key.toUpperCase()) };
}

function lowerBound(list, value) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function contains(hit, n) {
  return hit.bits ? hit.bits[n >> 3] & (1 << (n & 7)) : hit.list[lowerBound(hit.list, n)] === n;
}
async function matches(c, q, removed, full, exact) {
  const { meta, block } = c;
  const keys = [];
  for (const [name, prefix] of [
    ['agency', 'a'],
    ['docket', 'd'],
    ['kind', 'k'],
  ])
    if (q[name]) keys.push(prefix + q[name].toLowerCase());
  if (exact === null) return { total: 0, hits: [] };
  if (exact === undefined && q.q) {
    if (!q.words.length) return { total: 0, hits: [] };
    keys.push(...q.words.map((w) => 'w' + w));
  }
  const filters = await Promise.all(
    keys.map((key) =>
      full && key.startsWith('w') ? full(key.slice(1), !!c.isExtra) : c.term(key),
    ),
  );
  c.sources = filters.filter((f) => f.attachment);
  if (exact !== undefined) filters.push({ list: [exact] });
  if (filters.some((x) => x.list?.length === 0)) return { total: 0, hits: [] };
  const dates = Object.entries(await block(meta.days));
  const ends = dates.map((x) => x[1]);
  let start = 0,
    end = meta.count;
  if (q.after || q.before) {
    for (const [i, [date, limit]] of dates.entries()) {
      if (q.before && date > q.before) start = limit;
      if (!date || (q.after && date < q.after)) {
        end = ends[i - 1] || 0;
        break;
      }
    }
  }
  const dueSort = q.type === 'documents' && q.sort === 'due';
  const hits = [];
  const limit = q.grouping === true ? meta.count : q.page * 25;
  const resume = q.grouping ? undefined : q.cursor?.split(',')[c.isExtra ? 1 : 0];
  let total = 0;

  // The calendar is stored in increasing deadline order, independent of posting
  // order. Stream due-date results so broad queries never sort half a million rows.
  if (q.type === 'documents' && (q.dueFrom || q.dueTo || dueSort)) {
    const due = meta.calendar ? await block(meta.calendar) : {};
    const eligible = [];
    for (const [date, indices] of Object.entries(due)) {
      if ((q.dueFrom && date < q.dueFrom) || (q.dueTo && date > q.dueTo)) continue;
      for (const n of indices) {
        if (!dueSort) {
          eligible.push(n);
          continue;
        }
        if (n < start || n >= end || removed.has(n) || !filters.every((f) => contains(f, n)))
          continue;
        total++;
        if (hits.length < limit) hits.push({ date, n, c });
      }
    }
    if (dueSort) return { hits, total };
    filters.push({ list: eligible.sort((a, b) => a - b) });
  }
  function collect(n) {
    if (resume && resume !== '-' && (old ? n >= Number(resume) : n <= Number(resume))) return;
    if (hits.length < limit && !removed.has(n))
      hits.push({ date: dates[lowerBound(ends, n + 1)][0], n, c });
  }
  const old = q.sort === 'old';
  const sparse = filters.filter((x) => x.list).sort((a, b) => a.list.length - b.list.length)[0];
  if (sparse) {
    const rest = filters.filter((f) => f !== sparse);
    const from = lowerBound(sparse.list, start);
    const to = lowerBound(sparse.list, end);
    for (let i = from; i < to; i++) {
      const n = sparse.list[old ? to - 1 - (i - from) : i];
      if (!removed.has(n) && rest.every((f) => contains(f, n))) {
        total++;
        collect(n);
      }
    }
    return { hits, total };
  }
  if (!filters.length) {
    total = Math.max(0, end - start);
    for (let i = 0; i < end - start && hits.length < limit; i++)
      collect(old ? end - 1 - i : start + i);
  } else {
    // Common words and agencies use a dense bitmap. Reuse the stored count
    // for a single unbounded filter and stop once the requested page is full.
    const known =
      filters.length === 1 && filters[0].count !== undefined && start === 0 && end === meta.count;
    if (known) total = filters[0].count;
    const low = start >> 3,
      high = (end + 7) >> 3;
    for (let i = low; i < high; i++) {
      if (known && hits.length >= limit) break;
      const b = old ? high - 1 - (i - low) : i;
      let bits = filters[0].bits[b];
      for (let j = 1; j < filters.length && bits; j++) bits &= filters[j].bits[b];
      if (!bits) continue;
      if (hits.length >= limit && b > low && b < high - 1) {
        // Population count for one byte of intersected postings.
        bits -= (bits >>> 1) & 85;
        bits = (bits & 51) + ((bits >>> 2) & 51);
        total += (bits + (bits >>> 4)) & 15;
      } else {
        for (let k = 0; k < 8; k++) {
          const bit = old ? 7 - k : k;
          const n = b * 8 + bit;
          if (n >= start && n < end && bits & (1 << bit)) {
            if (!known) total++;
            collect(n);
          }
        }
      }
    }
  }
  for (const n of removed)
    if (n >= start && n < end && filters.every((f) => contains(f, n))) total--;
  return { hits, total };
}
export async function searchMirror(read, q) {
  const meta = await read('live-' + q.type + '.gz');
  const base = collection(read, meta);
  const extra = meta.extra && collection(read, meta.extra);
  const removed = new Set(meta.extra?.removed);
  if (q.id) {
    for (const c of [extra, base]) {
      if (!c) continue;
      const n = await c.id(q.id);
      if (n !== undefined && (c !== base || !removed.has(n))) return c.row(n, true);
    }
    return null;
  }
  let exact, extraExact;
  if (q.q && idPattern.test(q.q) && /[-_]/.test(q.q)) {
    [exact, extraExact] = await Promise.all([base.id(q.q), extra?.id(q.q)]);
    if (extraExact !== undefined) exact = null;
    else if (exact !== undefined) extraExact = null;
  }
  const full = q.type === 'comments' && meta.full && q.q ? textFilters(read, meta, q.scope) : null;
  if (extra) extra.isExtra = true;
  const collections = extra ? [base, extra] : [base];
  const indexed =
    q.group === '1' && q.type === 'comments' && q.docket && collections.every((c) => c.meta.groups);
  const bodyIndex = new Map();
  // Start independent directory lookups together, then reuse their reads below.
  if (indexed) {
    for (const c of collections) {
      const index = c.meta.groups;
      const groups = collection(read, index);
      bodyIndex.set(
        index,
        groups
          .id(q.docket)
          .then((ptr) => (ptr ? groups.block(ptr) : []))
          .catch(() => null),
      );
      c.block(c.meta.days).catch(() => {});
    }
  }
  q = { ...q, grouping: await enableGroups(q, collections) };
  if (q.cursor && q.cursor.startsWith('g') !== q.grouping) throw new Error('Stale cursor');
  if (q.copies && !q.grouping) return { rows: [], total: 0 };
  const groups = await Promise.all([
    matches(base, q, removed, full, exact),
    ...(extra ? [matches(extra, q, new Set(), full, extraExact)] : []),
  ]);
  const total = groups.reduce((sum, g) => sum + g.total, 0);
  const asc = q.sort === 'old' || (q.type === 'documents' && q.sort === 'due');
  const hits = groups
    .flatMap((g) => g.hits)
    .sort((a, b) => (a.date === b.date ? 0 : (a.date < b.date ? -1 : 1) * (asc ? 1 : -1)));
  if (q.grouping)
    return groupHits(
      hits,
      collections,
      async (index) => {
        const data = await bodyIndex.get(index);
        if (!data) throw new Error('Missing groups');
        return data;
      },
      q,
    );
  const rows = await Promise.all(
    hits.slice((q.page - 1) * 25, q.page * 25).map(async ({ c, n }) => {
      const row = await c.message(
        n,
        q.type === 'comments' && (q.feed === '2' ? '2' : q.feed === '1'),
      );
      if (c.sources?.some((f) => contains(f.attachment, n))) row.attachmentMatch = true;
      return row;
    }),
  );
  if (q.type === 'comments' && q.feed === '2' && q.docket) {
    const cursor = q.cursor?.split(',') || ['-', '-'];
    for (const hit of hits.slice(0, 25)) cursor[hit.c.isExtra ? 1 : 0] = String(hit.n);
    return { rows, total, next: rows.length === 25 ? cursor.join(',') : null };
  }
  return { rows, total, pages: Math.min(20, Math.ceil(total / 25)) };
}

async function commentFiles(read, record) {
  const { id, docketId, agencyId } = record;
  if (record.withdrawn || !docketId || !agencyId || (!record.title && !record.comment)) return [];
  const meta = await read('live-attachments.gz');
  const entries = await collection(read, meta).id(id);
  const path = `raw-data/${agencyId}/${docketId}/binary-${docketId}/comments_attachments/${id}_attachment_`;
  const files = [];
  for (const [key, size] of entries || []) {
    if (!key.startsWith(path)) continue;
    const match = /^(\d+)\.([a-z0-9]+)$/i.exec(key.slice(path.length));
    if (!match || size <= 0) continue;
    files.push({
      url:
        'https://mirrulations.s3.amazonaws.com/' + key.split('/').map(encodeURIComponent).join('/'),
      title: 'Attachment ' + match[1],
      format: match[2],
      size,
    });
  }
  return files;
}

export function publicComment(row) {
  if (!row || row.withdrawn) return row;
  for (const field of ['comment', 'addition', 'sharedText']) {
    if (row[field]) row[field] = publicText(row, row[field]);
  }
  for (const key of ['alsoSubmitted', 'templateSubmitted']) row[key]?.forEach(publicComment);
  row.title = byline(row);
  return row;
}

export async function records(request, env, ctx) {
  const url = new URL(request.url);
  const q = buildQuery(url.searchParams);
  if (!q) return response({ error: 'Invalid filters' }, 400);
  const key = new Request(url.origin + '/mirror-v4' + url.search);
  const cached = await caches.default.match(key);
  if (cached) return cached;
  try {
    const read = storage(env);
    if (q.type === 'dockets' && q.section === 'discovery') {
      const snapshot = await read('live-sidebar.gz');
      const result = response(snapshot);
      ctx.waitUntil(caches.default.put(key, result.clone()));
      return result;
    }
    if (q.feed === '2' && q.type === 'comments') read('live-attachments.gz').catch(() => {});
    const data = await searchMirror(read, q);
    if (!data) return response({ error: 'Record not found' }, 404);
    if (q.type === 'comments' && q.id) {
      try {
        data.files = await commentFiles(read, data);
      } catch {
        // A file index outage must not hide the comment itself.
        if (!q.preview) return response(publicComment({ ...data, attachmentsUnavailable: true }));
      }
    }
    if (q.type === 'comments' && !q.id && !q.copies && q.feed === '1') {
      // Shared index blocks are read once for the entire page.
      await Promise.all(
        data.rows.map(async (item) => {
          try {
            item.files = await commentFiles(read, item);
          } catch {
            item.attachmentsUnavailable = true;
          }
        }),
      );
    }
    if (q.type === 'comments' && !q.preview) {
      if (q.id) publicComment(data);
      else data.rows.forEach(publicComment);
    }
    const result = response(q.preview ? await preview(data, q) : data);
    // Do not cache an ungrouped fallback while the copy index is being built.
    if (q.group !== '1' || data.submissions !== undefined || q.copies)
      ctx.waitUntil(caches.default.put(key, result.clone()));
    return result;
  } catch (error) {
    console.error('Mirror read failed', error.message);
    const code = /^(range|manifest)-(format|[0-9]{3})$/.test(error.message)
      ? error.message
      : error.name;
    return response({ error: 'Mirror unavailable', code }, 503);
  }
}

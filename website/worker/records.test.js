import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { buildQuery, records, searchMirror } from './records.js';

const parse = (query) => buildQuery(new URLSearchParams(query));

test('validates collections, IDs, search length, dates, and pagination', () => {
  for (const query of [
    'type=anything',
    'id=../private',
    'page=21',
    'page=0',
    'agency=a/b',
    'dueTo=yesterday',
    'on=unsupported',
    'q=one+two+three+four+five+six+seven+eight+nine+ten+eleven+twelve+thirteen',
  ])
    assert.equal(parse(query), undefined);
});

function fixture() {
  const files = new Map();
  function index(name, items) {
    let next = 0;
    function block(value) {
      const data = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
      const ptr = [next++, 0, gzipSync(data).length];
      files.set(name + '/' + ptr[0], data);
      return ptr;
    }
    const directory = (obj) => [[Object.keys(obj).sort().at(-1), block(obj)]];
    const days = {},
      ids = {},
      terms = {},
      texts = [],
      calendar = {};
    const rows = items.map(([id, title, day, due, text, withdrawn], n) => {
      days[day] = n + 1;
      ids[id] = n;
      for (const key of [
        'aepa',
        'depa-1',
        'wrule',
        ...title
          .toLowerCase()
          .split(' ')
          .map((x) => 'w' + x),
      ])
        (terms[key] ||= []).push(n);
      if (due) (calendar[due] ||= []).push(n);
      texts.push(text);
      return [id, title, day, 'EPA-1', withdrawn, 'EPA', n];
    });
    if (items.length >= 32) {
      terms.aepa = { n: items.length, ptr: block(Buffer.alloc(items.length / 8, 255)) };
    }
    return {
      fields: ['id', 'title', 'postedDate', 'docketId', 'withdrawn', 'agencyId'],
      prefix: 'search/' + name,
      count: items.length,
      ids: directory(ids),
      days: block(days),
      rows: directory({ 0: block(rows) }),
      texts: directory({ 0: block(texts) }),
      terms: directory(terms),
      calendar: block(calendar),
    };
  }
  const base = index(
    'base',
    Array.from({ length: 32 }, (_, n) => [
      'EPA-' + n,
      n === 1 ? 'Obsolete' : 'Public air',
      n < 16 ? '2026-01-03' : '2026-01-02',
      n === 31 ? '2026-03-01' : '2026-04-15',
      'Text ' + n,
      n === 30 ? 'true' : null,
    ]),
  );
  base.extra = {
    ...index('new', [
      ['EPA-1', 'Updated air', '2026-01-04', '2026-03-02', 'Updated text'],
      ['EPA-32', 'Fresh water', '2026-01-01', null, 'New text'],
    ]),
    removed: [1],
  };
  return { files, base, read: async (path, ptr) => (ptr ? files.get(path) : base) };
}

test('intersects keyword and agency filters and replaces old revisions before paging', async () => {
  const { read } = fixture();
  const run = (query) => searchMirror(read, parse(query));
  const first = await run('agency=EPA');
  assert.equal(first.total, 33);
  assert.equal(first.rows[0].title, 'Updated air');
  assert.equal((await run('agency=EPA&page=2')).rows.length, 8);
  assert.equal((await run('q=obsolete')).total, 0);
  assert.equal((await run('q=public+air&agency=EPA&docket=EPA-1')).total, 31);
  assert.equal((await run('q=EPA-1')).total, 1);
  assert.equal((await run('after=2026-01-02&before=2026-01-02')).total, 16);
  assert.equal((await run('sort=old')).rows[0].id, 'EPA-32');
  assert.deepEqual(
    (await run('dueTo=2026-03-02&sort=due')).rows.map((x) => x.id),
    ['EPA-31', 'EPA-1'],
  );
  assert.equal((await run('id=EPA-30')).comment, undefined);
  assert.equal(await run('id=EPA-404'), null);
});

test('loads details only from private Supabase ranges and fails closed on storage errors', async (t) => {
  const { base, files } = fixture();
  const root =
    'https://mirror.example/storage/v1/object/authenticated/mirrulations-history/search/';
  const original = globalThis.caches;
  t.after(() => {
    globalThis.caches = original;
  });
  globalThis.caches = { default: { match: () => null, put: async () => {} } };
  const path = 'raw-data/EPA/EPA-1/binary-EPA-1/comments_attachments/EPA-1_attachment_';
  const block = Buffer.from(
    JSON.stringify({
      'EPA-1': [
        [path + '1.pdf', 101],
        [path + '3.docx', 200],
        ['https://example.com', 100],
        [path + '5.pdf', 0],
      ],
    }),
  );
  files.set('attachments/0', block);
  const manifest = {
    prefix: 'search/attachments',
    ids: [['EPA-1', [0, 0, gzipSync(block).length]]],
  };
  let attachmentError = false;
  let fail = false;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    if (fail) return new Response(null, { status: 500 });
    assert.equal(options.headers.apikey, 'server-only');
    if (url === root + 'live-comments.gz') return new Response(gzipSync(JSON.stringify(base)));
    if (url === root + 'live-attachments.gz')
      return attachmentError
        ? new Response(null, { status: 503 })
        : new Response(gzipSync(JSON.stringify(manifest)));
    assert.match(options.headers.Range, /^bytes=0-\d+$/);
    return new Response(gzipSync(files.get(url.slice(root.length))), { status: 206 });
  });
  const run = () =>
    records(
      new Request('https://site.example/records?type=comments&id=EPA-1'),
      { SUPABASE_URL: 'https://mirror.example', INDEX_STORAGE_KEY: 'server-only' },
      { waitUntil() {} },
    );
  const detail = await (await run()).json();
  assert.equal(detail.comment, 'Updated text');
  assert.ok(!JSON.stringify(detail).includes('server-only'));
  assert.deepEqual(
    detail.files.map((f) => f.title),
    ['Attachment 1', 'Attachment 3'],
  );
  assert.equal(detail.files[0].url, 'https://mirrulations.s3.amazonaws.com/' + path + '1.pdf');
  attachmentError = true;
  const fallback = await (await run()).json();
  assert.equal(fallback.comment, 'Updated text');
  assert.equal(fallback.attachmentsUnavailable, true);
  fail = true;
  assert.equal((await run()).status, 503);
  assert.ok(calls.every((url) => url.startsWith(root)));
});

test('unifies words across body and files, replaces stale attachment terms and marks hits', async () => {
  const { base, files } = fixture();
  const block = (name, entries) => {
    const data = Buffer.from(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(entries).map(([word, ids]) => [Buffer.from(word).toString('hex'), ids]),
        ),
      ),
    );
    files.set(name + '/8', data);
    return [['ff', [8, 0, data.length]]];
  };
  const head = block('full/terms/16', { water: [0, -1, -2, -3, -4] });
  const air = block('full/terms/air', { air: [0, 1, 2, 3, 4] });
  base.full = {
    root: 'full',
    prefix: 'search/changes',
    removed: [2],
    head: block('changes', { water: [-5, -33], air: [32] }),
  };
  const read = async (path, ptr) => {
    if (path === 'live-comments.gz') return base;
    if (!ptr) return { head: path === 'full/terms/16.gz' ? head : air };
    if (path.startsWith('full/terms/') && !files.has(path)) return files.get('full/terms/air/8');
    return files.get(path);
  };
  const result = await searchMirror(read, parse('type=comments&q=air+water'));
  assert.equal(result.total, 4);
  assert.deepEqual(result.rows.map((x) => x.id).sort(), ['EPA-0', 'EPA-1', 'EPA-3', 'EPA-4']);
  assert.ok(result.rows.every((x) => x.attachmentMatch));
  assert.equal((await searchMirror(read, parse('type=comments&q=water&agency=EPA'))).total, 4);
  assert.equal((await searchMirror(read, parse('type=comments&q=water&scope=comments'))).total, 1);
  assert.equal(
    (await searchMirror(read, parse('type=comments&q=water&scope=attachments'))).total,
    4,
  );
});

import { excerpts, preview } from './passages.js';
import { readable, highlight, notesCSV } from '../src/lib/reading.js';

test('context uses whole words, short windows and correct PDF page breaks', () => {
  const text =
    'unrelated waters\f' +
    'context '.repeat(40) +
    'Water supply' +
    ' details'.repeat(50) +
    '\fWATER';
  const hits = excerpts(text, ['water'], true);
  assert.deepEqual(
    hits.map((s) => s.page),
    [2, 3],
  );
  assert.ok(hits[0].text.includes('Water supply') && hits[0].text.length < 205);
  assert.equal(excerpts(text, ['water'])[0].page, null);
  assert.equal(excerpts(text, ['.*']).length, 0);
  assert.equal(parse('type=comments&preview=1&q=water'), undefined);
  assert.equal(parse('type=documents&preview=1&id=X-1&q=water'), undefined);
});

test('preview reads only the public mirror with no query or credential and respects scope', async (t) => {
  const data = {
    id: 'EPA-1-23',
    agencyId: 'EPA',
    docketId: 'EPA-1',
    comment: 'Water protection',
    files: [
      {
        title: 'Attachment 2',
        format: 'pdf',
        url: 'https://mirrulations.s3.amazonaws.com/raw-data/a.pdf',
      },
    ],
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, options]);
    return new Response('Cover\fThe water supply', { status: 206 });
  });
  const words = ['water'];
  const r = await preview(data, { words, scope: 'comments' });
  assert.equal(r.passages.length, 1);
  assert.equal(requests.length, 0);
  const result = await preview(data, { words, scope: 'attachments' });
  assert.equal(result.passages[0].page, 2);
  assert.equal(
    requests[0][0],
    'https://mirrulations.s3.amazonaws.com/derived-data/EPA/EPA-1/mirrulations/extracted_txt/comments_extracted_text/pdfminer/EPA-1-23_attachment_2_extracted.txt',
  );
  assert.deepEqual(Object.keys(requests[0][1].headers), ['Range']);
  assert.deepEqual(await preview({ ...data, withdrawn: true }, { words }), { passages: [] });
  assert.equal(requests.length, 1);
});

test('excerpts escape markup and notes export protects spreadsheet cells', () => {
  assert.equal(
    highlight(readable('Joe&rsquo;s <Water> waters'), 'water'),
    'Joe’s &lt;<mark>Water</mark>&gt; waters',
  );
  const csv = notesCSV([{ id: 'ABC', note: '=1+1,"test"' }]);
  assert.ok(csv.includes(`"'=1+1,""test"""`));
  assert.ok(csv.includes('https://www.regulations.gov/comment/ABC'));
});

test('groups full text across search pages and refreshed rows, keeping the earliest surviving post', async () => {
  const { base, files, read } = fixture();
  function bodies(meta, values) {
    const prefix = meta.prefix + '/groups';
    meta.groups = { prefix, ids: [['EPA-1', [0, 0, 1]]] };
    files.set(prefix.slice(7) + '/0', Buffer.from(JSON.stringify({ 'EPA-1': [1, 0, 1] })));
    files.set(prefix.slice(7) + '/1', Buffer.from(JSON.stringify(values)));
  }
  bodies(base, [
    ['same', ...Array.from({ length: 29 }, (_, i) => i)],
    ['different', 29],
  ]);
  bodies(base.extra, [['same', 0, 1]]);
  const run = (extra = '') =>
    searchMirror(read, parse('type=comments&docket=EPA-1&group=1' + extra));
  const result = await run();
  assert.equal(result.submissions, 33);
  assert.equal(result.total, 4);
  assert.equal(result.pages, 1);
  assert.equal(result.rows[0].id, 'EPA-32');
  assert.equal(result.rows[0].latestDay, '2026-01-04');
  assert.equal(result.rows[0].copyCount, 29);
  assert.equal(result.rows[0].alsoSubmitted.length, 6);
  assert.equal((await run('&sort=old')).rows[0].id, 'EPA-32');
  const copies = await run('&copies=EPA-32');
  const tail = await run('&copies=EPA-32&offset=20');
  const all = [...copies.rows, ...tail.rows];
  assert.equal(all.length, 29);
  assert.equal(new Set(all.map((r) => r.id)).size, 29);
  assert.equal(all.at(-1).title, 'Updated air');
  assert.equal((await run('&q=air')).submissions, undefined);
  assert.equal((await run('&copies=EPA-29')).total, 0);
});

test('feed reads page bodies in shared blocks and keeps list-only queries light', async () => {
  const { read } = fixture();
  const run = (suffix) => searchMirror(read, parse('type=comments&docket=EPA-1' + suffix));
  const meta = await run('');
  const feed = await run('&feed=1');
  assert.equal(meta.rows[0].comment, undefined);
  assert.equal(feed.rows[0].comment, 'Updated text');
  assert.equal(feed.rows[1].comment, 'Text 0');
  assert.deepEqual(
    feed.rows.map((r) => r.id),
    meta.rows.map((r) => r.id),
  );
});

test('docket cursor traverses both indexes without omissions or duplicate messages', async () => {
  for (const sort of ['new', 'old']) {
    const { read } = fixture();
    const run = (cursor) =>
      searchMirror(
        read,
        parse(
          'type=comments&feed=2&docket=EPA-1&sort=' + sort + (cursor ? '&cursor=' + cursor : ''),
        ),
      );
    const page = await run();
    assert.equal(page.rows.length, 25);
    const next = await run(page.next);
    assert.equal(next.rows.length, 8);
    const ids = page.rows.concat(next.rows).map((r) => r.id);
    assert.equal(new Set(ids).size, 33);
    assert.equal(ids[0], sort === 'new' ? 'EPA-1' : 'EPA-32');
    assert.equal(next.next, null);
  }
  assert.equal(parse('type=comments&feed=2&cursor=1,2'), undefined);
});

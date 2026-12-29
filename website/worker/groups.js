// Search row numbers sort by posting day descending, then comment ID ascending.
// The base and update indexes have separate row-number spaces.
const limit = 50000;

export async function enableGroups(q, collections) {
  if (
    q.group !== '1' ||
    q.type !== 'comments' ||
    !q.docket ||
    q.q ||
    q.agency ||
    q.after ||
    q.before ||
    q.kind ||
    q.dueFrom ||
    q.dueTo ||
    collections.some((c) => !c.meta.groups)
  )
    return false;
  const sizes = await Promise.all(
    collections.map(async (c) => {
      const hits = await c.term('d' + q.docket.toLowerCase());
      return hits.count ?? hits.list.length;
    }),
  );
  return sizes.reduce((sum, size) => sum + size, 0) <= limit;
}

export async function groupHits(hits, collections, readIndex, q) {
  await Promise.all(
    collections.map(async (c) => {
      c.bodies = new Map();
      const groups = await readIndex(c.meta.groups, q.docket.toUpperCase());
      for (const group of groups || []) {
        for (let i = 1; i < group.length; i++) c.bodies.set(group[i], group[0]);
      }
    }),
  );
  const threads = new Map();
  for (const hit of hits) {
    const key = hit.c.bodies.get(hit.n) ?? hit;
    if (!threads.has(key)) threads.set(key, []);
    threads.get(key).push(hit);
  }
  for (const thread of threads.values()) {
    if (thread.length < 2) continue;
    thread.sort((a, b) => (a.date === b.date ? a.n - b.n : a.date < b.date ? -1 : 1));
    // Break a same-day tie across the two indexes by public ID, too.
    const other = thread.findIndex((h) => h.c !== thread[0].c);
    if (other > 0 && thread[other].date === thread[0].date) {
      const [left, right] = await Promise.all([thread[0], thread[other]].map((h) => h.c.row(h.n)));
      if (right.id < left.id) thread.unshift(...thread.splice(other, 1));
    }
  }
  if (q.copies) {
    for (const c of collections) {
      const n = await c.id(q.copies);
      if (n === undefined) continue;
      const thread = threads.get(c.bodies.get(n));
      if (!thread || thread[0].c !== c || thread[0].n !== n) continue;
      const start = 1 + Number(q.offset || 0);
      const rows = await Promise.all(thread.slice(start, start + 20).map((h) => h.c.row(h.n)));
      return { rows, total: thread.length - 1 };
    }
    return { rows: [], total: 0 };
  }
  // Keep a thread in its most recent activity slot while crediting its earliest post.
  const offset = q.cursor ? Number(q.cursor.slice(1)) : (q.page - 1) * 25;
  const page = [...threads.values()].slice(offset, offset + 25);
  let budget = 12;
  const rows = await Promise.all(
    page.map(async (thread) => {
      const first = thread[0];
      const count = Math.min(thread.length - 1, budget, 6);
      budget -= count;
      const row = await first.c.message(first.n, q.feed === '2' ? '2' : q.feed === '1');
      if (thread.length > 1) {
        row.copyCount = thread.length - 1;
        row.latestDay = thread.at(-1).date;
        row.alsoSubmitted = await Promise.all(
          thread.slice(thread.length - count).map((h) => h.c.row(h.n)),
        );
      }
      return row;
    }),
  );
  return {
    rows,
    total: threads.size,
    next: q.feed === '2' && offset + 25 < threads.size ? 'g' + (offset + 25) : null,
    submissions: hits.length,
    pages: Math.min(20, Math.ceil(threads.size / 25)),
  };
}

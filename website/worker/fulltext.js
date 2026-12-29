// Read exact UTF-8 words. Hashing only chooses a partition, so a hash
// collision cannot match a different word.
function address(word) {
  let hash = 2166136261;
  let key = '';
  for (const byte of new TextEncoder().encode(word)) {
    hash = Math.imul(hash ^ byte, 16777619);
    key += byte.toString(16).padStart(2, '0');
  }
  return { part: hash & 31, key };
}

const decoder = new TextDecoder();
async function postings(read, prefix, head, key, count) {
  const page = head.find(([last]) => last >= key);
  const raw = (ptr) => read(prefix + '/' + ptr[0], ptr);
  if (!page) return [[], []];
  const ref = JSON.parse(decoder.decode(await raw(page[1])))[key];
  if (!ref) return [[], []];
  if (Array.isArray(ref))
    return [ref.filter((n) => n >= 0), ref.filter((n) => n < 0).map((n) => -1 - n)];
  const data = await raw(ref.p);
  let offset = 0;
  return [ref.b, ref.a].map((n) => {
    if (n * 32 > count) {
      const bits = new Uint8Array(data, offset, Math.ceil(count / 8));
      offset += bits.length;
      return bits;
    }
    const size = n * 4;
    const list =
      offset % 4 === 0
        ? new Uint32Array(data, offset, n)
        : new Uint32Array(data.slice(offset, offset + size));
    offset += size;
    return list;
  });
}

function combine(body, files, scope) {
  const attachment = files instanceof Uint8Array ? { bits: files } : { list: files };
  if (scope === 'attachments') return { ...attachment, attachment };
  if (scope === 'comments') return body instanceof Uint8Array ? { bits: body } : { list: body };
  if (body instanceof Uint8Array || files instanceof Uint8Array) {
    const bits = body instanceof Uint8Array ? body : files.slice();
    if (body instanceof Uint8Array && files instanceof Uint8Array) {
      for (let i = 0; i < bits.length; i++) bits[i] |= files[i];
    } else {
      for (const n of body instanceof Uint8Array ? files : body) bits[n >> 3] |= 1 << (n & 7);
    }
    return { bits, attachment };
  }
  if (!files.length) return { list: body, attachment };
  if (!body.length) return { list: files, attachment };
  const list = new Uint32Array(files.length + body.length);
  let i = 0,
    j = 0,
    k = 0;
  while (i < body.length || j < files.length) {
    const n = j >= files.length || (i < body.length && body[i] < files[j]) ? body[i++] : files[j++];
    if (!k || n !== list[k - 1]) list[k++] = n;
  }
  return { list: list.subarray(0, k), attachment };
}

function splitChanges(values, count, total) {
  const base = [],
    extra = [];
  function add(n) {
    if (n < count) base.push(n);
    else extra.push(n - count);
  }
  if (values instanceof Uint8Array) {
    for (let i = 0; i < total; i++) if (values[i >> 3] & (1 << (i & 7))) add(i);
  } else for (const n of values) add(n);
  return [base, extra];
}

export function textFilters(read, meta, scope) {
  const { full, count } = meta;
  const removed = new Set(full.removed);
  const total = count + (meta.extra?.count || 0);
  const pending = new Map();
  async function load(word) {
    const { part, key } = address(word);
    const prefix = full.root + '/terms/' + part;
    const [[body, files], [changes, changedFiles]] = await Promise.all([
      read(prefix + '.gz').then(({ head }) => postings(read, prefix, head, key, count)),
      postings(read, full.prefix.slice('search/'.length), full.head, key, total),
    ]);
    const [updates, extraFiles] = splitChanges(changedFiles, count, total);
    const [, extraBody] = splitChanges(changes, count, total);
    let current = files;
    if (files instanceof Uint8Array) {
      for (const n of removed) files[n >> 3] &= ~(1 << (n & 7));
      for (const n of updates) files[n >> 3] |= 1 << (n & 7);
    } else if (removed.size || updates.length) {
      current = [...files.filter((n) => !removed.has(n)), ...updates].sort((a, b) => a - b);
    }
    return [combine(body, current, scope), combine(extraBody, extraFiles, scope)];
  }
  return async (word, isExtra) => {
    if (!pending.has(word)) pending.set(word, load(word));
    return (await pending.get(word))[isExtra ? 1 : 0];
  };
}

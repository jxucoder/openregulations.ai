// Restrict the proxy to read-only public records. Never forward upstream links,
// which can contain authentication parameters, or private submitter fields.
const fields = [
  'title',
  'agencyId',
  'docketId',
  'objectId',
  'docketType',
  'documentType',
  'subtype',
  'postedDate',
  'lastModifiedDate',
  'modifyDate',
  'commentEndDate',
  'commentStartDate',
  'openForComment',
  'withdrawn',
  'comment',
  'organization',
  'receiveDate',
  'docAbstract',
  'dkAbstract',
  'frDocNum',
  'effectiveDate',
  'rin',
  'commentOnDocumentId',
  'reasonWithdrawn',
];
const idPattern = /^[\w][\w.-]{1,99}$/;
const response = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': status === 200 ? 'public, max-age=300, s-maxage=900' : 'no-store',
    },
  });

export function buildQuery(p) {
  const type = p.get('type') || 'documents';
  if (!['documents', 'comments', 'dockets'].includes(type)) return;
  const id = p.get('id');
  const url = new URL('https://api.regulations.gov/v4/' + type);
  if (id) {
    if (!idPattern.test(id)) return;
    url.pathname += '/' + id;
    if (type !== 'dockets') url.searchParams.set('include', 'attachments');
    return url;
  }
  const set = (k, v) => url.searchParams.set(k, v);
  const page = Number(p.get('page') || 1);
  if (!Number.isInteger(page) || page < 1 || page > 20) return;
  set('page[number]', page);
  set('page[size]', 25);
  const term = (p.get('q') || '').trim();
  if (term) set('filter[searchTerm]', term.slice(0, 200));
  for (const [name, field] of [
    ['agency', 'agencyId'],
    ['docket', 'docketId'],
    ['on', 'commentOnId'],
  ]) {
    if (!p.get(name)) continue;
    if (!idPattern.test(p.get(name))) return;
    set('filter[' + field + ']', p.get(name));
  }
  if (type === 'documents' && p.get('kind')) set('filter[documentType]', p.get('kind').slice(0, 60));
  if (type === 'dockets' && p.get('kind')) set('filter[docketType]', p.get('kind').slice(0, 60));
  if (type !== 'dockets') {
    for (const [name, field] of [
      ['after', 'postedDate][ge'],
      ['before', 'postedDate][le'],
      ['dueFrom', 'commentEndDate][ge'],
      ['dueTo', 'commentEndDate][le'],
    ]) {
      if (!p.get(name)) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.get(name))) return;
      if (type === 'documents' || !name.startsWith('due')) set('filter[' + field + ']', p.get(name));
    }
  }
  const sort = p.get('sort') || (term ? 'relevance' : 'new');
  if (sort === 'due' && type === 'documents') set('sort', 'commentEndDate');
  else if (sort !== 'relevance')
    set('sort', (sort === 'old' ? '' : '-') + (type === 'dockets' ? 'lastModifiedDate' : 'postedDate'));
  return url;
}

function clean(record) {
  const a = record.attributes;
  const row = { id: record.id };
  for (const key of fields) if (a[key] != null) row[key] = a[key];
  if (a.withdrawn)
    return { id: record.id, title: 'Withdrawn record', withdrawn: true, docketId: a.docketId };
  return row;
}

export async function records(request, env, ctx) {
  const incoming = new URL(request.url);
  const url = buildQuery(incoming.searchParams);
  if (!url) return response({ error: 'Invalid filters' }, 400);
  const key = new Request(incoming.origin + '/records-cache' + url.pathname + url.search);
  const cache = caches.default;
  const cached = await cache.match(key);
  if (cached) return cached;
  if (!env.REGULATIONS_API_KEY) return response({ error: 'Search unavailable' }, 503);
  try {
    const upstream = await fetch(url, {
      headers: { 'X-Api-Key': env.REGULATIONS_API_KEY },
      signal: AbortSignal.timeout(18000),
    });
    if (!upstream.ok) return response({ error: 'Record request failed' }, upstream.status);
    const { data, meta = {}, included = [] } = await upstream.json();
    let body;
    if (Array.isArray(data)) {
      body = {
        rows: data.map(clean),
        total: meta.totalElements,
        pages: Math.min(20, meta.totalPages),
        facets: meta.aggregations || {},
      };
    } else {
      body = clean(data);
      body.files = [];
      if (!body.withdrawn)
        for (const entry of [data, ...included]) {
          const a = entry.attributes;
          for (const f of a.fileFormats || []) {
            if (/^https:\/\/downloads\.regulations\.gov\//.test(f.fileUrl))
              body.files.push({ url: f.fileUrl, format: f.format, title: a.title });
          }
        }
    }
    const result = response(body);
    ctx.waitUntil(cache.put(key, result.clone()));
    return result;
  } catch {
    return response({ error: 'Temporarily unavailable' }, 502);
  }
}

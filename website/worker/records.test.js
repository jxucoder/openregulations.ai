import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuery, records } from './records.js';

test('only requests recognized collections and bounded pages', () => {
  for (const q of [
    'type=anything',
    'id=../private',
    'page=21',
    'page=0',
    'agency=a/b',
    'dueTo=yesterday',
  ]) {
    assert.equal(buildQuery(new URLSearchParams(q)), undefined);
  }
});
test('matches a docket query and sorts newest documents first', () => {
  const u = buildQuery(
    new URLSearchParams('docket=BLM-2026-0298&agency=BLM&kind=Proposed+Rule&after=2026-12-10'),
  );
  assert.equal(u.pathname, '/v4/documents');
  assert.equal(u.searchParams.get('filter[docketId]'), 'BLM-2026-0298');
  assert.equal(u.searchParams.get('filter[postedDate][ge]'), '2026-12-10');
  assert.equal(u.searchParams.get('filter[documentType]'), 'Proposed Rule');
  assert.equal(u.searchParams.get('sort'), '-postedDate');
});
test('redacts submitter contacts, unsafe file URLs and withdrawn content', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  try {
    globalThis.caches = { default: { match: () => null, put: async () => {} } };
    for (const withdrawn of [true, false]) {
      globalThis.fetch = async () =>
        Response.json({
          data: {
            id: 'TEST',
            attributes: {
              comment: 'Submitted text',
              email: 'private',
              withdrawn,
              fileFormats: [
                { fileUrl: 'https://downloads.regulations.gov/TEST/test.pdf' },
                { fileUrl: 'https://other.example' },
              ],
            },
          },
        });
      const r = await records(
        new Request('https://example.org/records?type=comments&id=TEST'),
        { REGULATIONS_API_KEY: 'test' },
        { waitUntil() {} },
      );
      const result = await r.json();
      assert.equal(result.email, undefined);
      assert.equal(result.comment, withdrawn ? undefined : 'Submitted text');
      assert.equal(result.files.length, withdrawn ? 0 : 1);
    }
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});

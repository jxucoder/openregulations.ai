import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metrics, postings } from './metrics.js';
import { feed, gemini, reportRoute } from '../../worker/reports.js';
const days = Array.from({ length: 21 }, (_, i) => '2026-01-' + String(i + 1).padStart(2, '0'));
const data = {
  days,
  edition: days[19],
  version: 1,
  series: {
    A1: { title: 'Fish & water', counts: days.map((_, i) => i) },
    B2: { title: 'Oil', counts: days.map(() => 2) },
  },
};
test('report totals use the chosen scope and UTC cutoff', () => {
  assert.equal(metrics(data).total, 22);
  assert.equal(metrics(data, 'A1', days[19]).total, 19);
  assert.equal(metrics(data, 'none').total, 0);
  assert.equal(metrics(data, '', days[19]).previous, 20);
  assert.throws(() => metrics(data, '', '1999-01-01'));
  assert.match(postings(days[19], 'A1'), /after=2026-01-20&before=2026-01-20/);
  const xml = feed(data, 'A1');
  assert.match(xml, /Fish &amp; water/);
  assert.doesNotMatch(xml, /Oil|2026-01-21/);
  assert.equal(xml.split('<item>').length, 8);
});
test('Gemini only via restricted Gateway, no retry or PII', async (t) => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    count++;
    assert.equal(url, 'https://ai-gateway.vercel.sh/v1/chat/completions');
    assert.equal(opts.redirect, 'manual');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'google/gemini-3.1-flash-lite');
    assert.deepEqual(body.providerOptions.gateway, {
      zeroDataRetention: true,
      disallowPromptTraining: true,
    });
    assert.doesNotMatch(opts.body, /test@example|212-555/);
    return count === 1
      ? Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'OK' } }] })
      : new Response('private', { status: 403 });
  });
  const req = new Request('https://test/ask', { method: 'POST' });
  assert.equal((await reportRoute(req, {})).status, 503);
  assert.equal(count, 0);
  assert.equal(await gemini('fake', 'test@example.org 212-555-0123', {}), 'OK');
  await assert.rejects(gemini('fake', 'no route', {}));
  assert.equal(count, 2);
});
test('signed-in report question sends only server-bound aggregates', async (t) => {
  const urls = [];
  const env = {
    SUPABASE_URL: 'https://test.invalid',
    INDEX_STORAGE_KEY: 'fake',
    AI_GATEWAY_API_KEY: 'fake',
    ASK_LIMIT: { limit: async () => ({ success: true }) },
  };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    urls.push(url);
    if (url.endsWith('/user'))
      return Response.json({ id: 'private-user', email_confirmed_at: '2026-01-01' });
    if (url.endsWith('live-report.gz')) return Response.json({ ...data, updatedAt: 'rev1' });
    assert.doesNotMatch(opts.body, /private-user|Fish|Oil|injected/);
    assert.match(opts.body, /"timeline/);
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '22 postings' } }],
    });
  });
  const body = JSON.stringify({ question: 'How many?', facts: 'injected', revision: 'rev1' });
  const req = new Request('https://test/ask', {
    method: 'POST',
    headers: { Authorization: 'Bearer fake', 'Content-Length': String(body.length) },
    body,
  });
  const res = await reportRoute(req, env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).answer, '22 postings');
  assert.equal(urls.length, 3);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { copyStrip } from './copies.js';

test('links matching filings without presenting repeats as likes or unique people', () => {
  const title = 'Comment from J. Citizen';
  const rows = [title, 'Comment from Anonymous', 'Comment from Jo & <Lee>'].map((title, i) => ({
    id: 'D-' + i,
    title,
  }));
  const html = copyStrip({ title, copyCount: 3, alsoSubmitted: rows });
  assert.match(html, /3 more submissions/);
  assert.match(html, /Jo &amp; &lt;Lee&gt;/);
  assert.match(html, /href="\/comment\/D-2"/);
  assert.doesNotMatch(html, /D-0|D-1|likes|<Lee>/);
  assert.equal(copyStrip({ title }), '');
});

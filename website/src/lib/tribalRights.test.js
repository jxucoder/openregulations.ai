import test from 'node:test';
import assert from 'node:assert/strict';
import { analysis, docketId, filings } from './tribalRights.js';

const html = analysis('/search?type=comments&docket=' + docketId);
const rows = html.split('class="brief-list">')[1].split('</article>');

test('each selected filing links to its own comment and cited attachment pages', () => {
  assert.equal(new Set(filings.map(([id]) => id)).size, filings.length);
  assert.equal(rows.length - 1, filings.length);
  filings.forEach(([id, position, , , pages], index) => {
    const row = rows[index];
    assert.ok(row.includes('data-position="' + position + '"'));
    assert.ok(row.includes('https://www.regulations.gov/comment/' + docketId + '-' + id + '"'));
    assert.equal((row.match(/#page=/g) || []).length, pages.length);
    for (const page of pages) {
      assert.ok(
        row.includes(
          '/comments_attachments/' + docketId + '-' + id + '_attachment_1.pdf#page=' + page + '"',
        ),
      );
    }
  });
});

test('distinguishes the two proposals and separates procedural requests from opposition', () => {
  for (const suffix of ['0001', '0313', '0368'])
    assert.ok(html.includes('/document/' + docketId + '-' + suffix));
  const entry = (id) => filings.find(([key]) => key === id);
  assert.equal(entry('0175')[1], 2);
  assert.equal(entry('0252')[1], 1);
  assert.deepEqual(entry('0261')[4], [1, 2]);
  assert.deepEqual(entry('0308')[4], [5]);
});

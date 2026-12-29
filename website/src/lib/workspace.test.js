import test from 'node:test';
import assert from 'node:assert/strict';
import { channels, savedPage, sidebarItem } from './workspace.js';

test('five sections start closed without preloading docket links', () => {
  const html = channels();
  assert.equal(html.match(/<details/g).length, 5);
  for (const title of ['Starred', 'Trending', 'Recently active', 'Closing soon', 'Agencies'])
    assert.ok(html.includes(title));
  assert.doesNotMatch(html, / open|href=/);
});

test('starred pages contain ten dockets at a time and exclude saved comments', () => {
  const items = Array.from({length: 21}, (_, id) => ({id, type: 'dockets'}));
  items.push({id: 22, type: 'comments'});
  assert.equal(savedPage(items, 0).rows.length, 10);
  assert.equal(savedPage(items, 10).rows[0].id, 10);
  assert.equal(savedPage(items, 10).more, true);
  assert.deepEqual(savedPage(items, 20), {rows: [items[0]], more: false});
});

test('nested agencies start closed and docket labels escape source markup', () => {
  const group = sidebarItem({id:'EPA', amount:56}, 'agencies', '', String, String);
  assert.match(group, /data-agency="EPA">/);
  assert.doesNotMatch(group, / open/);
  const item = sidebarItem({id:'EPA-1', title:'Fish & <food>', mentions:12}, 'trending', 'EPA-1');
  assert.match(item, /aria-current="page"/);
  assert.match(item, /Fish &amp; &lt;food&gt;/);
  assert.match(item, /12 comments/);
});

import { widths } from './columns.js';
import { rememberDocket } from './workspace.js';

test('column widths preserve the center on small desktops and constrain both edges', () => {
  assert.deepEqual(widths(1400, [260, 360]), [260, 360]);
  assert.deepEqual(widths(961, [760, 810]), [281, 280]);
  assert.deepEqual(widths(1100, [0, 1200]), [200, 500]);
});

test('sidebar search selections stay unique and most recent first', () => {
  const first = {id: 'A', title: 'First'};
  const second = {id: 'B', title: 'Second'};
  assert.deepEqual(rememberDocket([first, second], second), [second, first]);
});

test('only Trending has a sort control, defaulting to comment count', () => {
  const html = channels();
  assert.equal(html.match(/<select/g).length, 1);
  assert.match(html, /Trending<\/summary><label class="trending-sort"/);
  assert.deepEqual([...html.matchAll(/<option value="(\w+)"/g)].map(m => m[1]),
    ['comments', 'latest', 'title']);
});

import { discoveryPage } from './workspace.js';
test('live discovery advances and retains the last good snapshot on failure', async () => {
  const options = { section: 'trending' };
  const live = id => async () => ({
    updatedAt: '2026-04-0' + id + 'T00:00:00Z', trending: [{id}], agencies: [], closing: [], recent: [],
  });
  for (const [fetcher, expected] of [[live(1), 1], [live(2), 2], [live(1), 2], [async () => ({}), 2]]) {
    const page = await discoveryPage(fetcher, options);
    assert.equal(page.rows[0].id, expected);
  }
});

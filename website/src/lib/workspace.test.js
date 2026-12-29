import test from 'node:test';
import assert from 'node:assert/strict';
import { channels } from './workspace.js';

test('the selected docket appears once inside its agency channel', () => {
  const selected = { agencyId: 'FDA', id: 'FDA-1', title: 'Fish & <food>' };
  const html = channels([selected, { ...selected, id: 'FDA-2' }], selected.id, selected);
  assert.equal(html.match(/<summary>FDA/g).length, 1);
  assert.equal(html.match(/docket=FDA-1/g).length, 1);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /Fish &amp; &lt;food&gt;/);
});

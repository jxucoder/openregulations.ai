import assert from 'node:assert/strict';
import test from 'node:test';
import { copyStrip, expandedGroups, templateLink } from './copies.js';

test('links matching filings without presenting repeats as likes or unique people', () => {
  const title = 'Comment from J. Citizen';
  const rows = [title, 'Comment from Anonymous', 'Comment from Jo & <Lee>'].map((title, i) => ({
    id: 'D-' + i,
    title,
  }));
  const html = copyStrip({ title, copyCount: 3, alsoSubmitted: rows });
  assert.match(html, /3 identical or nearly identical submissions/);
  assert.match(html, /Jo &amp; &lt;Lee&gt;/);
  assert.match(html, /href="\/comment\/D-2"/);
  assert.doesNotMatch(html, /D-0|D-1|likes|<Lee>/);
  assert.equal(copyStrip({ title }), '');
});

test('two independent lists link to top-level expansion', () => {
  const html = copyStrip({id:'D-1',copyCount:1368,templateCount:54,canExpand:true}, key => '/?expanded=' + key);
  assert.match(html, /1,368 identical or nearly identical submissions/);
  assert.match(html, /54 submissions with added text/);
  assert.equal(html.match(/class="copy-panel"/g).length, 2);
  assert.equal(html.match(/>Expand here<\/button>/g).length, 2);
  assert.equal(html.match(/>Show in top feed<\/a>/g).length, 2);
  assert.match(html, /expanded=copies:D-1/);
  assert.match(html, /expanded=added:D-1/);
  assert.doesNotMatch(html, /95%/);
  assert.deepEqual(expandedGroups('added:D-1,invalid,added:D-1,copies:D-1'), ['added:D-1','copies:D-1']);
});

test('template links identify the reference filing or disclose shared wording', () => {
  assert.match(templateLink({addition:'My point',templateId:'D-1'}), /href="\/comment\/D-1">\[Original template\]/);
  const shared = templateLink({addition:'My point',sharedText:'<b>common'});
  assert.match(shared, /Shared text/);
  assert.match(shared, /&lt;b&gt;common/);
  assert.doesNotMatch(shared, /Original template/);
  assert.equal(templateLink({}), '');
});

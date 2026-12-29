import test from 'node:test';
import assert from 'node:assert/strict';
import { byline, publicText } from './publicNames.js';
import { publicComment } from '../../worker/records.js';
import { preview } from '../../worker/passages.js';

test('individuals retain given names and one family initial in either order', () => {
  for (const title of ['Comment submitted by Jane Smith', 'Smith, Jane', 'Jane S.']) {
    assert.equal(byline({ title }), 'Jane S.');
  }
  assert.equal(byline({ firstName: '小明', lastName: '欧阳' }), '小明 欧');
  assert.equal(byline({ title: 'Comment from María del Río' }), 'María D.');
  assert.equal(byline({ title: 'John O’Connor Jr.' }), 'John O.');
  assert.equal(byline({ title: 'Anonymous public comment' }), 'Anonymous public comment');
  assert.equal(byline({ title: 'Standing Rock Sioux Tribe' }), 'Standing Rock Sioux Tribe');
  assert.equal(byline({ author: 'Jane Smith', organization: 'River Council' }), 'Jane S.');
});

test('comment responses, nested avatars, and search passages use abbreviated names', async () => {
  const record = { title: 'Smith, Jane', comment: 'Signed Jane Smith. Smithville.',
    alsoSubmitted: [{ title: 'Alex Baker' }] };
  const { passages } = await preview(record, { words: ['smith'], scope: 'comments' });
  assert.equal(passages[0].text, 'Signed Jane S. Smithville.');
  assert.equal(publicText(record, 'Jane Smithson'), 'Jane Smithson');
  assert.equal(publicComment(record).alsoSubmitted[0].title, 'Alex B.');
  assert.equal(record.title, 'Jane S.');
  assert.doesNotMatch(record.comment, /Jane Smith/);
});

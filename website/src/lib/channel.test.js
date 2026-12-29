import test from 'node:test';
import assert from 'node:assert/strict';
import { avatar, byline } from './thread.js';
import { excerpt } from './channel.js';
import { highlight } from './reading.js';

test('multipart filings keep their titles and share a monogram', () => {
  const first = byline({ title: 'Comment submitted by River Council (part 1 of 3)' });
  const last = byline({ title: 'Comment from River Council (part 3 of 3)' });
  assert.notEqual(first, last);
  assert.equal(avatar(first), avatar(last));
  assert.equal(avatar(first), avatar('River Council'));
});

test('channel excerpts preserve breaks, shorten long submissions and escape markup', () => {
  assert.equal(excerpt(' A &amp; B<br/>C '), 'A & B\nC');
  assert.equal(excerpt('one two three', 10), 'one two…');
  assert.equal(excerpt(null), '');
  assert.equal(highlight(excerpt('<img> Water'), 'water'), '&lt;img&gt; <mark>Water</mark>');
});

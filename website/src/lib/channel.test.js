import test from 'node:test';
import assert from 'node:assert/strict';
import { avatar, byline } from './thread.js';
import { excerpt, pageAnalysis, positionEvidence } from './channel.js';
import { highlight } from './reading.js';

test('multipart filings keep their titles and share an avatar', () => {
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

test('posting analysis groups only the current page and links each source', () => {
  const rows = ['A', 'B', 'C'].map((id, i) => ({
    id,
    title: '<author>',
    postedDate: i ? 'Tuesday' : 'Monday',
  }));
  const html = pageAnalysis(rows, (day) => day);
  assert.match(html, /Monday · 1/);
  assert.match(html, /Tuesday · 2/);
  assert.ok(!html.includes('<author>'));
  for (const row of rows) assert.ok(html.includes('/comment/' + row.id));
  assert.match(pageAnalysis([], String), /No matching messages/);
});

test('short submissions remain intact and long ones can be opened in full', () => {
  const text = 'body '.repeat(160).trim();
  assert.equal(excerpt(text), text);
  assert.ok(excerpt(text + text).endsWith('…'));
  assert.equal(excerpt(text + text, Infinity), text + text);
});

test('analysis links direct statements and separates repeated submissions from messages', () => {
  const html = pageAnalysis([
    { id: 'A', comment: 'I strongly support this rule. We oppose clause 2.', copyCount: 5 },
    { id: 'B', comment: 'I do not support this rule.' },
    { id: 'C', comment: 'I oppose this rule.', withdrawn: true },
  ], () => 'Today', 80);
  assert.match(html, /3 of 80 messages loaded/);
  assert.match(html, /5 additional matching submissions/);
  assert.match(html, /Support · 1/);
  assert.match(html, /Opposition · 1/);
  assert.match(html, /href="\/comment\/A".*I strongly support/);
});

test('avatars are stable, decorative and never expose names or contact external services', () => {
  assert.equal(avatar(' River Council '), avatar('river council'));
  assert.notEqual(avatar('River Council'), avatar('Forest Council'));
  assert.equal(avatar('Anonymous'), avatar('Public comment'));
  const html = avatar('<img src=x> Name');
  assert.match(html, /aria-hidden="true"/);
  assert.doesNotMatch(html, /Name|<img|https?:/);
});

test('avatar poses and tiles vary by filing ID independently of personal names', () => {
  assert.equal(avatar('Alex', 'A-1'), avatar('Jamie', 'A-1'));
  assert.notEqual(avatar('Alex', 'A-1'), avatar('Alex', 'A-2'));
  const silhouette = (id) => avatar('Alex', id).split('</g>')[1];
  const poses = new Set(Array.from({ length: 50 }, (_, i) => silhouette('A-' + i)));
  assert.ok(poses.size >= 10);
  for (const pose of poses) assert.match(pose, /color="#34495e"/);
  assert.doesNotMatch(avatar('River Council', 'A-1'), /<svg/);
});

test('anonymous public comments share a single speech bubble across filings', () => {
  const icon = avatar('Anonymous public comment', 'EPA-HQ-OW-2021-0791-0198');
  assert.equal(icon, avatar('Anonymous', 'A-1'));
  assert.equal(icon, avatar('Anonymous commenter', 'B-2'));
  assert.equal(icon.match(/<circle/g).length, 3);
  assert.notEqual(icon, avatar('Alex', 'EPA-HQ-OW-2021-0791-0198'));
});

test('position labels cite direct language and skip uncertain or partial evidence', () => {
  const evidence = comment => positionEvidence({id: 'R-1', comment});
  assert.match(evidence('We strongly oppose this proposal.'), /Opposes.*We strongly oppose this proposal.*\/comment\/R-1/);
  assert.match(evidence('I support the proposed rule.'), /Supports/);
  for (const text of ['No', 'Yes!', 'I support clean air.', 'I support this rule but oppose the timeline.', 'I oppose this proposal. I support the proposed rule.', 'See attached.'])
    assert.equal(evidence(text), '');
  assert.equal(positionEvidence({truncated: true, comment: 'I oppose the rule.'}), '');
});

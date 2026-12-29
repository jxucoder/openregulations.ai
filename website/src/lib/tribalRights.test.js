import test from 'node:test';
import assert from 'node:assert/strict';
import { analysis, bindAnalysis, docketId, filings } from './tribalRights.js';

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

test('thread filters reset pagination and display each matching filing once', () => {
  const options = ['-1', '0', '1', '2'].map((filter) => ({
    dataset: { filter },
    setAttribute(_, value) {
      this.pressed = value === 'true';
    },
  }));
  const items = filings.map(([, position]) => ({ dataset: { position: String(position) } }));
  const more = {
    setAttribute(_, value) {
      this.expanded = value;
    },
    getAttribute() {
      return this.expanded;
    },
  };
  const controls = {
    addEventListener(_, fn) {
      this.click = fn;
    },
    querySelectorAll() {
      return options;
    },
    querySelector() {
      return options.find((option) => option.pressed);
    },
    scrollIntoView() {},
  };
  bindAnalysis({
    querySelector(selector) {
      return selector === '[data-more]' ? more : controls;
    },
    querySelectorAll() {
      return items;
    },
  });
  const visible = () => items.filter((item) => !item.hidden);
  assert.equal(visible().length, 4);
  for (const option of options) {
    controls.click({ target: { closest: () => option } });
    const { filter } = option.dataset;
    const expected = items.filter((item) => filter === '-1' || item.dataset.position === filter);
    assert.deepEqual(visible(), expected.slice(0, 4));
    assert.equal(more.hidden, expected.length <= 4);
    if (!more.hidden) {
      more.onclick();
      assert.deepEqual(visible(), expected);
      more.onclick();
      assert.deepEqual(visible(), expected.slice(0, 4));
    }
  }
});

test('historical issue comparisons link original attachments and federal response pages', () => {
  const panel = html.split('class="issue-review"')[1].split('</section>')[0];
  for (const path of ['0303_attachment_1.pdf#page=1', '0184_attachment_1.docx',
    '0243_attachment_1.pdf#page=2', '0174_attachment_1.pdf#page=2',
    '0261_attachment_1.pdf#page=2', '0277_attachment_1.pdf#page=1'])
    assert.ok(panel.includes(docketId + '-' + path));
  for (const page of [3, 12, 13, 23, 24])
    assert.ok(panel.includes('2024-09427.pdf#page=' + page));
  assert.equal(panel.match(/class="agency-answer"/g).length, 4);
  assert.ok(panel.includes('Neither sample measures public opinion'));
});

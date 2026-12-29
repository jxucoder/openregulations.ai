import { esc, fmtNum } from './format.js';
import { byline, avatar } from './thread.js';

const url = (id) => '/comment/' + encodeURIComponent(id);

export function copyStrip(row) {
  if (!row.copyCount) return '';
  const names = new Set([byline(row).toLowerCase()]);
  const faces = [];
  for (const r of row.alsoSubmitted) {
    const name = byline(r);
    const key = name.toLowerCase();
    if (names.has(key) || key.includes('anonymous')) continue;
    names.add(key);
    faces.push(
      `<a href="${url(r.id)}" aria-label="${esc(name)} · ${esc(r.id)}" title="${esc(name)} · ${esc(r.id)}">${avatar(name)}</a>`,
    );
    if (faces.length === 5) break;
  }
  return `<div class="copies"><div class="copy-strip">
    <div class="faces">${faces.join('')}</div>
    <button type="button" data-copies aria-expanded="false">${fmtNum(row.copyCount)} more ${row.copyCount === 1 ? 'submission' : 'submissions'} with this text</button>
    </div><div class="copy-panel" hidden></div></div>`;
}

export function bindCopies(root, records, docket, date) {
  root.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-copies],[data-offset]');
    if (!button) return;
    const wrap = button.closest('.copies');
    const toggle = wrap.querySelector('[data-copies]');
    const panel = wrap.querySelector('.copy-panel');
    if (button === toggle) {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      if (panel.hidden || panel.childElementCount) return;
    }
    const id = wrap.closest('[data-message]').dataset.message;
    const offset = Number(button.dataset.offset || 0);
    panel.textContent = 'Loading submissions…';
    try {
      const data = await records({ type: 'comments', docket, group: 1, copies: id, offset });
      if (!data.rows.length) throw new Error();
      const end = offset + data.rows.length;
      panel.innerHTML = `<p>Same comment text. Files can vary. The earliest posting date appears first, with ties broken by comment ID.</p>
      ${data.rows.map((r) => `<a class="copy-link" href="${url(r.id)}">${avatar(byline(r))}<span>${esc(byline(r))} · #${esc(r.id.split('-').pop())}</span><time>${esc(date(r.postedDate))}</time></a>`).join('')}
      <div class="copy-pages">${offset ? `<button data-offset="${Math.max(0, offset - 20)}">Previous</button>` : ''}<span>${fmtNum(offset + 1)}–${fmtNum(end)} of ${fmtNum(data.total)}</span>${end < data.total ? `<button data-offset="${end}">Next</button>` : ''}</div>`;
      panel.scrollTop = 0;
    } catch {
      panel.innerHTML = `<button data-offset="${offset}">Retry loading submissions</button>`;
    }
  });
}

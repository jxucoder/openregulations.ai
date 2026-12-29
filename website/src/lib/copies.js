import { publicText } from './publicNames.js';
import { esc, fmtNum } from './format.js';
import { byline, avatar } from './thread.js';

const url = (id) => '/comment/' + encodeURIComponent(id);

export function expandedGroups(value = '') {
  return [...new Set(value.split(',').filter(key => /^(copies|added):[\w.-]+$/.test(key)))];
}

export function templateLink(row) {
  if (!row.addition || row.withdrawn) return '';
  if (row.templateId)
    return `<a class="template-source" href="${url(row.templateId)}">[Original template]</a>`;
  if (!row.sharedText) return '';
  return `<details class="template-source"><summary>[Shared text]</summary><p class="added-passage">${esc(row.sharedText)}</p></details>`;
}

export function copyStrip(row, expand) {
  return strip(row, 'copies', expand) + strip(row, 'added', expand);
}

function strip(row, kind, expand) {
  const template = kind === 'added';
  const count = template ? row.templateCount : row.copyCount;
  if (!count) return '';
  const preview = template ? row.templateSubmitted : row.alsoSubmitted;
  const noun = count === 1 ? 'submission' : 'submissions';
  const label = template ? `${noun} with added text` : `identical or nearly identical ${noun}`;
  const promote = expand && row.canExpand
    ? `<a class="promote-group" href="${esc(expand(kind + ':' + row.id))}" aria-label="Show in top feed · ${fmtNum(count)} ${label}">Show in top feed</a>`
    : '';
  const names = new Set([byline(row).toLowerCase()]);
  const faces = [];
  for (const r of preview || []) {
    const name = byline(r);
    const key = name.toLowerCase();
    if (names.has(key) || key.includes('anonymous')) continue;
    names.add(key);
    faces.push(
      `<a href="${url(r.id)}" aria-label="${esc(name)} · ${esc(r.id)}" title="${esc(name)} · ${esc(r.id)}">${avatar(name, r.id, r.organization)}</a>`,
    );
    if (faces.length === 5) break;
  }
  return `<div class="copies"><div class="copy-strip">
    <div class="faces">${faces.join('')}</div>
    <strong class="copy-count">${fmtNum(count)} ${label}</strong>
    <span class="copy-actions" role="group" aria-label="${fmtNum(count)} ${label}">
      <button type="button" data-copies="${kind}" aria-expanded="false">Expand here</button>${promote}
    </span>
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
      toggle.textContent = panel.hidden ? 'Expand here' : 'Collapse here';
      if (panel.hidden || panel.childElementCount) return;
    }
    const id = wrap.closest('[data-message]').dataset.message;
    const template = toggle.dataset.copies === 'added';
    const offset = Number(button.dataset.offset || 0);
    panel.textContent = 'Loading submissions…';
    try {
      const data = await records({ type: 'comments', docket, group: 1, copies: id, offset, similar: template ? 'template' : undefined });
      if (!data.rows.length) throw new Error();
      const end = offset + data.rows.length;
      const explanation = template ? '' :
        '<p>Same wording, allowing whitespace differences and up to 10 formatting or final-period edits. Earliest posting first. Attachments are excluded.</p>';
      panel.innerHTML = `${explanation}
      ${data.rows.map((r) => `<div class="copy-entry"><a class="copy-link" href="${url(r.id)}">${avatar(byline(r), r.id, r.organization)}<span>${esc(byline(r))} · #${esc(r.id.split('-').pop())}</span><time>${esc(date(r.postedDate))}</time></a>${template ? `<div class="added-passage">${esc(publicText(r, r.addition))}</div>${templateLink(r)}` : ''}</div>`).join('')}
      <div class="copy-pages">${offset ? `<button data-offset="${Math.max(0, offset - 20)}">Previous</button>` : ''}<span>${fmtNum(offset + 1)}–${fmtNum(end)} of ${fmtNum(data.total)}</span>${end < data.total ? `<button data-offset="${end}">Next</button>` : ''}</div>`;
      panel.scrollTop = 0;
    } catch {
      panel.innerHTML = `<button data-offset="${offset}">Retry loading submissions</button>`;
    }
  });
}

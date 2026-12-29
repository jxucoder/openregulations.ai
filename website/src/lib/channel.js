import { esc as e } from './format.js';
import { byline } from './thread.js';
import { highlight, readable } from './reading.js';

export function excerpt(comment, limit = 900) {
  const text = readable(comment)
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .trim();
  if (text.length <= limit) return text;
  return text.slice(0, limit).replace(/\s+\S*$/, '') + '…';
}

export function bindMessages(root, params, tools) {
  const { records, attachments, link, official, signal } = tools;
  const panel = root.querySelector('.reader-content');
  if (!panel.querySelector('.brief')) panel.innerHTML = pageAnalysis(tools.rows, tools.date);
  const term = params.scope === 'attachments' ? '' : params.q;
  const items = new Map(tools.rows.map((item) => [item.id, item]));
  const selected = root.querySelector('.selected-message');
  const buttons = root.querySelectorAll('[data-side]');
  const reader = root.querySelector('.reader');
  let active;
  const positions = { analysis: 0, message: 0 };
  function switchSide(mode) {
    positions[panel.hidden ? 'message' : 'analysis'] = reader.scrollTop;
    panel.hidden = mode !== 'analysis';
    selected.hidden = !panel.hidden;
    for (const button of buttons)
      button.setAttribute('aria-pressed', String(button.dataset.side === mode));
    reader.scrollTop = positions[mode];
  }
  for (const button of buttons) button.onclick = () => switchSide(button.dataset.side);
  function show(row, r) {
    const body = r.withdrawn ? 'Withdrawn' : excerpt(r.comment, Infinity);
    row.querySelector('.message-text').innerHTML = highlight(
      excerpt(body) || (r.files?.length ? 'See attached submission.' : 'No text available.'),
      term,
    );
    row.querySelector('.read-more').hidden = !(body.length > 900 || r.truncated);
    if (!r.withdrawn && r.files?.length) {
      const files = row.querySelector('.message-files');
      files.hidden = false;
      files.querySelector('span').textContent = r.files[0].title || 'Attachment';
      files.querySelector('small').textContent = [
        r.files[0].format?.toUpperCase(),
        r.files.length > 1 ? '+' + (r.files.length - 1) + ' more' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const id = target.dataset.message;
      records({ type: 'comments', id })
        .then((r) => {
          items.set(id, r);
          show(target, r);
        })
        .catch(() => {
          target.querySelector('.message-text').textContent = 'Open the submission to retry.';
        });
    }
  });
  function append(container, rows) {
    for (const item of rows) items.set(item.id, item);
    for (const row of container.querySelectorAll('[data-message]')) {
      const item = items.get(row.dataset.message);
      if (item.withdrawn || item.files || item.attachmentsUnavailable) show(row, item);
      else observer.observe(row);
    }
    if (container !== root && !panel.querySelector('.brief')) {
      const opened = [...panel.querySelectorAll('details')].map((el) => el.open);
      panel.innerHTML = pageAnalysis([...items.values()], tools.date);
      panel.querySelectorAll('details').forEach((el, i) => {
        el.open = !!opened[i];
      });
    }
  }
  append(root, tools.rows);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  root.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      active &&
      !selected.hidden &&
      !root.querySelector('dialog[open]')
    ) {
      switchSide('analysis');
      root.parentElement.querySelector('[data-tab="1"]').click();
      active.querySelector('.open-message').focus({ preventScroll: true });
    }
  });
  root.addEventListener('click', async (event) => {
    const row = event.target.closest('[data-message]');
    if (
      !row ||
      event.target.closest('a,details,[data-save],.copies') ||
      window.getSelection()?.toString()
    )
      return;
    active?.removeAttribute('aria-current');
    active = row;
    row.setAttribute('aria-current', 'true');
    const id = row.dataset.message;
    const url = e(row.querySelector('h3 a').getAttribute('href'));
    const actions = `<div class="reader-actions"><a href="${url}">Full record & notes</a>${link(official + '/comment/' + encodeURIComponent(id), 'Original')}</div>`;
    switchSide('message');
    reader.scrollTop = 0;
    if (window.matchMedia('(max-width:960px)').matches)
      root.parentElement.querySelector('[data-tab="2"]').click();
    let r = items.get(id);
    function paint(item) {
      if (active !== row) return;
      selected.innerHTML = `<h2>${e(byline(item))}</h2><small>${e(tools.date(item.postedDate))} · ${e(item.id)}</small>
       <p class="prose-text">${highlight(item.withdrawn ? 'Withdrawn' : excerpt(item.comment, Infinity) || 'No comment text available.', term)}</p>
       ${item.withdrawn ? '' : attachments(item)}${item.truncated ? '<p>Loading full comment…</p>' : ''}${actions}`;
    }
    paint(r);
    if (r.truncated || r.attachmentsUnavailable || !r.files) {
      try {
        r = await records({ type: 'comments', id });
        items.set(id, r);
        show(row, r);
        paint(r);
      } catch {
        if (active === row) selected.innerHTML = 'Could not load this submission.' + actions;
      }
    }
  });
  return append;
}

export function pageAnalysis(rows, date) {
  if (!rows.length) return '<p>No matching messages to analyze.</p>';
  const groups = new Map();
  for (const r of rows) {
    const day = date(r.postedDate) || 'Unknown date';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(r);
  }
  return `<h2>Posting activity</h2><p>${rows.length} loaded messages, grouped by first posting date. Positions have not been reviewed for this view.</p>
  ${[...groups]
    .map(
      ([
        day,
        items,
      ]) => `<details class="day-group"><summary>${e(day)} · ${items.length}<progress value="${items.length}" max="${rows.length}"></progress></summary>
    ${items.map((r) => `<a href="/comment/${encodeURIComponent(r.id)}">${e(byline(r))} · ${e(r.id)}</a>`).join('')}</details>`,
    )
    .join('')}`;
}

import { esc as e } from './format.js';
import { byline } from './thread.js';
import { highlight, readable } from './reading.js';

export function excerpt(comment, limit = 300) {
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
  const queue = [];
  const requests = new Map();
  let active,
    running = 0;
  const load = (id) => {
    if (!requests.has(id))
      requests.set(
        id,
        records({ type: 'comments', id }).catch((error) => {
          requests.delete(id);
          throw error;
        }),
      );
    return requests.get(id);
  };
  async function pump() {
    if (signal.aborted || running >= 3 || !queue.length) return;
    const row = queue.shift();
    const preview = row.querySelector('.message-text');
    running++;
    try {
      const r = await load(row.dataset.message);
      const body = r.withdrawn ? 'Withdrawn' : excerpt(r.comment);
      preview.innerHTML = highlight(
        body || (r.files?.length ? 'See attached submission.' : 'No text available.'),
        term,
      );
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
    } catch {
      preview.textContent = 'Open the submission to retry.';
    } finally {
      running--;
      pump();
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        queue.push(entry.target);
        pump();
      }
    },
    { rootMargin: '120px' },
  );
  for (const row of root.querySelectorAll('[data-message]')) observer.observe(row);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  function close() {
    if (!active) return;
    active.removeAttribute('aria-current');
    active.querySelector('.open-message').setAttribute('aria-expanded', 'false');
    active.querySelector('.full-message')?.remove();
    active.querySelector('.open-message').focus({ preventScroll: true });
    active = null;
  }
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  root.addEventListener('click', async (event) => {
    const row = event.target.closest('[data-message]');
    if (
      !row ||
      event.target.closest('a,details,[data-save],.full-message,.copies') ||
      window.getSelection()?.toString()
    )
      return;
    if (row === active) {
      close();
      return;
    }
    close();
    active = row;
    row.setAttribute('aria-current', 'true');
    const button = row.querySelector('.open-message');
    button.setAttribute('aria-expanded', 'true');
    button.focus({ preventScroll: true });
    const content = document.createElement('div');
    content.className = 'full-message';
    row.querySelector('.message-files').after(content);
    const id = row.dataset.message;
    const url = e(row.querySelector('h3 a').getAttribute('href'));
    const actions = `<div class="reader-actions"><a href="${url}">Full record & notes</a>${link(official + '/comment/' + encodeURIComponent(id), 'Original')}</div>`;
    content.innerHTML = 'Loading submission…' + actions;
    try {
      const r = await load(id);
      if (!content.isConnected) return;
      const body = r.withdrawn ? 'Withdrawn' : excerpt(r.comment, Infinity);
      content.innerHTML = `<p class="prose-text">${highlight(body || 'No comment text available.', term)}</p>${r.withdrawn ? '' : attachments(r)}${actions}`;
    } catch {
      content.innerHTML = 'Could not load this submission.' + actions;
    }
  });
}

export function pageAnalysis(rows, date) {
  if (!rows.length) return '<p>No matching messages to analyze.</p>';
  const groups = new Map();
  for (const r of rows) {
    const day = date(r.postedDate) || 'Unknown date';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(r);
  }
  return `<h2>Posting activity</h2><p>${rows.length} messages on this page, grouped by first posting date. Positions have not been reviewed for this view.</p>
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

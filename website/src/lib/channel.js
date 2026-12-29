import { esc as e } from './format.js';
import { avatar, byline } from './thread.js';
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
  const pane = root.querySelector('.reader');
  const content = pane.querySelector('.reader-content');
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
    pane.hidden = true;
    active.querySelector('.open-message').focus({ preventScroll: true });
    active = null;
  }
  pane.querySelector('button').onclick = close;
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  root.addEventListener('click', async (event) => {
    const row = event.target.closest('[data-message]');
    if (!row || event.target.closest('a,details,[data-save]') || window.getSelection()?.toString())
      return;
    active?.removeAttribute('aria-current');
    active = row;
    row.setAttribute('aria-current', 'true');
    pane.hidden = false;
    pane.scrollTop = 0;
    pane.querySelector('button').focus({ preventScroll: true });
    const id = row.dataset.message;
    const url = e(row.querySelector('h3 a').getAttribute('href'));
    const actions = `<div class="reader-actions"><a href="${url}">Full record & notes</a>${link(official + '/comment/' + encodeURIComponent(id), 'Original')}</div>`;
    content.innerHTML = 'Loading submission…' + actions;
    try {
      const r = await load(id);
      if (active !== row) return;
      const name = byline(r);
      const body = r.withdrawn
        ? 'Withdrawn'
        : readable(r.comment)
            .replace(/<br\s*\/?\s*>/gi, '\n')
            .trim();
      content.innerHTML = `<div class="byline">${avatar(name)}<strong>${e(name)}</strong></div><small>${e(id)}</small>
      <p class="prose-text">${highlight(body || 'No comment text available.', term)}</p>
      ${r.withdrawn ? '' : attachments(r)}${actions}`;
    } catch {
      if (active === row) content.innerHTML = 'Could not load this submission.' + actions;
    }
  });
}

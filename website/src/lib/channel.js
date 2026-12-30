import { removalLink } from './removal.js';
import { publicText } from './publicNames.js';
import { esc as e, fmtNum } from './format.js';
import { byline } from './thread.js';
import { highlight, readable } from './reading.js';

export function excerpt(comment, limit = 900) {
  const text = readable(comment)
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .trim();
  if (text.length <= limit) return text;
  return text.slice(0, limit).replace(/\s+\S*$/, '') + '…';
}

// Show evidence for an explicit statement, never a vote or author attribute.
export function positionEvidence(row) {
  if (row.withdrawn || row.truncated || !row.comment) return '';
  const text = publicText(row, excerpt(row.comment, Infinity));
  if (/\b(?:but|however|except|unless|although|provided that|only if|conditionally|in part|on condition|do not|don't|not support|not oppose)\b/i.test(text)) return '';
  const match = text.match(/(?:^|[.!?]\s+)(?:I|we)\s+(?:(?:write|am writing|are writing)\s+to\s+)?(?:(?:strongly|fully|firmly)\s+)?(support|oppose)\s+(?:this|the|(?:the )?[A-Z]{2,8}['’]s)\s+(?:proposed rule(?:making)?|proposal|rule changes|proposed changes|rulemaking|rule|proposed regulation)(?=[.!?,\s]|$)[^.!?\n]*[.!?]?/i);
  if (!match) return '';
  const support = match[1].toLowerCase() === 'support';
  if (support ? /\b(oppos\w*|against|reject\w*)\b/i.test(text) : /\b(support\w*|favor\w*)\b/i.test(text)) return '';
  const quote = match[0].replace(/^[.!?]\s+/, '');
  if (/\b(?:to|for|of|that)\s+(?:delay|withdraw|rescind|repeal|reject|block)\b/i.test(quote)) return '';
  return `<details class="position-evidence"><summary>${support ? 'Supports' : 'Opposes'} · See text</summary><blockquote>${e(quote)} <a href="/comment/${encodeURIComponent(row.id)}">Full comment ↗</a></blockquote></details>`;
}

export function bindMessages(root, params, tools) {
  const { records, attachments, link, official, signal } = tools;
  const panel = root.querySelector('.reader-content');
  const review = panel.querySelector('.page-review') || panel;
  if (!review.querySelector('.brief')) review.innerHTML = pageAnalysis(tools.rows, tools.date, tools.total);
  const term = params.scope === 'attachments' ? '' : params.q;
  const items = new Map(tools.rows.map((item) => [item.id, item]));
  const selected = root.querySelector('.selected-message');
  const buttons = root.querySelectorAll('[data-side]');
  const reader = root.querySelector('.reader');
  let active, activeId;
  const positions = { analysis: 0, message: 0 };
  function switchSide(mode) {
    positions[panel.hidden ? 'message' : 'analysis'] = reader.scrollTop;
    panel.hidden = mode !== 'analysis';
    selected.hidden = !panel.hidden;
    for (const button of buttons)
      button.setAttribute('aria-pressed', String(button.dataset.side === mode));
    reader.scrollTop = positions[mode];
    tools.selectMessage(mode === 'message' ? activeId : undefined);
  }
  for (const button of buttons) button.onclick = () => switchSide(button.dataset.side);
  function show(row, r) {
    const body = r.withdrawn ? 'Withdrawn' : publicText(r, r.addition || excerpt(r.comment, Infinity));
    const evidence = row.querySelector('.message-evidence');
    if (!r.addition && !evidence.hasChildNodes()) evidence.innerHTML = positionEvidence(r);
    const toggle = row.querySelector('.read-more');
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    row.querySelector('.message-text').innerHTML = highlight(
      (expanded ? body : excerpt(body)) || (r.files?.length ? 'See attached submission.' : 'No text available.'),
      term,
    );
    toggle.hidden = !(body.length > 900 || r.truncated);
    toggle.textContent = expanded ? 'Show less' : 'Read more';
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
  async function fullRecord(id) {
    const record = await records({ type: 'comments', id });
    const item = { ...items.get(id), ...record, truncated: false };
    if (items.has(id)) items.set(id, item);
    return item;
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const id = target.dataset.message;
      fullRecord(id)
        .then((r) => show(target, r))
        .catch(() => {
          target.querySelector('.message-text').textContent = 'Open the submission to retry.';
        });
    }
  });
  function append(container, rows) {
    for (const item of rows) items.set(item.id, item);
    for (const row of container.querySelectorAll('[data-message]')) {
      if (row.dataset.message === activeId) { active = row; row.setAttribute('aria-current', 'true'); }
      const item = items.get(row.dataset.message);
      if (item.withdrawn || item.files || item.attachmentsUnavailable) show(row, item);
      else observer.observe(row);
    }
    if (container !== root && !panel.querySelector('.brief')) {
      const opened = new Set([...review.querySelectorAll('details[open]')].map((el) => el.dataset.group));
      review.innerHTML = pageAnalysis([...items.values()], tools.date, tools.total);
      review.querySelectorAll('details').forEach((el) => {
        el.open = opened.has(el.dataset.group);
      });
    }
  }
  append(root, tools.rows);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  root.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      activeId &&
      !selected.hidden &&
      !root.querySelector('dialog[open]')
    ) {
      switchSide('analysis');
      root.parentElement.querySelector('[data-tab="1"]').click();
      active?.querySelector('.open-message').focus({ preventScroll: true });
    }
  });
  root.addEventListener('click', async (event) => {
    const anchor = event.target.closest('a[href]');
    const comment = anchor?.origin === location.origin && anchor.pathname.match(/^\/comment\/([\w.-]+)$/);
    if (comment && !event.defaultPrevented && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      openMessage(comment[1]);
      return;
    }
    const row = event.target.closest('[data-message]');
    if (!row || event.target.closest('a,details,[data-save],.copies')) return;
    const toggle = event.target.closest('.read-more');
    if (toggle) {
      const id = row.dataset.message;
      const expand = toggle.getAttribute('aria-expanded') !== 'true';
      let item = items.get(id);
      if (expand && item.truncated) {
        toggle.disabled = true;
        toggle.textContent = 'Loading…';
        try {
          item = await fullRecord(id);
        } catch {
          toggle.textContent = 'Could not load · Retry';
          return;
        } finally {
          toggle.disabled = false;
        }
      }
      toggle.setAttribute('aria-expanded', String(expand));
      show(row, item);
      if (!expand) toggle.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (window.getSelection()?.toString()) return;
    openMessage(row.dataset.message);
  });
  async function openMessage(id) {
    active?.removeAttribute('aria-current');
    activeId = id;
    active = root.querySelector(`[data-message="${CSS.escape(id)}"]`);
    active?.setAttribute('aria-current', 'true');
    switchSide('message');
    reader.scrollTop = 0;
    if (window.matchMedia('(max-width:960px)').matches)
      root.parentElement.querySelector('[data-tab="2"]').click();
    const actions = `<div class="reader-actions">${link(official + '/comment/' + encodeURIComponent(id), 'Original')}${removalLink(id)}</div>`;
    let item = items.get(id);
    if (!item || item.truncated || item.attachmentsUnavailable || !item.files) {
      selected.innerHTML = '<p>Loading comment…</p>';
      try {
        item = await fullRecord(id);
        if (signal.aborted || activeId !== id) return;
        if (active) show(active, item);
      } catch {
        if (activeId === id) selected.innerHTML = '<p>Could not load this submission. <button data-retry>Retry</button></p>' + actions;
        return;
      }
    }
    selected.innerHTML = `<div class="byline"><h2>${e(byline(item))}</h2>${tools.mark('comments', id)}</div>
      <small>${e(tools.date(item.postedDate))} · ${e(id)}</small>
      ${tools.passages(id, params, true)}
      <p class="prose-text">${highlight(item.withdrawn ? 'Withdrawn' : publicText(item, excerpt(item.comment, Infinity)) || 'No comment text available.', term)}</p>
      ${item.withdrawn ? '' : attachments(item)}${actions}${item.withdrawn ? '' : tools.noteForm(id)}`;
    if (!item.withdrawn) tools.bindNotes(selected, item);
  }
  if (tools.message) openMessage(tools.message);
  return append;
}

function statements(rows) {
  const buckets = { Support: [], Opposition: [] };
  for (const row of rows) {
    if (row.withdrawn || !row.comment) continue;
    const text = publicText(row, readable(row.comment));
    const found = new Set();
    for (const match of text.matchAll(/(?:^|(?<=[.!?\n]))[ \t]*((?:I|we)\s+(?:(?:strongly|fully|firmly)\s+)?(support|oppose)\s+[^.!?\n]+[.!?]?)/gi)) {
      const label = match[2].toLowerCase() === 'support' ? 'Support' : 'Opposition';
      if (found.has(label)) continue;
      found.add(label);
      buckets[label].push(`<a href="/comment/${encodeURIComponent(row.id)}"><strong>${e(byline(row))}</strong><br>${e(excerpt(match[1], 220))}</a>`);
    }
  }
  return Object.entries(buckets).map(([label, links]) =>
    `<details class="day-group" data-group="${label}"><summary>${label} · ${fmtNum(links.length)}</summary>${links.join('') || '<p>No matching phrases found.</p>'}</details>`
  ).join('');
}

export function pageAnalysis(rows, date, total = rows.length) {
  if (!rows.length) return '<p>No matching messages to analyze.</p>';
  const groups = new Map();
  for (const r of rows) {
    const day = date(r.postedDate) || 'Unknown date';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(r);
  }
  const copies = rows.reduce((n, row) => n + (row.copyCount || 0) + (row.templateCount || 0), 0);
  return `<h2>Comment analysis</h2>
  <p>${fmtNum(rows.length)} of ${fmtNum(total)} messages loaded${copies ? ' · ' + fmtNum(copies) + ' additional matching submissions' : ''}</p>
  <h3>Explicit statements</h3>
  <p>Matches phrases like “I support” and “we oppose” in loaded text. These can refer to individual provisions. Counts exclude attachments and are not votes.</p>
  ${statements(rows)}
  <h2>Posting activity</h2><p>Grouped by first posting date.</p>
  ${[...groups]
    .map(
      ([
        day,
        items,
      ]) => `<details class="day-group" data-group="date-${e(day)}"><summary>${e(day)} · ${items.length}<progress value="${items.length}" max="${rows.length}"></progress></summary>
    ${items.map((r) => `<a href="/comment/${encodeURIComponent(r.id)}">${e(byline(r))} · ${e(r.id)}</a>`).join('')}</details>`,
    )
    .join('')}`;
}

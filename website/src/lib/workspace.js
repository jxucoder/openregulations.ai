import { esc as e } from './format.js';
import { readable } from './reading.js';

const sections = [
  ['starred', 'Starred'],
  ['trending', 'Trending'],
  ['recent', 'Recently active'],
  ['closing', 'Closing soon'],
  ['agencies', 'Agencies'],
];



export function channels() {
  const sort = `<label class="trending-sort">Sort by
    <select aria-label="Sort trending dockets">
      <option value="comments">Most comments</option>
      <option value="latest">Latest activity</option>
      <option value="title">Title A–Z</option>
    </select>
  </label>`;
  return sections.map(([key, name]) =>
    `<details data-section="${key}"><summary>${name}</summary>${key === 'trending' ? sort : ''}</details>`
  ).join('');
}

export function savedPage(saved, offset) {
  const items = Object.values(saved).filter((r) => r.type === 'dockets').reverse();
  return { rows: items.slice(offset, offset + 10), more: items.length > offset + 10 };
}

export function sidebarItem(row, section, current, agency, date, sort) {
  const { id, title } = row;
  if (section === 'agencies') {
    return `<details data-section="agency" data-agency="${e(id)}">
      <summary title="${e(agency(id))}">${e(id)}<small>${row.amount.toLocaleString()}</small></summary></details>`;
  }
  const info = sort === 'latest' ? date(row.posted)
    : section === 'trending' ? `${row.mentions.toLocaleString()} ${row.mentions === 1 ? 'comment' : 'comments'}`
    : section === 'recent' ? date(row.posted)
    : section === 'closing' ? 'Due ' + date(row.deadline) : '';
  const name = readable(title || id);
  return `<a href="/search?type=comments&docket=${encodeURIComponent(id)}" title="${e(name)}"${id === current ? ' aria-current="page"' : ''}><span>#</span><div>${e(name)}<small>${e([id, info].filter(Boolean).join(' · '))}</small></div></a>`;
}

const historyKey = 'openregulations.docketResults.v1';
let selected = [];
try {
  const stored = JSON.parse(sessionStorage.getItem(historyKey));
  if (Array.isArray(stored)) selected = stored.filter(r => typeof r?.id === 'string' && typeof r.title === 'string');
} catch { /* Fall back to memory. */ }

export function rememberDocket(rows, { id, title }) {
  return [{ id, title: title || id }, ...rows.filter(row => row.id !== id)];
}

function bindSearch(root, list, current, records) {
  const input = root.querySelector('.docket-search input');
  const matches = document.createElement('div');
  matches.className = 'docket-matches';
  matches.setAttribute('aria-live', 'polite');
  const history = document.createElement('details');
  history.className = 'docket-history';
  list.prepend(matches, history);
  function persist() {
    try { sessionStorage.setItem(historyKey, JSON.stringify(selected)); } catch { /* In memory only. */ }
  }
  let visible = 10;
  function drawHistory() {
    history.hidden = !selected.length;
    history.innerHTML = `<summary>Search results<small>${selected.length}</small></summary>
      ${selected.slice(0, visible).map(row => sidebarItem(row, 'results', current)).join('')}
      ${visible < selected.length ? '<button class="sidebar-more" data-next>Show more</button>' : ''}
      <button class="sidebar-more" data-clear>Clear results</button>`;
  }
  drawHistory();
  history.open = selected.some(row => row.id === current);
  history.onclick = (event) => {
    if (event.target.hasAttribute('data-clear')) {
      selected = [];
      persist();
      history.open = false;
    } else if (event.target.hasAttribute('data-next')) visible += 10;
    else return;
    drawHistory();
  };
  let timer, version = 0;
  function search() {
    clearTimeout(timer);
    const token = ++version;
    const q = input.value.trim();
    matches.replaceChildren();
    if (!q) return;
    matches.innerHTML = '<p>Searching…</p>';
    let page = 1, rows = [], limit = 10, more = true;
    async function show() {
      if (!input.isConnected || version !== token) return;
      try {
        if (limit > rows.length && more) {
          const data = await records({ type: 'dockets', q, page });
          if (!input.isConnected || version !== token) return;
          rows.push(...data.rows);
          more = page++ < data.pages;
        }
        matches.innerHTML = rows.length
          ? rows.slice(0, limit).map(row => sidebarItem(row, 'match', current)).join('')
          : '<p>No matching dockets.</p>';
        if (more || rows.length > limit)
          matches.insertAdjacentHTML('beforeend', '<button class="sidebar-more">Show more</button>');
        matches.onclick = event => {
          const a = event.target.closest('a');
          if (a) {
            const id = new URL(a.href).searchParams.get('docket');
            selected = rememberDocket(selected, rows.find(row => row.id === id));
            persist();
          } else if (event.target.matches('button')) {
            event.target.disabled = true;
            limit += 10;
            show();
          }
        };
      } catch {
        if (token !== version) return;
        matches.innerHTML = '<button class="sidebar-more">Could not load · Retry</button>';
        matches.onclick = show;
      }
    }
    timer = setTimeout(show, 220);
  }
  input.oninput = search;
  input.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      matches.querySelector('a')?.click();
    }
    if (event.key === 'ArrowDown' && matches.querySelector('a')) {
      event.preventDefault();
      matches.querySelector('a').focus();
    }
  };
}

export function bindDockets(root, id, { records, agency, date, link, official, saved, signal, preference, saveLayout }) {
  const list = root.querySelector('.docket-list');
  const heading = root.querySelector('.docket-summary');
  const dialog = root.querySelector('.docket-dialog');
  list.innerHTML = channels();
  bindSearch(root, list, id, records);
  const order = list.querySelector('.trending-sort select');
  const stored = preference('trending');
  let trendingOrder = ['comments', 'latest', 'title'].includes(stored) ? stored : 'comments';
  order.value = trendingOrder;
  order.onchange = () => {
    trendingOrder = order.value;
    saveLayout('trending', trendingOrder);
    const group = order.closest('details');
    group.querySelectorAll(':scope > a, :scope > button, :scope > p').forEach(el => el.remove());
    delete group.dataset.offset;
    load(group);
  };
  async function load(group) {
    if (group.hasAttribute('aria-busy')) return;
    const { section, agency: code } = group.dataset;
    const offset = Number(group.dataset.offset || 0);
    const sort = section === 'trending' ? trendingOrder : undefined;
    if (sort) order.disabled = true;
    group.setAttribute('aria-busy', 'true');
    let button = group.querySelector(':scope > button');
    if (!button) {
      button = document.createElement('button');
      button.className = 'sidebar-more';
      group.append(button);
    }
    button.disabled = true;
    button.textContent = 'Loading…';
    try {
      const data = section === 'starred' ? savedPage(saved(), offset)
        : import.meta.env?.PROD
          ? await discoveryPage(records, { section, offset, agency: code, sort })
          : await records({ type: 'dockets', section, offset, agency: code, sort });
      if (!Array.isArray(data.rows) || typeof data.more !== 'boolean') throw new Error();
      if (['trending', 'recent'].includes(section) && !offset && data.asOf) {
        button.insertAdjacentHTML('beforebegin', `<p>${section === 'trending' ? '7 days ending' : 'As of'} ${e(date(data.asOf))}</p>`);
      }
      for (const row of data.rows)
        button.insertAdjacentHTML('beforebegin', sidebarItem(row, section, id, agency, date, sort));
      if (!offset && !data.rows.length)
        button.insertAdjacentHTML('beforebegin', `<p>${section === 'starred' ? 'Bookmark a docket to see it here.' : 'No matching dockets.'}</p>`);
      group.dataset.offset = offset + data.rows.length;
      if (data.more) button.textContent = 'Show more';
      else button.remove();
    } catch {
      button.textContent = 'Could not load · Retry';
    } finally {
      button.disabled = false;
      if (sort) order.disabled = false;
      group.removeAttribute('aria-busy');
    }
  }
  list.addEventListener('toggle', ({ target }) => {
    if (target.dataset.section && target.open && !target.hasAttribute('data-offset')) load(target);
  }, true);
  list.onclick = (event) => {
    const button = event.target.closest('[data-section] > .sidebar-more');
    if (button) load(button.parentElement);
  };
  root.addEventListener('saved-change', () => {
    const group = list.querySelector('[data-section="starred"]');
    group.replaceChildren(group.querySelector('summary'));
    delete group.dataset.offset;
    if (group.open) load(group);
  });
  // Refresh long-lived tabs without disturbing the selected docket or reading pane.
  if (import.meta.env?.PROD) {
    const refresh = async () => {
      if (document.hidden || !list.isConnected) return;
      const groups = [...list.querySelectorAll(':scope > details[data-offset]')]
        .filter(g => ['trending','recent','closing','agencies'].includes(g.dataset.section));
      if (!groups.length) return;
      const before = discovery?.updatedAt;
      const current = await loadSnapshot(records).catch(() => null);
      if (!current?.updatedAt || before === current.updatedAt || signal.aborted) return;
      for (const group of groups) {
        if (group.hasAttribute('aria-busy')) continue;
        const count = +group.dataset.offset;
        group.querySelectorAll(':scope > a,:scope > p,:scope > button,:scope > details').forEach(el => el.remove());
        delete group.dataset.offset;
        if (group.open) {
          do { await load(group); }
          while (group.dataset.offset && +group.dataset.offset < count && group.querySelector(':scope > button:not([disabled])')?.textContent === 'Show more');
        }
      }
    };
    const timer = setInterval(refresh, 15 * 60 * 1000);
    signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    document.addEventListener('visibilitychange', refresh, { signal });
  }
  if (!id) return;
  heading.onclick = () => dialog.showModal();
  dialog.onclick = (event) => {
    if (event.target === dialog) dialog.close();
  };
  const body = dialog.querySelector('.docket-body');
  const url = '/docket/' + encodeURIComponent(id);
  records({ type: 'dockets', id })
    .then((r) => {
      const title = readable(r.title || id);
      const meta = [
        r.agencyId,
        r.docketType,
        r.modifyDate ? 'Updated ' + date(r.modifyDate) : '',
      ].filter(Boolean);
      heading.innerHTML = `<strong>${e(title)} ⌄</strong><small>${e([id, ...meta.slice(1)].join(' · '))}</small>`;
      const info = [
        ['Agency', agency(r.agencyId)],
        ['Docket', id],
        ['Type', r.docketType],
        ['RIN', r.rin],
        ['Updated', date(r.modifyDate)],
      ];
      body.innerHTML = `<h2>${e(title)}</h2><dl>${info
        .filter(([, v]) => v)
        .map(([k, v]) => `<dt>${k}</dt><dd>${e(v)}</dd>`)
        .join('')}</dl>
    ${r.dkAbstract ? `<p class="prose-text">${e(readable(r.dkAbstract))}</p>` : ''}
    <div class="reader-actions"><a href="${url}">View full docket</a>${link(official + url, 'Regulations.gov')}</div>`;
    })
    .catch(() => {
      body.innerHTML = `<a href="${url}">View docket ${e(id)}</a>`;
    });
}

// The hosted search index supports agency filters. The dated discovery rankings
// are exported separately so opening a section never scans millions of filings.
let discovery;
export async function loadSnapshot(records) {
  try {
    const data = await records({ type: 'dockets', section: 'discovery' });
    if (!data.updatedAt || !['agencies', 'recent', 'trending', 'closing'].every(k => Array.isArray(data[k])))
      throw new Error('Invalid discovery data');
    if (!discovery?.updatedAt || Date.parse(data.updatedAt) > Date.parse(discovery.updatedAt)) discovery = data;
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (!discovery) {
      const response = await fetch('/discovery.json');
      if (!response.ok) throw new Error('Discovery unavailable');
      discovery ??= await response.json();
    }
  }
  return discovery;
}
export async function discoveryPage(records, { section, agency, offset = 0, sort }) {
  if (section === 'agency') {
    const page = Math.floor(offset / 25) + 1;
    const data = await records({ type: 'dockets', agency, page });
    const rows = data.rows.slice(offset % 25, offset % 25 + 10);
    if (rows.length < 10 && data.pages > page) {
      const next = await records({ type: 'dockets', agency, page: page + 1 });
      rows.push(...next.rows.slice(0, 10 - rows.length));
    }
    return { rows, more: offset + rows.length < Math.min(data.total, 500) };
  }
  const snapshot = await loadSnapshot(records);
  let rows = [...snapshot[section]];
  if (section === 'trending') {
    if (sort === 'title') rows.sort((a,b) => (a.title || a.id).localeCompare(b.title || b.id));
    if (sort === 'latest') rows.sort((a,b) => b.posted.localeCompare(a.posted));
  }
  if (section === 'closing') rows = rows.filter(row => Date.parse(row.deadline) > Date.now());
  return { rows: rows.slice(offset, offset + 10), more: rows.length > offset + 10, asOf: snapshot.asOf };
}

import { live, daily } from './lib/reports.js';
import { bindProfile, defaults, profile } from './lib/profile.js';
import { publicText } from './lib/publicNames.js';
import { accountButton, accountRecords, accountStatus, saveRecord, signedIn, startAccount, preference, saveLayout } from './lib/account.js';
import { bindColumns } from './lib/columns.js';
import { continueDocket } from './lib/batches.js';
import { bindDockets } from './lib/workspace.js';
import { copyStrip, bindCopies, expandedGroups, templateLink } from './lib/copies.js';
import { bindMessages } from './lib/channel.js';
import { avatar, byline } from './lib/thread.js';
import '@fontsource-variable/public-sans';
import './styles/portal.css';
import './styles/channel.css';
import {
  Search,
  ArrowUpRight,
  FileText,
  MessageSquare,
  Paperclip,
  FolderOpen,
  ChevronRight,
  Bookmark,
  Download,
  ArrowRight,
  ChevronLeft,
  SlidersHorizontal,
  X,
  Trees,
  Leaf,
  Wheat,
  HeartPulse,
  Plane,
  Fuel,
  Truck,
  Waves,
  Radio,
  GraduationCap,
  Landmark,
  createElement,
} from 'lucide';
import { esc as e, fmtNum as num } from './lib/format';
import { highlight, readable, notesCSV } from './lib/reading.js';
import { docketId as tribalRightsId, analysis, bindAnalysis } from './lib/tribalRights.js';
import { removalLink, removalPage, bindRemoval } from './lib/removal.js';
import './styles/removal.css';
import agencies from './lib/agencies.json';

const API = import.meta.env.VITE_WORKER_URL || 'https://openregulations-api.jxucoder.workers.dev';
const OFFICIAL = 'https://www.regulations.gov';
const kinds = { dockets: FolderOpen, documents: FileText, comments: MessageSquare };
const titles = { dockets: 'Dockets', documents: 'Documents', comments: 'Comments' };
const icon = (node, size = 18) =>
  createElement(node, { width: size, height: size, 'aria-hidden': 'true', 'stroke-width': 1.9 })
    .outerHTML;
const link = (url, label) =>
  `<a href="${e(url)}" target="_blank" rel="noreferrer">${e(label)} ${icon(ArrowUpRight, 16)}</a>`;
const singular = (type) => type.slice(0, -1);
const detail = (type, id) => '/' + singular(type) + '/' + encodeURIComponent(id);
const agency = (id) => (Object.hasOwn(agencies, id) ? agencies[id].trim() : id);
const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const date = (value) => (value && !isNaN(Date.parse(value)) ? fmt.format(new Date(value)) : '');
function day(offset = 0) {
  const now = new Date();
  now.setUTCDate(now.getUTCDate() + offset);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(now);
}
function query(values) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v != null && v !== '') p.set(k, v);
  return p.toString();
}
const search = (values) => '/search?' + query(values);
const due = (n) => ({ type: 'documents', dueFrom: day(), dueTo: day(n - 1), sort: 'due' });
const recent = (n) => ({ type: 'documents', after: day(1 - n), before: day() });
const main = document.querySelector('#app');
const savedKey = 'openregulations.saved.v1';
let savedCache;
window.addEventListener('storage', (event) => {
  if (event.key === savedKey || event.key === null) savedCache = null;
});
async function writeSaved(items, key) {
  if (signedIn()) return saveRecord(key, items[key]);
  const value = JSON.stringify(items);
  if (value !== localStorage.getItem(savedKey)) localStorage.setItem(savedKey, value);
  savedCache = items;
}
function saved() {
  if (signedIn()) return accountRecords();
  try {
    return (savedCache ??= JSON.parse(localStorage.getItem(savedKey) || '{}'));
  } catch {
    return {};
  }
}
function mark(type, id) {
  const on = !!saved()[detail(type, id)];
  return `<button class="mark" aria-label="${on ? 'Remove saved record' : 'Save record'}" title="${on ? 'Remove saved record' : 'Save record'}" aria-pressed="${on}" data-type="${type}" data-save="${e(id)}">${icon(Bookmark, 21)}</button>`;
}
const logo = `<a class="brand" href="/" aria-label="OpenRegulations.ai home"><img src="/favicon.svg" width="34" height="34" alt="">OpenRegulations<span>.ai</span><small class="dev-mode">Development mode</small></a>`;
function form(values = {}) {
  return `<form action="/search" role="search" class="searchbox">
    ${icon(Search, 22)}<input name="q" type="search" maxlength="200" aria-label="Search" placeholder="${values.type === 'comments' ? 'Search comments, attachments, or IDs' : 'Search titles or enter a record ID'}" value="${e(values.q)}">
    ${Object.entries(values)
      .filter(([key]) => !['q', 'page', 'sort', 'id'].includes(key))
      .map(([k, v]) => `<input type="hidden" name="${e(k)}" value="${e(v)}">`)
      .join('')}
    <button aria-label="Search" title="Search">${icon(ArrowRight, 23)}</button>
  </form>`;
}
function layout(content, home = false) {
  main.innerHTML = `<header><div class="wrap nav">${logo}
    <nav aria-label="Main"><a href="/agencies">Agencies</a><a href="/support">How to comment</a><a href="/saved">${icon(Bookmark, 17)} Saved</a>${accountButton()}</nav></div></header>
    <main id="main" tabindex="-1">
    ${
      home
        ? `<section class="hero"><div class="intro wrap"><h1>Explore federal regulations<span>.</span></h1>
    <p>Find proposed rules, read public comments, and track deadlines.</p>
    ${form()}<div class="shortcuts">${Object.entries(kinds)
      .map(
        ([key, node]) =>
          `<a href="${search({ type: key, sort: 'new' })}">${icon(node, 17)}${titles[key]}</a>`,
      )
      .join('')}</div></div></section>`
        : ''
    }
    <div class="wrap">${content}</div></main>
    <footer><div class="wrap"><div>${logo}<p>Independent of the U.S. government. Submit comments at ${link(OFFICIAL, 'Regulations.gov')}.</p></div>
    <nav><a href="/daily">Daily report</a><a href="/privacy">Privacy</a><a href="/about">About</a>${removalLink()}<a href="/support">Commenting guide</a>${link(OFFICIAL + '/bulkdownload', 'Bulk download')}</nav></div></footer>`;
}
let signal;
const recentReads = new Map();
function records(params) {
  const key = query(
    Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))),
  );
  const cached = recentReads.get(key);
  if (cached && cached.until > Date.now() && !cached.signal?.aborted) return cached.promise;
  const entry = { signal, until: Date.now() + 120000 };
  entry.promise = readRecords(key, signal).then(
    (data) => {
      entry.signal = null;
      return data;
    },
    (error) => {
      if (recentReads.get(key) === entry) recentReads.delete(key);
      throw error;
    },
  );
  if (recentReads.size >= 50) recentReads.delete(recentReads.keys().next().value);
  recentReads.set(key, entry);
  return entry.promise;
}
async function readRecords(key, signal) {
  const r = await fetch(API + '/records?' + key, { signal });
  if (!r.ok)
    throw new Error(
      r.status === 404
        ? 'This record could not be found.'
        : r.status === 429
          ? 'Search is busy. Please try again in a few minutes.'
          : 'The records service is temporarily unavailable.',
    );
  return r.json();
}
const symbols = {
  BLM: [Trees, 'green'],
  EPA: [Leaf, 'green'],
  FWS: [Trees, 'green'],
  FS: [Trees, 'green'],
  FNA: [Wheat, 'gold'],
  USDA: [Wheat, 'gold'],
  FDA: [HeartPulse, 'red'],
  CMS: [HeartPulse, 'red'],
  FAA: [Plane, 'sky'],
  PHMSA: [Fuel, 'gold'],
  FMCSA: [Truck, 'sky'],
  NOAA: [Waves, 'sky'],
  FCC: [Radio, 'purple'],
  ED: [GraduationCap, 'purple'],
  DOT: [Truck, 'sky'],
};
function badge(id) {
  const [node, color] = Object.hasOwn(symbols, id) ? symbols[id] : [Landmark, 'blue'];
  return `<span class="badge ${color}">${icon(node, 23)}</span>`;
}
function trending(rows) {
  return rows
    .map(
      (r) => `<article class="trend">
    <a href="${detail('documents', r.id)}">${badge(r.agencyId)}
      <div class="topic"><div class="agency">${e(agency(r.agencyId))}</div><h3>${e(r.title)}</h3></div>
      <div class="deadline">Comments due<b>${date(r.commentEndDate)}</b></div>
    </a>${mark('documents', r.id)}</article>`,
    )
    .join('');
}
function home() {
  const feeds = {
    featured: { type: 'documents', kind: 'Proposed Rule', dueFrom: day(), sort: 'new' },
    closing: due(7),
    newest: { type: 'documents', dueFrom: day(), sort: 'new' },
  };
  layout(
    `<section class="feed"><div class="feed-head"><h2>Open for comment</h2>
    <div class="switch" role="group" aria-label="Open document list">
      <button data-feed="featured" aria-pressed="true">Featured</button>
      <button data-feed="closing" aria-pressed="false">Closing soon</button>
      <button data-feed="newest" aria-pressed="false">Newest</button>
    </div></div><div id="trending" aria-live="polite"></div>
    <a class="more" id="all" href="${search(feeds.featured)}">View all proposals ${icon(ArrowRight, 17)}</a>
    </section>
    <section class="browse"><h2>Explore more</h2>
    <div><a href="${search(recent(7))}">Posted this week ${icon(ChevronRight)}</a>
      <a href="${search(due(3))}">Due in 3 days ${icon(ChevronRight)}</a>
      <a href="${search(due(15))}">Due in 15 days ${icon(ChevronRight)}</a>
      <a href="/agencies">All agencies ${icon(ChevronRight)}</a></div></section>`,
    true,
  );
  const target = document.querySelector('#trending');
  const all = document.querySelector('#all');
  let selection = 0;
  async function show(key) {
    const token = ++selection;
    for (const btn of document.querySelectorAll('[data-feed]'))
      btn.setAttribute('aria-pressed', btn.dataset.feed === key);
    all.href = search(feeds[key]);
    all.innerHTML =
      (key === 'featured'
        ? 'View all proposed rules'
        : key === 'closing'
          ? 'View deadlines this week'
          : 'View all recent documents') +
      ' ' +
      icon(ArrowRight, 17);
    target.innerHTML = loading;
    try {
      const data = await records(feeds[key]);
      if (token !== selection) return;
      const rows = data.rows.filter(
        (r) => r.openForComment && Date.parse(r.commentEndDate) > Date.now(),
      );
      target.innerHTML =
        trending(rows.slice(0, 5)) ||
        '<p class="pending">No open documents found in this period.</p>';
    } catch {
      if (token === selection)
        target.innerHTML =
          '<p class="pending">Could not load this list. Select the tab to try again.</p>';
    }
  }
  document.querySelector('.switch').onclick = (event) => {
    if (event.target.dataset.feed) show(event.target.dataset.feed);
  };
  show('featured');
}
const loading = '<p class="pending" role="status">Loading records…</p>';
const failure = (msg) =>
  `<div class="error" role="alert"><p>${e(msg)}</p><button class="btn" data-retry>Try again</button></div>`;
const heading = (text) => `<h1>${e(text)}</h1>`;
const crumbs = (label = 'Search') =>
  `<div class="crumb"><a href="/">Home</a>${icon(ChevronRight, 15)}${label}</div>`;
function passages(id, p, inline = false) {
  if (!p.q || p.q.toLowerCase() === id.toLowerCase() || !/[\p{L}\p{N}]/u.test(p.q)) return '';
  return `<details class="passage-view" data-preview="${e(id)}" data-query="${e(p.q)}" data-scope="${e(p.scope)}" ${inline ? '' : 'open'}>
    <summary>${inline ? 'Preview matches' : 'Matches for “' + e(p.q) + '”'}</summary>
    <div aria-live="polite" class="passage-list"></div></details>`;
}
async function showPassages(panel) {
  if (!panel.open || panel.dataset.loaded) return;
  panel.dataset.loaded = 'true';
  const { preview: id, query: q, scope } = panel.dataset;
  const target = panel.querySelector('.passage-list');
  target.textContent = 'Finding passages…';
  try {
    const data = await records({ type: 'comments', id, preview: 1, q, scope });
    if (!panel.isConnected) return;
    target.innerHTML =
      (data.passages || [])
        .map((s) => {
          const source =
            s.file && s.url?.startsWith('https://mirrulations.s3.amazonaws.com/raw-data/')
              ? link(
                  s.url + (s.page ? '#page=' + s.page : ''),
                  s.file + (s.page ? ' · Page ' + s.page : ''),
                )
              : 'Comment text';
          return `<div class="passage"><div>${source}</div><p>${highlight(readable(s.text), q)}</p></div>`;
        })
        .join('') || 'No passage available. Check the title, organization, or original files.';
    if (data.passages?.some((s) => s.file))
      target.insertAdjacentHTML(
        'beforeend',
        '<small>Selected excerpts from Mirrulations. Check the PDF for context and page numbering.</small>',
      );
  } catch {
    if (panel.isConnected) {
      target.textContent = 'Could not load excerpts. Reopen to retry.';
      delete panel.dataset.loaded;
    }
  }
}
document.addEventListener(
  'toggle',
  (event) => {
    if (event.target.matches?.('[data-comment]')) expandComment(event.target);
    if (event.target.matches?.('[data-preview]')) showPassages(event.target);
  },
  true,
);

function noteForm(id) {
  const note = saved()[detail('comments', id)]?.note || '';
  return `<form class="note-form">
    <label for="note">My notes</label>
    <textarea id="note" name="note" rows="3" maxlength="10000" placeholder="What matters in this comment?">${e(note)}</textarea>
    <div><button type="submit" class="btn">Save note</button><span role="status">${signedIn() ? 'Private to your account' : 'Saved in this browser only'}</span></div>
  </form>`;
}
function bindNotes(target, r) {
  const form = target.querySelector('.note-form');
  const status = form.querySelector('[role=status]');
  form.oninput = () => {
    form.dataset.dirty = 'true';
    status.textContent = 'Unsaved changes';
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const note = form.elements.note.value.trim();
    const key = detail('comments', r.id);
    const items = { ...saved() };
    if (!items[key] && !note) {
      status.textContent = 'Enter a note first.';
      return;
    }
    const { id, docketId, title, agencyId, postedDate } = r;
    items[key] = { id, docketId, title: byline(r), agencyId, postedDate, type: 'comments', note };
    try {
      await writeSaved(items, key);
    } catch {
      status.textContent = 'Could not save the note. Please try again.';
      return;
    }
    for (const button of document.querySelectorAll('[data-save]')) {
      if (button.dataset.save !== id) continue;
    button.setAttribute('aria-pressed', 'true');
    button.title = 'Remove saved record';
    button.setAttribute('aria-label', button.title);
    }
    delete form.dataset.dirty;
    status.innerHTML = note
      ? 'Saved in <a href="/saved">Saved records</a>'
      : 'Note cleared. Bookmark kept.';
  };
}

function attachments(r) {
  const files = (r.files || []).filter(
    (f) =>
      f.url.startsWith('https://downloads.regulations.gov/') ||
      f.url.startsWith('https://mirrulations.s3.amazonaws.com/raw-data/'),
  );
  return files
    .map((f) => {
      const size = f.size
        ? ' · ' +
          (f.size >= 1048576
            ? (f.size / 1048576).toFixed(1) + ' MB'
            : Math.ceil(f.size / 1024) + ' KB')
        : '';
      return `<div class="file">${link(f.url, (f.title || 'Download file') + ' (' + (f.format || 'file').toUpperCase() + size + ')')}</div>`;
    })
    .join('');
}
async function expandComment(panel) {
  if (!panel.open || panel.dataset.loaded) return;
  panel.dataset.loaded = 'true';
  const output = panel.querySelector('div');
  output.textContent = 'Loading comment…';
  try {
    const r = await records({ type: 'comments', id: panel.dataset.comment });
    if (!panel.isConnected) return;
    const text = r.withdrawn ? 'Withdrawn' : publicText(r, readable(r.comment || ''));
    output.innerHTML = `<p class="prose-text">${highlight(text || 'No comment text available. Check the original files.', panel.dataset.term)}</p>${r.withdrawn ? '' : attachments(r)}`;
  } catch {
    delete panel.dataset.loaded;
    output.textContent = 'Could not load this comment. Reopen to try again.';
  }
}

function card(type, r, context = {}) {
  const comment = type === 'comments';
  const url = detail(type, r.id) + (comment && context.type ? '?' + query(context) : '');
  const posted = date(r.postedDate || r.lastModifiedDate || r.modifyDate);
  if (comment) {
    const author = byline(r);
    return `<article class="record thread">${avatar(author, r.id, r.organization)}<div>
      <div class="byline"><h3><a href="${e(url)}">${highlight(author, context.q)}</a></h3><time>${posted}</time>${mark(type, r.id)}</div>
      <div class="thread-info">${e(agency(r.agencyId))} · <a href="${e(url)}">${e(r.id)}</a></div>
      ${r.attachmentMatch ? `<div class="attachment-match">${icon(Paperclip, 14)} Match in attachment</div>` : ''}
      ${passages(r.id, context, true)}
      <details class="thread-read" data-comment="${e(r.id)}" data-term="${e(context.scope === 'attachments' ? '' : context.q)}"><summary>Read comment</summary><div></div></details>
      ${r.note ? `<p class="saved-note">${e(r.note)}</p>` : ''}
      </div></article>`;
  }
  return `<article class="record"><div class="line"><span class="type">${e(r.docketType || r.documentType || singular(type))}</span>
    ${r.openForComment && type === 'documents' ? '<b class="open">Open for comment</b>' : ''}${mark(type, r.id)}</div>
    <h3><a href="${e(url)}">${highlight(readable(r.title || r.id), context.q)}</a></h3>
    ${r.agencyId ? `<div class="agency">${e(agency(r.agencyId))}</div>` : ''}
    <div class="meta">${r.attachmentMatch ? `<span class="attachment-match">${icon(Paperclip, 14)}Match in attachment</span>` : ''}<span>${e(r.id)}</span>${posted ? `<span>${type === 'dockets' ? 'Updated' : 'Posted'} ${posted}</span>` : ''}
    ${r.commentEndDate ? `<span>Comments due ${date(r.commentEndDate)}</span>` : ''}</div>
    ${r.note ? `<p class="saved-note">${e(r.note)}</p>` : ''}
    </article>`;
}
function options(items, selected) {
  return items
    .map(
      ([key, label]) =>
        `<option value="${e(key)}" ${key === selected ? 'selected' : ''}>${e(label)}</option>`,
    )
    .join('');
}
const agencyOptions = Object.entries(agencies)
  .sort((a, b) => a[1].localeCompare(b[1]))
  .map(([code, name]) => [code, name.trim() + ' (' + code + ')']);
function filters(p) {
  const docs = p.type === 'documents',
    dockets = p.type === 'dockets';
  const types = dockets
    ? ['Rulemaking', 'Nonrulemaking']
    : ['Proposed Rule', 'Rule', 'Notice', 'Supporting & Related Material', 'Other'];
  const field = (k, name) =>
    `<label>${name}<input type="date" name="${k}" value="${e(p[k])}"></label>`;
  return `<details class="filter-panel" ${window.innerWidth > 740 ? 'open' : ''}><summary>${icon(SlidersHorizontal, 18)} Filters</summary><form class="filters" action="/search">
    ${['q', 'type', 'docket', 'sort']
      .filter((k) => p[k])
      .map((k) => `<input type="hidden" name="${k}" value="${e(p[k])}">`)
      .join('')}
    ${
      p.type === 'comments'
        ? `<label>Search in<select name="scope">${options(
            [
              ['', 'Comments & attachments'],
              ['comments', 'Comments only'],
              ['attachments', 'Attachments only'],
            ],
            p.scope,
          )}</select></label>`
        : ''
    }
    <label>Agency<select name="agency"><option value="">All agencies</option>${options(agencyOptions, p.agency)}</select></label>
    ${
      docs || dockets
        ? `<label>${docs ? 'Document' : 'Docket'} type<select name="kind"><option value="">All types</option>${options(
            types.map((t) => [t, t]),
            p.kind,
          )}</select></label>`
        : ''
    }
    ${!dockets ? `<fieldset><legend>Posted</legend>${field('after', 'From')}${field('before', 'Through')}</fieldset>` : ''}
    ${docs ? `<fieldset><legend>Comments due</legend><button type="button" data-upcoming>Upcoming deadlines</button>${field('dueFrom', 'From')}${field('dueTo', 'Through')}</fieldset>` : ''}
    <button class="btn">Apply filters</button><a href="${search({ q: p.q, type: p.type, docket: p.docket })}">Clear filters</a></form></details>`;
}
function renderChannel(p, chips) {
  const docket = p.docket;
  const divider = (name) => `<div class="column-divider" role="separator" aria-label="Resize ${name}" aria-orientation="vertical" tabindex="0" title="Drag to resize · Double-click to reset"></div>`;
  const name = docket || 'All comments';
  const comments = (id) => search({ type: 'comments', docket: id });
  main.innerHTML = `<main id="main" tabindex="-1" class="slack">
    <div class="workspace-bar">${logo}${form(p)}<div class="workspace-account"><a href="/saved">${icon(Bookmark, 16)} Saved</a>${accountButton()}</div></div>
    <nav class="workspace-tabs" aria-label="Workspace panes">${['Dockets', 'Messages', 'Details'].map((label, i) => `<button data-tab="${i}" aria-pressed="${i === 1}">${label}</button>`).join('')}</nav>
    <div class="workspace" data-pane="1">
    <aside class="channels">
      <div class="workspace-title">${icon(FolderOpen, 20)} Dockets<a href="/search?type=dockets" aria-label="Find a docket" title="Find a docket">${icon(Search, 17)}</a></div>
      <a class="daily-link" href="/daily">${icon(FileText,16)} Daily report <span>↗</span></a>
      <label class="docket-search">${icon(Search, 15)}<input type="search" aria-label="Search dockets" placeholder="Search dockets" maxlength="200" autocomplete="off"></label>
      <nav class="docket-list" aria-label="Dockets"></nav>
      ${profile()}
    </aside>
    ${divider('docket sidebar')}
    <section class="conversation">
      <div class="channel-heading"><h1>${docket ? `<button class="docket-summary" aria-haspopup="dialog"><strong># ${e(name)} ⌄</strong><small>Docket information</small></button>` : 'All comments'}</h1>
      ${docket ? mark('dockets', docket) : ''}
      <button data-filters aria-expanded="false">${icon(SlidersHorizontal, 16)} Filters</button></div>
      <div class="message-filters" hidden>${filters(p)}</div>
      ${docket ? `<div class="channel-links"><strong>${icon(MessageSquare, 15)} Messages</strong><a href="${search({ type: 'documents', docket })}">${icon(FileText, 15)} Documents</a><a href="${detail('dockets', docket)}">Overview</a></div>` : ''}
      ${chips ? `<div class="chips">${chips}</div>` : ''}
      <div id="list">${loading}</div>
    </section>
    ${divider('reading pane')}
    <aside class="reader" aria-label="Reading pane"><div class="reader-title"><button data-side="analysis" aria-pressed="true">${icon(Landmark, 17)} Analysis</button><button data-side="message" aria-pressed="false">${icon(MessageSquare, 16)} Message</button></div><div class="selected-message" hidden><p>Select a comment to read it here.</p></div><div class="reader-content"><div class="scope-count"></div><section class="live-report">Loading activity…</section><div class="page-review">${docket === tribalRightsId ? analysis(comments(docket)) : loading}</div></div></aside>
    <dialog class="docket-dialog" aria-label="Docket information"><form method="dialog"><button aria-label="Close">${icon(X)}</button></form><div class="docket-body">${loading}</div></dialog>
    </div></main>`;
  const root = main.querySelector('.workspace');
  live(root.querySelector('.live-report'), API, docket || '', signal);
  bindColumns(root, signal, { preference, saveLayout });
  bindProfile(root, signal, next => {
    const message = new URLSearchParams(location.search).get('message');
    go(search({ ...p, ...next, page: null, expanded: null, message }));
  });
  const brief = root.querySelector('.brief');
  if (brief) bindAnalysis(brief);
  const tabs = main.querySelectorAll('[data-tab]');
  for (const tab of tabs)
    tab.onclick = () => {
      root.dataset.pane = tab.dataset.tab;
      for (const item of tabs) item.setAttribute('aria-pressed', String(tab === item));
    };
  const toggle = root.querySelector('[data-filters]');
  const panel = root.querySelector('.message-filters');
  panel.querySelector('details').open = true;
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    root.querySelector('.conversation').scrollTop = 0;
  };
  bindDockets(root, docket, { records, agency, date, link, official: OFFICIAL, saved, signal, preference, saveLayout });
}
function dayLabel(r, p) {
  return r.latestDay && p.sort !== 'old'
    ? date(r.latestDay + 'T12:00:00Z')
    : date(r.postedDate) || 'Date unavailable';
}
function messages(rows, p, previous) {
  return rows
    .map((r) => {
      const posted = dayLabel(r, p);
      const divider =
        previous === posted ? '' : `<div class="day-divider"><time>${posted}</time></div>`;
      previous = posted;
      const name = byline(r);
      const url = detail('comments', r.id) + '?' + query(p);
      return `${divider}<article class="thread message" data-message="${e(r.id)}">
      ${avatar(name, r.id, r.organization)}<div>
      <div class="byline"><h3><a href="${e(url)}">${highlight(name, p.q)}</a></h3>
      <a class="message-id" href="${e(url)}">${e(p.docket ? '#' + r.id.split('-').pop() : r.id)}</a>
      ${r.copyCount || r.templateCount ? `<time title="Earliest posting of this wording">First posted ${e(date(r.postedDate))}</time>` : ''}
      ${mark('comments', r.id)}</div>
      <div class="message-evidence"></div>
      <button type="button" class="open-message" aria-label="Read submission ${e(r.id)}"><span class="message-text">Loading comment…</span></button>
      <button type="button" class="read-more" aria-expanded="false" hidden>Read more</button>
      ${templateLink(r)}
      <button type="button" class="message-files" hidden>${icon(Paperclip, 17)}<span></span><small></small></button>
      ${r.attachmentMatch ? '<small class="attachment-match">Match in attachment</small>' : ''}
      ${copyStrip(r, key => search({ ...p, expanded: [...expandedGroups(p.expanded), key].join(',') }))}
      ${passages(r.id, p, true)}
      </div></article>`;
    })
    .join('');
}
function list(data, p) {
  if (!data.rows.length)
    return `<div class="pending"><h2>No results found</h2><p>Try a broader keyword or clear the filters.</p><a href="${search({ type: p.type })}">Browse ${p.type}</a></div>`;
  const page = Number(p.page || 1);
  const pages = Array.from({ length: data.pages }, (_, i) => i + 1).filter(
    (n) => Math.abs(page - n) < 3,
  );
  const pager = (n, label) =>
    `<a href="${search({ ...p, page: n })}" ${n === page ? 'aria-current="page"' : ''}>${label}</a>`;
  const grouped = data.submissions > data.total;
  const count = grouped
    ? `${num(data.submissions)} submissions · ${num(data.total)} messages`
    : `${num(data.total)} ${data.total === 1 ? 'result' : 'results'}`;
  const switchView =
    grouped || p.view === 'individual'
      ? `<a class="view-toggle" href="${search({ ...p, view: grouped ? 'individual' : 'grouped', expanded: null, page: 1 })}">${grouped ? 'Show individually' : 'Group matching text'}</a>`
      : '';
  return `<div class="result-head"><h2>${count} ${switchView}</h2><label>Sort by
    <select id="sort">${options([['new', grouped ? 'Latest activity' : 'Newest first'], ['old', 'Oldest first'], ...(p.type === 'documents' ? [['due', 'Comments due']] : [])], p.sort)}</select></label></div>
    ${p.type === 'comments' ? messages(data.rows, p) : data.rows.map((r) => card(p.type, r, p)).join('')}
    ${!(p.docket && p.type === 'comments') && data.pages > 1 ? `<nav class="pages" aria-label="Result pages">${page > 1 ? pager(page - 1, icon(ChevronLeft)) : ''}${pages.map((n) => pager(n, n)).join('')}${page < data.pages ? pager(page + 1, icon(ChevronRight)) : ''}</nav>` : ''}
    ${!(p.docket && p.type === 'comments') && data.total > 500 ? '<p class="muted">Showing up to 500 results. Narrow your search to see more specific matches.</p>' : ''}`;
}
async function results(p, message) {
  p.type = Object.hasOwn(kinds, p.type) ? p.type : 'documents';
  const continuous = p.type === 'comments' && !!p.docket;
  if (p.type === 'comments') {
    const prefs = defaults();
    if (!p.sort && prefs.sort === 'old') p.sort = 'old';
    if (continuous && !p.view && prefs.view === 'individual') p.view = 'individual';
  }
  if (continuous) delete p.page;
  const expanded = continuous && p.view !== 'individual' ? expandedGroups(p.expanded) : [];
  const collapse = expanded.map(key => {
    const [kind, id] = key.split(':');
    const remaining = expanded.filter(item => item !== key).join(',');
    return `<a href="${search({ ...p, expanded: remaining })}">Regroup ${kind === 'added' ? 'added text' : 'copies'} · #${e(id.split('-').pop())} ${icon(X, 14)}</a>`;
  }).join('');
  const chips = collapse + Object.entries({
    agency: 'Agency',
    scope: 'Search in',
    kind: 'Type',
    after: 'Posted from',
    before: 'Posted through',
    dueFrom: 'Due from',
    dueTo: 'Due through',
  })
    .filter(([k]) => p[k])
    .map(
      ([k, label]) =>
        `<a href="${search({ ...p, [k]: null, page: 1 })}" aria-label="Remove ${label} ${e(p[k])}">${label} · ${e(p[k])} ${icon(X, 14)}</a>`,
    )
    .join('');
  const tabs = Object.entries(kinds)
    .map(
      ([key, node]) =>
        `<a href="${search({ type: key, q: p.q, agency: p.agency, docket: key !== 'dockets' ? p.docket : '' })}" ${key === p.type ? 'aria-current="page"' : ''}>${icon(node)}${titles[key]}</a>`,
    )
    .join('');
  if (p.type === 'comments') renderChannel(p, chips);
  else
    layout(`<div class="results">${form(p)}<nav class="tabs" aria-label="Search records">${tabs}</nav>
    ${p.docket ? `<p>In docket <a href="${detail('dockets', p.docket)}">${e(p.docket)}</a> · <a href="${search({ type: p.type, q: p.q })}">Search all dockets</a></p>` : ''}
    ${chips ? `<div class="chips">${chips}</div>` : ''}<div class="columns search-results">${filters(p)}<div id="list" aria-live="polite">${loading}</div></div></div>`);
  const target = document.querySelector('#list');
  try {
    const group =
      p.type === 'comments' &&
      p.docket &&
      p.view !== 'individual' &&
      !p.q &&
      !p.after &&
      !p.before &&
      !p.agency;
    const request = { ...p, group: group ? 1 : null, feed: continuous ? 2 : 1 };
    let data;
    try {
      data = await records(p.type === 'comments' ? request : p);
    } catch (error) {
      if (!group || error.name === 'AbortError') throw error;
      request.group = null;
      data = await records(request);
    }
    if (!target.isConnected) return;
    target.innerHTML = list(data, p);
    if (group) bindCopies(target, records, p.docket, date);
    if (p.type === 'comments') {
      if (continuous && !p.q && !p.after && !p.before && !p.agency) {
        const count = target.closest('.workspace').querySelector('.scope-count');
        const total = data.submissions ?? data.total;
        const repeats = total - data.total;
        count.innerHTML = `<strong>${num(total)}</strong> submissions across all dates${repeats > 0 ? `<br><small>${num(repeats)} grouped under matching text · <a href="${e(search({ ...p, view: 'individual' }))}">Inspect individually</a></small>` : ''}`;
      }
      const append = bindMessages(target.closest('.workspace'), p, {
        message, noteForm, bindNotes, mark, passages,
        selectMessage(id) {
          history.replaceState(history.state, '', search({ ...p, message: id }));
        },
        rows: data.rows,
        total: data.total,
        date,
        records,
        attachments,
        link,
        official: OFFICIAL,
        signal,
      });
      if (continuous && data.next) {
        let previous = dayLabel(data.rows.at(-1), p);
        continueDocket(
          target,
          data,
          (cursor) => records({ ...request, cursor }),
          (rows) => {
            if (!target.isConnected) return;
            const batch = document.createElement('div');
            batch.className = 'message-batch';
            batch.innerHTML = messages(rows, p, previous);
            previous = dayLabel(rows.at(-1), p);
            target.querySelector('.batch-end').before(batch);
            append(batch, rows);
          },
          signal,
        );
      }
    }
    target
      .querySelector('#sort')
      ?.addEventListener('change', (event) =>
        go(search({ ...p, page: 1, sort: event.target.value })),
      );
  } catch (err) {
    target.innerHTML = failure(err.message);
    const panel = target.closest('.workspace')?.querySelector('.page-review:not(:has(.brief))');
    if (panel) panel.textContent = 'No messages available for analysis.';
  }
}

async function record(type, id, context) {
  const comment = type === 'comments';
  const fromSearch = comment && context.type === 'comments';
  const docket = type === 'dockets',
    doc = type === 'documents';
  const label = titles[type].slice(0, -1);
  const original = OFFICIAL + detail(type, id);
  layout(
    `${crumbs(`<a href="${e(fromSearch ? search(context) : search({ type }))}">${fromSearch ? 'Back to results' : titles[type]}</a> ${icon(ChevronRight, 15)} ${e(id)}`)}<div id="record">${loading}</div>`,
  );
  const target = document.querySelector('#record');
  try {
    const r = await records({ type, id });
    if (!target.isConnected) return;
    document.title = (comment ? byline(r) : r.title || id) + ' · OpenRegulations.ai';
    const info = [
      ['Agency', agency(r.agencyId)],
      [label + ' ID', id],
      ['Posted', date(r.postedDate)],
      ['Received', date(r.receiveDate)],
      ['Updated', date(r.lastModifiedDate || r.modifyDate)],
      ['Effective', date(r.effectiveDate)],
      ['Comment period opens', date(r.commentStartDate)],
      ['Comments due', date(r.commentEndDate)],
      ['Organization', r.organization],
      ['Federal Register number', r.frDocNum],
      ['RIN', r.rin],
    ].filter(([, v]) => v);
    const description = publicText(r, r.comment) || r.docAbstract || r.dkAbstract;
    const parent = type === 'comments' ? r.commentOnDocumentId : null;
    const body = description
      ? `<p class="prose-text">${highlight(readable(description), comment && context.scope !== 'attachments' ? context.q : '')}</p>`
      : '';
    const hasReference = /\battach(?:ed|ments?)?\b/i.test(r.comment || '');
    const fileList = attachments(r);
    target.innerHTML = `<div class="line"><span class="type">${e(r.docketType || (doc ? r.documentType : label) || label)}</span>${mark(type, id)}</div>
      ${comment ? `<div class="thread thread-author">${avatar(byline(r), r.id, r.organization)}<div><div class="byline">${heading(byline(r))}<time>${date(r.postedDate)}</time></div><div class="thread-info">${e(agency(r.agencyId))}</div></div></div>` : ` ${heading(r.title || r.id)}<div class="agency">${e(agency(r.agencyId))}</div>`}
      ${docket && id === tribalRightsId ? analysis(search({ type: 'comments', docket: id })) : ''}
      <div class="columns detail"><section>
      ${!docket && r.docketId ? `<a class="parent" href="${detail('dockets', r.docketId)}">${icon(FolderOpen)} View docket ${e(r.docketId)}</a>` : ''}
      ${parent ? `<a class="parent" href="${detail('documents', parent)}">View the document this comment addresses ${icon(ArrowRight)}</a>` : ''}
      ${doc && r.openForComment ? `<div class="supportbox"><b>Open for comment${r.commentEndDate ? ' until ' + date(r.commentEndDate) : ''}</b><a class="btn" href="${OFFICIAL}/commenton/${encodeURIComponent(id)}" target="_blank" rel="noreferrer">Comment on Regulations.gov ${icon(ArrowUpRight)}</a></div>` : ''}
      ${comment ? passages(id, context) : ''}
      ${body}
      ${fileList ? `<h2 class="section-title">${icon(Download)}${doc ? 'Files' : 'Attachments'}</h2>${fileList}` : ''}
      ${!fileList && !docket && (hasReference || r.attachmentsUnavailable || !description) ? `<p class="file">${link(original, hasReference || r.attachmentsUnavailable ? 'Check Regulations.gov for attachments' : 'Read the complete record on Regulations.gov')}</p>` : ''}
      ${doc && r.docketId ? `<a class="parent" href="${search({ type: 'comments', docket: r.docketId })}">${icon(MessageSquare)} Browse comments in this docket</a>` : ''}
      ${docket ? `<nav class="tabs"><a aria-current="page" href="${search({ type: 'documents', docket: id })}">Documents</a><a href="${search({ type: 'comments', docket: id })}">Comments ${icon(ArrowRight)}</a></nav><div id="related">${loading}</div>` : ''}
      ${comment && r.docketId ? `<a class="thread-back" href="${search({ type: 'comments', docket: r.docketId })}">${icon(MessageSquare)} All comments in this docket</a>` : ''}
      ${comment && !r.withdrawn ? noteForm(id) : ''}
      </section><aside class="facts"><h2>${label} details</h2><dl>${info.map(([k, v]) => `<dt>${e(k)}</dt><dd>${e(v)}</dd>`).join('')}</dl>${link(original, 'View original record')}${removalLink(id)}</aside></div>`;
    const brief = target.querySelector('.brief');
    if (brief) bindAnalysis(brief);
    if (comment && !r.withdrawn) bindNotes(target, r);
    const panel = target.querySelector('[data-preview]');
    if (panel) showPassages(panel);
    if (docket) {
      const related = target.querySelector('#related');
      const params = { type: 'documents', docket: id };
      const data = await records(params);
      related.innerHTML =
        data.rows
          .slice(0, 5)
          .map((row) => card('documents', row))
          .join('') +
        `<a class="more" href="${search(params)}">View all ${num(data.total)} documents ${icon(ArrowRight)}</a>`;
    }
  } catch (err) {
    (target.querySelector('#related') || target).innerHTML =
      failure(err.message) + link(original, 'Look up this record on Regulations.gov');
  }
}
function simple(path) {
  let view;
  if (path === '/removal') {
    document.title = 'Privacy removal request · OpenRegulations.ai';
    view = removalPage(new URLSearchParams(location.search).get('id'));
  } else if (path === '/saved') {
    const items = Object.values(saved()).reverse();
    view =
      heading('Saved records') +
      `<p>${signedIn() ? accountStatus() : 'Bookmarks and notes are stored in this browser.'}</p>` +
      (items.some((i) => i.note)
        ? `<button class="btn" id="export-notes">${icon(Download, 16)}Export notes as CSV</button>`
        : '') +
      (items.map((item) => card(item.type, item)).join('') ||
        '<p>Use the bookmark on any record to save it here.</p><a href="/search">Browse records →</a>');
  } else if (path === '/agencies') {
    view =
      heading('Federal agencies') +
      `<p>Choose an agency to browse its documents.</p>
      <input id="findAgency" type="search" placeholder="Find an agency by name or abbreviation" aria-label="Find an agency">
      <div class="directory">${agencyOptions.map(([code, name]) => `<a href="${search({ agency: code })}">${e(name)}</a>`).join('')}</div><p id="none" hidden>No agencies found.</p>`;
  } else if (path === '/support') {
    view = `${heading('How to submit a public comment')}
      <h2>1. Find a document</h2><p>Search by topic or ID, or <a href="${search(due(15))}">browse upcoming deadlines</a>. A docket groups related documents and comments. Open the specific proposal you want to address.</p>
      <h2>2. Explain what you would change</h2><p>Identify the section you’re responding to. Describe how it affects you, give an example, and explain any alternative you recommend. Include sources for your evidence.</p>
      <h2>3. Submit on Regulations.gov</h2><p>Follow the comment link on an open document. Check the agency’s deadline and instructions, review your text for personal information, and keep the receipt after you submit.</p>
      <p>${link(OFFICIAL + '/commenting-guidance', 'Official commenting guidance')} · ${link(OFFICIAL + '/support', 'Regulations.gov help desk')}</p>`;
  } else if (path === '/about') {
    view = `${heading('About OpenRegulations.ai')}<p>This independent site helps you find federal rulemaking documents, dockets, and public comments. OpenRegulations.ai is unaffiliated with the U.S. government.</p>
      <h2>Matching submissions</h2><p>When browsing a docket of up to 50,000 records, we group matching comment bodies of at least 100 characters, ignoring whitespace differences. Near matches allow up to ten formatting or final-period edits. Letters with an added passage are listed separately when the original wording remains intact. Automated checks can miss changes in meaning. Show in feed restores a group to the timeline. The earliest posting of the shared wording leads each group. Ties on the same day use the lowest comment ID. The avatars link to examples of other submissions with the same text. Counts include repeat filings and do not measure unique people or votes. Attachments can differ. Open the count to find each original, or choose Show individually. Searches and filtered views show individual records.</p>
      <h2>Where records come from</h2><p>Search and record details use our own archive of public data from ${link('https://registry.opendata.aws/mirrulations/', 'Mirrulations')} and Spicy Regs. Search by record ID or words in a title. Comment searches include organization names, comment text, and available attachment text. Each search word must occur somewhere in the same submission. Comment pages link to files listed in the Mirrulations inventory. To preview a match, our server reads a limited portion of the public text for up to ten PDFs. It sends file identifiers to Mirrulations and keeps your query on OpenRegulations. Scanned pages and files without extracted text may be missing from search results. We check for changes twice a day. New dockets can take longer to appear in the mirror.</p>
      <p>Featured proposals are recent proposed rules with open comment periods. Dates are displayed in U.S. Eastern time. Check the original agency notice for current deadlines.</p>
      <p>${link('https://github.com/jxucoder/openregulations.ai', 'Source code')}</p>`;
  } else view = heading('Page not found') + '<a href="/">Back to home</a>';
  layout(`<div class="simple">${crumbs('OpenRegulations.ai')}${view}</div>`);
  if (path === '/removal') bindRemoval(main.querySelector('#removal'));
  document.querySelector('#export-notes')?.addEventListener('click', () => {
    const csv = notesCSV(Object.values(saved()).reverse());
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(
      new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }),
    );
    anchor.download = 'openregulations-notes.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
  });
  document.querySelector('#findAgency')?.addEventListener('input', (event) => {
    let count = 0;
    for (const a of document.querySelectorAll('.directory a')) {
      a.hidden = !a.textContent.toLowerCase().includes(event.target.value.trim().toLowerCase());
      if (!a.hidden) count++;
    }
    document.querySelector('#none').hidden = !!count;
  });
}
let controller;
function render() {
  controller?.abort();
  controller = new AbortController();
  signal = controller.signal;
  const path = location.pathname.replace(/\/$/, '') || '/';
  const allowed = [
    'q',
    'type',
    'docket',
    'agency',
    'scope',
    'page',
    'kind',
    'after',
    'before',
    'dueFrom',
    'dueTo',
    'sort',
    'view',
    'expanded',
  ];
  const p = Object.fromEntries(
    [...new URLSearchParams(location.search)].filter(([key]) => allowed.includes(key)),
  );
  const match = path.match(/^\/(docket|document|comment)\/([\w.-]{2,100})$/);
  document.title = 'OpenRegulations.ai · Dockets and public comments';
  const message = new URLSearchParams(location.search).get('message');
  if (match?.[1] === 'comment') {
    const id = match[2];
    const docket = p.docket || id.match(/^(.+)-[0-9]+$/)?.[1];
    const params = { ...p, type: 'comments', docket };
    history.replaceState(history.state, '', search({ ...params, message: id }));
    results(params, id);
  } else if (path === '/') results({ type: 'comments', docket: tribalRightsId });
  else if (path === '/daily') {
    layout('<div class="daily-report">Loading daily report…</div>');
    daily(main.querySelector('.daily-report'), API, signal);
  } else if (path === '/privacy') {
    layout(`<div class="daily-report"><h1>Privacy and data use</h1>
    <h2>Public records</h2><p>We index public federal dockets, comments and attachments from Mirrulations for search, statistics and reporting. Records can contain personal details. We abbreviate individual surnames in bylines. Source documents may still identify people. <a href="/removal">Request a correction or removal here</a>. We cannot change government records.</p>
    <h2>Your workspace</h2><p>Guest preferences and saved items use browser storage. Clear site data to remove them. Google sign-in uses Supabase to manage identity and sync account settings, saved records and notes. Manage saved items in <a href="/saved">Saved</a>. Signing out does not delete account data. For account access or deletion requests contact support@openregulations.ai.</p>
    <h2>Reports and email</h2><p>RSS feeds are public. Optional email digests use your confirmed account email, subscription date and selected scope. Change or cancel the subscription on the <a href="/daily">daily report</a>. We do not add tracking pixels to digests.</p>
    <h2>Questions</h2><p>Quick questions run in the browser. When you click Ask Gemini, the service processes your question, public posting totals, dates and docket IDs through Vercel AI Gateway with zero data retention and no prompt training required for the model provider. Do not enter personal or confidential information. The report service does not save a chat history, use questions for training, or include your notes, email or comment text in the model context.</p>
    <p>Cloudflare and Supabase process requests for delivery, authentication and security. Operational logs can include IP addresses and requested URLs, including search terms. Provider retention varies. Avoid placing sensitive details in searches.</p></div>`);
  }
  else if (path === '/explore') home();
  else if (path === '/search' || Object.hasOwn(kinds, path.substring(1))) {
    document.title = 'Search · OpenRegulations.ai';
    results(path === '/search' ? p : { ...p, type: path.substring(1) }, /^[\w.-]{2,100}$/.test(message || "") ? message : undefined);
  } else if (match) record(match[1] + 's', match[2], p);
  else simple(path);
}
function go(url) {
  history.pushState({}, '', url);
  render();
  window.scrollTo(0, 0);
  document.querySelector('main').focus({ preventScroll: true });
}
document.addEventListener('click', async (event) => {
  const a = event.target.closest('a[href]');
  if (
    a &&
    !event.defaultPrevented &&
    !event.button &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    a.origin === location.origin &&
    !a.hash &&
    !a.target
  ) {
    event.preventDefault();
    go(a.href);
    return;
  }
  if (event.target.closest('[data-retry]')) render();
  if (event.target.closest('[data-upcoming]')) {
    const f = document.querySelector('.filters');
    f.elements.dueFrom.value = day();
    f.elements.dueTo.value = '';
    f.requestSubmit();
  }
  const b = event.target.closest('[data-save]');
  if (b) {
    const { type, save: id } = b.dataset;
    const items = { ...saved() },
      key = detail(type, id);
    if (items[key]?.note && !confirm('Remove this bookmark and its note permanently?'))
      return;
    if (items[key]) delete items[key];
    else
      items[key] = {
        id,
        type,
        title: b.closest('.channel-heading')?.querySelector('strong')?.textContent.replace(/ ⌄$/, '')
          || b.closest('article,#record,.selected-message').querySelector('h3,h1,h2').textContent,
      };
    try {
      await writeSaved(items, key);
    } catch {
      alert('Could not save this change. Please try again.');
      return;
    }
    b.closest('.workspace')?.dispatchEvent(new Event('saved-change'));
    if (location.pathname === '/saved') render();
    else {
      if (!items[key] && document.querySelector('.selected-message [data-save]')?.dataset.save === id && document.querySelector('.note-form')) {
        document.querySelector('#note').value = '';
        document.querySelector('.note-form [role=status]').textContent = 'Removed from Saved';
      }
      for (const b of document.querySelectorAll('[data-save]')) {
        if (b.dataset.save !== id || b.dataset.type !== type) continue;
      b.setAttribute('aria-pressed', String(!!items[key]));
      b.title = items[key] ? 'Remove saved record' : 'Save record';
      b.setAttribute('aria-label', b.title);
      }
    }
  }
});
document.addEventListener('submit', (event) => {
  const f = event.target;
  if (!f.matches('form[action="/search"]')) return;
  event.preventDefault();
  const params = Object.fromEntries(new FormData(f));
  for (const [start, end] of [
    ['after', 'before'],
    ['dueFrom', 'dueTo'],
  ]) {
    if (params[start] && params[end] && params[start] > params[end]) {
      const input = f.elements[end];
      input.setCustomValidity('Choose an end date on or after the start date.');
      input.reportValidity();
      input.setCustomValidity('');
      return;
    }
  }
  if (params.q) params.q = params.q.trim();
  if (f.classList.contains('searchbox') && params.q && !params.type) {
    if (/^[a-z0-9_-]+-\d{4}-\d{4}$/i.test(params.q)) params.type = 'dockets';
    else if (/^[a-z0-9_-]+-\d{4}-\d{4}-\d+$/i.test(params.q)) {
      params.type = 'documents';
    }
  }
  go(search(params));
});
window.addEventListener('popstate', render);
startAccount(render);

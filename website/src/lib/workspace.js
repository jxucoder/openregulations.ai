import { esc as e } from './format.js';
import { readable } from './reading.js';
import { docketId } from './tribalRights.js';

export function channels(rows, current, selected) {
  const groups = new Map();
  const seen = new Set();
  for (const item of [
    selected,
    { id: docketId, title: 'Tribal reserved rights', agencyId: 'EPA' },
    ...rows,
  ]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const agency = item.agencyId || item.id.split('-')[0];
    if (!groups.has(agency)) groups.set(agency, []);
    groups.get(agency).push(item);
  }
  return [...groups]
    .map(
      ([agency, items]) => `<details class="agency-channel" open>
    <summary>${e(agency)}<small>${items.length}</small></summary>
    ${items.map((item) => `<a href="/search?type=comments&docket=${encodeURIComponent(item.id)}" title="${e(item.title || item.id)}" ${item.id === current ? 'aria-current="page"' : ''}><span>#</span><div>${e(item.title || item.id)}${item.title ? `<small>${e(item.id)}</small>` : ''}</div></a>`).join('')}
    </details>`,
    )
    .join('');
}

export function bindDockets(root, id, { records, agency, date, link, official }) {
  const list = root.querySelector('.docket-list');
  const heading = root.querySelector('.docket-summary');
  const dialog = root.querySelector('dialog');
  let rows = [],
    selected = id ? { id } : null;
  const update = () => {
    list.innerHTML = channels(rows, id, selected);
  };
  update();
  records({ type: 'dockets', sort: 'new' })
    .then((data) => {
      rows = data.rows;
      update();
    })
    .catch(() => {});
  if (!id) return;
  heading.onclick = () => dialog.showModal();
  dialog.onclick = (event) => {
    if (event.target === dialog) dialog.close();
  };
  const body = dialog.querySelector('.docket-body');
  const url = '/docket/' + encodeURIComponent(id);
  records({ type: 'dockets', id })
    .then((r) => {
      selected = r;
      update();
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

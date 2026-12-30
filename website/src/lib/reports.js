import { esc as e, fmtNum as num } from './format.js';
import { layout, metrics, sum, postings, urlFor } from './metrics.js';
import { signedIn, reportToken, preference, savePreference } from './account.js';
import '../styles/reports.css';

const source = 'OpenRegulations.ai · Mirrulations / Regulations.gov';
const label = (d) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
const change = (n, p) =>
  !p ? 'No prior baseline' : (n > p ? '+' : '') + (((n - p) * 100) / p).toFixed(1) + '%';
const scope = (id) => id || 'All dockets';
const dailyLink = (id) => '/daily' + (id ? '?docket=' + encodeURIComponent(id) : '');
const stamp = (data) =>
  `${data.fallback ? 'Saved snapshot' : data.frozen ? 'Archived edition' : 'Mirror snapshot'} · ${e(data.updatedAt.slice(0, 16).replace('T', ' '))} UTC`;
async function read(api, day, signal) {
  try {
    const r = await fetch(
      api +
        '/reports' +
        (day ? '?date=' + encodeURIComponent(day) : day === null ? '?daily=1' : ''),
      { signal },
    );
    if (!r.ok) throw Error();
    return await r.json();
  } catch (err) {
    if (signal.aborted) throw err;
    return { ...(await (await fetch('/report.json', { signal })).json()), fallback: true };
  }
}
function bars(rows, id) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return `<div><div class="post-bars">${rows.map(({ date, n }) => `<a href="${e(postings(date, id))}" aria-label="${date} · ${num(n)} postings" title="${date} · ${num(n)} postings"><span>${rows.length <= 7 ? num(n) : ''}</span><i style="height:${Math.max(2, (n / max) * 100)}%"></i><small>${date.slice(-2)}</small></a>`).join('')}</div><div class="post-cap"><span>${label(rows[0].date)}</span><span>Posted · UTC</span><span>${label(rows.at(-1).date)}</span></div></div>`;
}
function block(spec, m) {
  if (spec.metric !== 'filings') return '';
  const rows = m.timeline.slice(-spec.days);
  if (spec.view === 'bars') return bars(rows, m.id);
  if (spec.view === 'comparison') {
    const count = sum(rows.map((r) => r.n)),
      before = sum(m.timeline.slice(-2 * spec.days, -spec.days).map((r) => r.n));
    return `<p><b>${num(count)}</b> in ${spec.days} days · ${change(count, before)} vs prior ${spec.days} (${num(before)})</p>`;
  }
  return '';
}
function prompt(root, api, data, m, daily) {
  const box = root.querySelector('.report-ask');
  box.innerHTML = `<summary>Ask about these numbers</summary><div class="report-actions"><button>Peak day</button><button>7-day total</button><button>Coverage</button></div>
  <div role="status"></div><form><input aria-label="Question for Gemini" maxlength="400" placeholder="Ask about posting activity" required><button>Ask Gemini</button></form>
  <small>Quick answers run locally. Gemini requires sign-in and sends your question and counts through Vercel AI Gateway. Avoid personal details. <a href="/privacy">Privacy</a></small>`;
  const out = box.querySelector('[role=status]'),
    form = box.querySelector('form');
  const rows = m.timeline.slice(-7),
    peak = rows.reduce((a, b) => (a.n > b.n ? a : b));
  const answers = [
    peak.n
      ? `${peak.date} had ${num(peak.n)} postings, the most in the last seven days.`
      : 'No postings in this window.',
    `${num(sum(rows.map((r) => r.n)))} postings from ${rows[0].date} through ${m.day}.`,
    'Counts include repeated submissions. They measure public postings, not votes or distinct people. Attachment contents and positions are outside these statistics.',
  ];
  let turn = 0;
  box.querySelectorAll('.report-actions button').forEach(
    (b, i) =>
      (b.onclick = () => {
        turn++;
        out.textContent = answers[i];
      }),
  );
  if (!data.geminiConfigured) {
    form.replaceWith(document.createTextNode('Gemini is currently offline. '));
    return;
  }
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const question = form.querySelector('input').value.trim();
    if (!question) return;
    const current = ++turn;
    out.textContent = 'Checking report…';
    try {
      const token = await reportToken();
      if (!token) {
        if (turn === current)
          out.textContent = 'Sign in to use Gemini. Quick answers are available above.';
        return;
      }
      const params = new URLSearchParams({ docket: m.id, date: daily ? m.day : '' });
      const res = await fetch(api + '/ask?' + params, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ question, revision: data.updatedAt }),
      });
      if (turn !== current) return;
      if (res.status === 409) {
        out.textContent = 'The snapshot changed. Refresh this page first.';
        return;
      }
      if (!res.ok) throw Error();
      const { answer } = await res.json();
      if (turn === current) out.textContent = answer + ' · AI answer. Check the linked postings.';
    } catch {
      if (turn === current)
        out.textContent = 'Gemini is unavailable. Try the local questions above.';
    }
  };
}
export function live(root, api, id, signal) {
  const tick = () => refresh(root, api, id, signal);
  tick();
  const timer = setInterval(
    () => {
      if (!document.hidden && !root.querySelector('details[open]')) tick();
    },
    15 * 60 * 1000,
  );
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}
async function refresh(root, api, id, signal) {
  try {
    const data = await read(api, '', signal);
    if (root.dataset.revision === data.updatedAt) return;
    root.dataset.revision = data.updatedAt;
    const m = metrics(data, id);
    root.innerHTML = `<div class="post-cap"><b>${id ? 'Docket' : 'Archive'} activity</b><a href="${e(dailyLink(id))}">Daily report ↗</a></div>
    ${m.timeline.some((r) => r.n) ? layout.blocks.map((s) => block(s, m)).join('') : `<p>No postings in the 21 days through ${m.day}.</p>`}
    <small>${stamp(data)} · All rounds, independent of message filters.</small><details class="report-ask"></details>`;
    prompt(root, api, data, m, false);
  } catch {
    if (!signal.aborted && !root.dataset.revision)
      root.innerHTML = 'Activity unavailable · <a href="/daily">Daily report</a>';
  }
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function chart(rows, id, url) {
  const c = document.createElement('canvas');
  c.width = 1400;
  c.height = 800;
  const g = c.getContext('2d');
  g.fillStyle = '#102945';
  g.fillRect(0, 0, 1400, 800);
  g.fillStyle = 'white';
  g.font = 'bold 46px sans-serif';
  g.fillText(scope(id) + ' · Public postings', 65, 90, 1250);
  const peak = Math.max(1, ...rows.map((r) => r.n));
  rows.forEach(({ date, n }, i) => {
    const x = 70 + i * 185,
      h = (360 * n) / peak;
    g.fillStyle = i === 6 ? '#fa766a' : '#8fc3fa';
    g.fillRect(x, 550 - h, 135, Math.max(h, 2));
    g.font = 'bold 28px sans-serif';
    g.fillStyle = 'white';
    g.fillText(num(n), x, 530 - h);
    g.fillText(label(date), x, 593);
  });
  g.font = '24px sans-serif';
  g.fillText(source + ' · UTC · Includes repeated text · Not a poll', 65, 690);
  g.fillText(url, 65, 735, 1260);
  c.toBlob((blob) => download(blob, 'postings-' + rows.at(-1).date + '.png'));
}

function subscribe(root, api, id, enabled) {
  const feed = api + '/daily.xml' + (id ? '?docket=' + encodeURIComponent(id) : '');
  root.innerHTML = `<summary>Subscribe to Daily Digest</summary><p>${e(scope(id))} · Add this feed to your RSS reader. Days without postings are skipped.</p>
  <input readonly aria-label="RSS link" value="${e(feed)}"><div class="report-actions"><button data-copy>Copy RSS link</button><a target="_blank" href="${e(feed)}">Open feed ↗</a></div>
  <p>${enabled ? 'At most one email per day with new postings.' : 'Email delivery is pending sender setup.'} ${signedIn() ? 'Choose one digest for your verified account email.' : 'Sign in to save an email preference.'}</p>
  ${signedIn() ? '<button data-email></button>' : ''} <a href="/privacy">Privacy</a>`;
  root.querySelector('[data-copy]').onclick = async (ev) => {
    const b = ev.currentTarget;
    try {
      await navigator.clipboard.writeText(feed);
      b.textContent = 'Copied';
    } catch {
      root.querySelector('input').select();
    }
  };
  const button = root.querySelector('[data-email]');
  if (!button) return;
  const active = () => !!preference('digest');
  const update = () =>
    (button.textContent = active()
      ? 'Unsubscribe · ' + scope(preference('digest').docket)
      : 'Subscribe by email · ' + scope(id));
  update();
  button.onclick = async () => {
    button.disabled = true;
    try {
      await savePreference(
        'digest',
        active() ? null : { docket: id, since: new Date().toISOString() },
      );
      update();
    } catch {
      button.textContent = 'Save failed · Retry';
    } finally {
      button.disabled = false;
    }
  };
}

export async function daily(root, api, signal) {
  const params = new URLSearchParams(location.search);
  const id = params.get('docket') || '',
    requested = params.get('date');
  try {
    if (id && !/^[\w.-]{2,100}$/.test(id)) throw Error();
    const data = await read(api, requested, signal);
    const day = requested || data.edition;
    if (day > data.edition) throw Error();
    const m = metrics(data, id, day),
      { ranked, total, previous } = m;
    const rows = m.timeline.slice(-7);
    const url = location.origin + urlFor(day, id);
    const share = total ? Math.round((100 * (ranked[0]?.n || 0)) / total) : 0;
    const title = `${num(total)} public postings · ${id || num(ranked.length) + (ranked.length === 1 ? ' active docket' : ' active dockets')}`;
    const lead = ranked[0];
    const insight = lead && !id ? `${e(lead.id)} accounted for ${share}% of postings.` : '';
    const citation = `${day} UTC · ${title}. ${source}. Includes repeated submissions, not a poll. ${stamp(data)} · ${url}`;
    const prior = m.timeline
      .slice(6, -1)
      .reverse()
      .find((r) => r.n);
    root.innerHTML = `<div class="post-cap"><a href="/">← Workspace</a><a href="/daily">Latest edition</a></div>
    <div class="edition"><div><small>OPENREGULATIONS / DAILY REPORT</small><h1>${e(scope(id))}</h1></div>
    <select aria-label="Report date">${data.days
      .slice(6)
      .filter((d) => d <= data.edition)
      .reverse()
      .map((d) => `<option ${day === d ? 'selected' : ''}>${d}</option>`)
      .join('')}</select></div>
    ${id ? '<a href="' + e(urlFor(day)) + '">View all dockets</a>' : ''}
    <section class="headline"><div><small>POSTED ON ${day} · UTC</small><h2>${num(total)}</h2>
    <p>public postings${id ? '' : ' across ' + num(ranked.length) + (ranked.length === 1 ? ' docket' : ' dockets')}</p><p>${previous ? change(total, previous) + ' vs ' + num(previous) + ' the day before' : 'No postings the day before'}</p></div>
    ${bars(rows, id)}</section>
    <div class="post-cap"><span>${stamp(data)}</span><span>Includes repeated text · Not a poll</span></div>
    ${insight ? `<p class="headline-insight">${insight}</p>` : ''}
    <div class="report-actions"><button data-cite>Copy citation</button><button data-csv>CSV</button><button data-chart>Download chart</button><button data-print>Print / PDF</button></div>
    <details class="digest"></details>
    <div class="report-grid"><section><h2>${id ? 'Docket detail' : 'Most active dockets'}</h2>
    ${
      ranked
        .slice(0, 5)
        .map(
          (
            r,
            i,
          ) => `<article><div class="post-cap"><strong>0${i + 1} · ${e(r.id)}</strong><b>${num(r.n)}</b></div>
      <a href="${e(postings(day, r.id))}">${e(r.title)} ↗</a><div class="post-track"><i style="width:${(r.n / total) * 100}%"></i></div>
      <small>Prior day · ${num(r.previous)} &nbsp; <a href="${e(id ? postings('', id) : urlFor(day, r.id))}">${id ? 'All postings' : 'Docket report'}</a> · <a target="_blank" rel="noreferrer" href="https://www.regulations.gov/docket/${encodeURIComponent(r.id)}">Official docket ↗</a></small></article>`,
        )
        .join('') ||
      `<p>No archived postings on this date. Later imports may change coverage.</p>${prior ? `<a href="${e(urlFor(prior.date, id))}">Last active day · ${prior.date} →</a>` : ''}`
    }</section>
    <aside>${!id && total ? `<section><h2>Concentration</h2><div class="post-ring" style="--share:${share}%"><b>${share}%</b></div><p>${num(ranked[0].n)} of ${num(total)} postings were in <a href="${e(postings(day, ranked[0].id))}">${e(ranked[0].id)}</a>.</p></section>` : ''}
    <section><h2>Deadlines at snapshot</h2>${
      data.closing
        .filter((r) => !id || id === r.id)
        .map(
          (r) =>
            `<p><a href="/docket/${encodeURIComponent(r.id)}">${e(r.id)}</a><br>${e(r.deadline.slice(0, 16).replace('T', ' '))} UTC</p>`,
        )
        .join('') || 'None in the next three listed deadlines.'
    }<small>Check the official document for changes.</small></section></aside></div>
    <details class="report-ask"></details>
    <p class="report-note">${source}. Daily counts use UTC posting dates for records with docket IDs across all rounds. They include form letters and do not measure public sentiment. Select a bar to inspect the current archive. The mirror refreshes about every 12 hours. ${data.frozen ? 'This edition is fixed.' : 'This snapshot may be revised.'}</p>`;
    document.title = day + ' · Daily report · OpenRegulations.ai';
    root.querySelector('select').onchange = (ev) => location.assign(urlFor(ev.target.value, id));
    root.querySelector('[data-cite]').onclick = async (ev) => {
      const b = ev.currentTarget;
      try {
        await navigator.clipboard.writeText(citation);
        b.textContent = 'Copied';
      } catch {
        window.prompt('Copy citation', citation);
      }
    };
    root.querySelector('[data-print]').onclick = () => window.print();
    root.querySelector('[data-chart]').onclick = () => chart(rows, id, url);
    root.querySelector('[data-csv]').onclick = () => {
      const lines = [
        ['date_utc', 'docket_id', 'postings', 'prior_day', 'snapshot', 'source'],
        ...ranked.map((r) => [day, r.id, r.n, r.previous, data.updatedAt, url]),
      ];
      download(
        new Blob(
          [
            lines
              .map((line) =>
                line
                  .map(
                    (v) =>
                      '"' +
                      String(v)
                        .replace(/^[=+@-]/, "'$&")
                        .replaceAll('"', '""') +
                      '"',
                  )
                  .join(','),
              )
              .join('\r\n'),
          ],
          { type: 'text/csv' },
        ),
        'postings-' + day + '.csv',
      );
    };
    subscribe(
      root.querySelector('.digest'),
      api,
      id,
      import.meta.env.VITE_DIGEST_ENABLED === 'true',
    );
    prompt(root, api, data, m, true);
  } catch {
    if (!signal.aborted)
      root.innerHTML = 'This edition is unavailable. <a href="/daily">Latest report</a>';
  }
}

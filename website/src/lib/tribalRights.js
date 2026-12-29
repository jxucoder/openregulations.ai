import { issueReview } from './epaIssues.js';
import { avatar } from './thread.js';
import { esc } from './format.js';

export const docketId = 'EPA-HQ-OW-2021-0791';
const official = 'https://www.regulations.gov';
const archive =
  'https://mirrulations.s3.amazonaws.com/raw-data/EPA/' +
  docketId +
  '/binary-' +
  docketId +
  '/comments_attachments/';
const labels = ['Support', 'Oppose', 'Extension requests'];

// One entry per selected filing on document 0001. Page numbers are physical
// PDF pages in attachment 1. An empty list means the comment body is evidence.
export const filings = [
  [
    '0308',
    0,
    'Houlton Band of Maliseet Indians',
    'Urges EPA to finalize the rule. Members eat more fish and other aquatic foods than the general population, so pollution puts their subsistence practices at risk.',
    [5],
    '2023-03-08',
  ],
  [
    '0261',
    1,
    'Standing Rock Sioux Tribe',
    'Asks EPA to stop the rule. The Tribe wants EPA to work directly with tribes and rejects giving states a role in identifying or evaluating their rights.',
    [1, 2],
    '2023-03-07',
  ],
  [
    '0174',
    0,
    'Squaxin Island Tribe',
    'Wants state standards to recognize reserved rights and explicitly cover upstream waters that sustain fisheries downstream.',
    [1, 2],
    '2023-02-27',
  ],
  [
    '0243',
    1,
    'South Dakota Department of Agriculture and Natural Resources',
    'Calls for withdrawal. Without a way to resolve disputes, the department expects reviews of state standards to stall.',
    [2],
    '2023-03-07',
  ],
  [
    '0256',
    0,
    'Seminole Tribe of Florida',
    'Backs the rule because Florida’s proposed criteria raised concerns about health risks for people who rely on fish for subsistence.',
    [2],
    '2023-03-07',
  ],
  [
    '0252',
    1,
    'Alaska Department of Environmental Conservation, Division of Water',
    'Requests withdrawal, questioning EPA’s authority and warning that implementation would exceed staff and funding capacity.',
    [1],
    '2023-03-07',
  ],
  [
    '0180',
    0,
    'California Coastkeeper Alliance and co-signers',
    'Supports the proposal with changes. The group wants EPA to recognize that exercising a water right can depend on having enough water.',
    [1],
    '2023-03-06',
  ],
  [
    '0260',
    1,
    'Wisconsin Manufacturers & Commerce',
    'Urges withdrawal, arguing that EPA lacks authority and has underestimated costs and implementation problems.',
    [1],
    '2023-03-07',
  ],
  [
    '0208',
    0,
    'Tamarack Water Alliance',
    'Supports stronger standards to protect treaty rights. The alliance points to a proposed Minnesota mine near lakes used to harvest wild rice.',
    [],
    '2023-03-07',
  ],
  [
    '0182',
    1,
    'Petroleum Alliance of Oklahoma',
    'Seeks withdrawal, arguing that EPA has not accounted for federal legislation specific to Oklahoma’s environmental programs.',
    [3],
    '2023-03-06',
  ],
  [
    '0237',
    0,
    'Bay Mills Indian Community',
    'Supports protecting rights outside reservation boundaries, including fishing in the Great Lakes.',
    [1],
    '2023-03-07',
  ],
  [
    '0187',
    1,
    'Michigan Department of Environment, Great Lakes, and Energy',
    'Urges EPA to drop the nationwide approach because reserved rights vary. It proposes narrower guidance or a more limited rule.',
    [1, 2],
    '2023-03-06',
  ],
  [
    '0277',
    0,
    'Muscogee (Creek) Nation',
    'Backs protection in state waters and asks for tribal input when EPA reviews state standards.',
    [1],
    '2023-03-07',
  ],
  [
    '0269',
    1,
    'Walker River Irrigation District',
    'Requests withdrawal because it questions which provision of the Clean Water Act authorizes EPA to adopt the proposal.',
    [2, 3],
    '2023-03-07',
  ],
  [
    '0259',
    0,
    'Freshwater Society',
    'Supports considering tribal rights upstream of reservations and ceded lands. It also calls for sustained funding for tribal water monitoring.',
    [1, 2],
    '2023-03-07',
  ],
  [
    '0274',
    1,
    'Idaho Association of Commerce and Industry',
    'Calls for withdrawal and says EPA should consult more closely with states and the industries that would have to implement the rule.',
    [3],
    '2023-03-07',
  ],
  [
    '0162',
    0,
    'Linda Herron',
    'Supports incorporating treaty rights into water standards and prioritizes consultation with tribal authorities about pollution risks.',
    [],
    '2023-02-15',
  ],
  [
    '0209',
    0,
    'Al Gedicks',
    'Supports recognition of tribal water standards that protect sensitive resources such as wild rice.',
    [],
    '2023-03-07',
  ],
  [
    '0175',
    2,
    'Alaska Department of Environmental Conservation',
    'Requests 90 more days to review case law and assess which rights might apply.',
    [1],
    '2023-02-27',
  ],
  [
    '0171',
    2,
    'National Mining Association and co-signers',
    'Asks for more time to assess the proposal’s scope and legal implications, including an alternative extension of at least 90 days.',
    [1],
    '2023-02-27',
  ],
];
function link(url, text) {
  return `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(text)} ↗</a>`;
}
function sources(id, pages) {
  const key = docketId + '-' + id;
  return `<div class="brief-links">${link(official + '/comment/' + key, 'Comment ' + id)}${pages.map((page) => link(archive + key + '_attachment_1.pdf#page=' + page, 'PDF p. ' + page)).join('')}</div>`;
}
function row([id, stance, name, reason, pages, date]) {
  const posted = new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `<article class="thread" data-position="${stance}">${avatar(name)}<div>
    <div class="byline"><h3><a href="/comment/${docketId}-${id}">${esc(name)}</a></h3><span class="stance">${stance === 2 ? 'Extension request' : labels[stance]}</span><time datetime="${date}">${posted}</time></div>
    <p>${esc(reason)}</p>${sources(id, pages)}</div></article>`;
}
export function analysis(commentsUrl) {
  const doc = (id, title) => link(official + '/document/' + docketId + '-' + id, title);
  return `<section class="brief" aria-labelledby="brief-title">
    <div class="brief-era">Comment summaries · December 2022 – March 2023</div>
    <h2 id="brief-title">Who backed EPA’s plan to protect tribal reserved rights?</h2>
    <p>The ${doc('0001', '2022 proposal')} would require state water quality standards to protect tribal reserved rights. These positions concern that plan alone. The ${doc('0368', '2026 proposal')} would rescind the ${doc('0313', '2024 rule')}.</p>
    ${issueReview(archive, docketId)}
    <h3>Selected comments</h3>
    <details><summary>How we selected and summarized these comments</summary>
    <p>We chose ${filings.length} of 163 archived comments to illustrate different arguments. Counts describe this selection only. Each summary reflects an explicit request in the text or attached letter. Support can include proposed changes. We count requests for more time separately.</p></details>
    <div class="brief-controls" role="group" aria-label="Filter selected comments">${['Selected', ...labels].map((s, i) => `<button type="button" data-filter="${i - 1}" aria-pressed="${!i}">${s} · ${i ? filings.filter((f) => f[1] === i - 1).length : filings.length}</button>`).join('')}</div>
    <div class="brief-list">${filings.map(row).join('')}</div>
    <div class="thread-end"><button type="button" aria-expanded="false" data-more>Show more summaries</button><a href="${esc(commentsUrl)}">All docket comments →</a></div>
  </section>`;
}
export function bindAnalysis(section) {
  const controls = section.querySelector('.brief-controls');
  const more = section.querySelector('[data-more]');
  const rows = [...section.querySelectorAll('.brief-list article')];
  function update(filter, expanded) {
    let count = 0;
    for (const row of rows) {
      const match = filter === '-1' || row.dataset.position === filter;
      if (match) count++;
      row.hidden = !match || (!expanded && count > 4);
    }
    more.hidden = count <= 4;
    more.setAttribute('aria-expanded', String(expanded));
    more.textContent = expanded ? 'Show fewer summaries' : `Show ${count - 4} more summaries`;
  }
  controls.addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    for (const option of controls.querySelectorAll('button'))
      option.setAttribute('aria-pressed', String(option === button));
    update(button.dataset.filter, false);
  });
  more.onclick = () => {
    const expand = more.getAttribute('aria-expanded') !== 'true';
    update(controls.querySelector('[aria-pressed="true"]').dataset.filter, expand);
    if (!expand) controls.scrollIntoView({ block: 'nearest' });
  };
  update('-1', false);
}

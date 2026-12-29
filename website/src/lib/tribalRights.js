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
  ],
  [
    '0261',
    1,
    'Standing Rock Sioux Tribe',
    'Asks EPA to stop the rule. The Tribe wants EPA to work directly with tribes and rejects giving states a role in identifying or evaluating their rights.',
    [1, 2],
  ],
  [
    '0174',
    0,
    'Squaxin Island Tribe',
    'Wants state standards to recognize reserved rights and explicitly cover upstream waters that sustain fisheries downstream.',
    [1, 2],
  ],
  [
    '0243',
    1,
    'South Dakota Department of Agriculture and Natural Resources',
    'Calls for withdrawal. Without a way to resolve disputes, the department expects reviews of state standards to stall.',
    [2],
  ],
  [
    '0256',
    0,
    'Seminole Tribe of Florida',
    'Backs the rule because Florida’s proposed criteria raised concerns about health risks for people who rely on fish for subsistence.',
    [2],
  ],
  [
    '0252',
    1,
    'Alaska Department of Environmental Conservation, Division of Water',
    'Requests withdrawal, questioning EPA’s authority and warning that implementation would exceed staff and funding capacity.',
    [1],
  ],
  [
    '0180',
    0,
    'California Coastkeeper Alliance and co-signers',
    'Supports the proposal with changes. The group wants EPA to recognize that exercising a water right can depend on having enough water.',
    [1],
  ],
  [
    '0260',
    1,
    'Wisconsin Manufacturers & Commerce',
    'Urges withdrawal, arguing that EPA lacks authority and has underestimated costs and implementation problems.',
    [1],
  ],
  [
    '0208',
    0,
    'Tamarack Water Alliance',
    'Supports stronger standards to protect treaty rights. The alliance points to a proposed Minnesota mine near lakes used to harvest wild rice.',
    [],
  ],
  [
    '0182',
    1,
    'Petroleum Alliance of Oklahoma',
    'Seeks withdrawal, arguing that EPA has not accounted for federal legislation specific to Oklahoma’s environmental programs.',
    [3],
  ],
  [
    '0237',
    0,
    'Bay Mills Indian Community',
    'Supports protecting rights outside reservation boundaries, including fishing in the Great Lakes.',
    [1],
  ],
  [
    '0187',
    1,
    'Michigan Department of Environment, Great Lakes, and Energy',
    'Urges EPA to drop the nationwide approach because reserved rights vary. It proposes narrower guidance or a more limited rule.',
    [1, 2],
  ],
  [
    '0277',
    0,
    'Muscogee (Creek) Nation',
    'Backs protection in state waters and asks for tribal input when EPA reviews state standards.',
    [1],
  ],
  [
    '0269',
    1,
    'Walker River Irrigation District',
    'Requests withdrawal because it questions which provision of the Clean Water Act authorizes EPA to adopt the proposal.',
    [2, 3],
  ],
  [
    '0259',
    0,
    'Freshwater Society',
    'Supports considering tribal rights upstream of reservations and ceded lands. It also calls for sustained funding for tribal water monitoring.',
    [1, 2],
  ],
  [
    '0274',
    1,
    'Idaho Association of Commerce and Industry',
    'Calls for withdrawal and says EPA should consult more closely with states and the industries that would have to implement the rule.',
    [3],
  ],
  [
    '0162',
    0,
    'Linda Herron',
    'Supports incorporating treaty rights into water standards and prioritizes consultation with tribal authorities about pollution risks.',
    [],
  ],
  [
    '0209',
    0,
    'Al Gedicks',
    'Supports recognition of tribal water standards that protect sensitive resources such as wild rice.',
    [],
  ],
  [
    '0175',
    2,
    'Alaska Department of Environmental Conservation',
    'Requests 90 more days to review case law and assess which rights might apply.',
    [1],
  ],
  [
    '0171',
    2,
    'National Mining Association and co-signers',
    'Asks for more time to assess the proposal’s scope and legal implications, including an alternative extension of at least 90 days.',
    [1],
  ],
];
function link(url, text) {
  return `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(text)} ↗</a>`;
}
function sources(id, pages) {
  const key = docketId + '-' + id;
  return `<div class="brief-links">${link(official + '/comment/' + key, 'Comment ' + id)}${pages.map((page) => link(archive + key + '_attachment_1.pdf#page=' + page, 'PDF p. ' + page)).join('')}</div>`;
}
function row([id, stance, name, reason, pages]) {
  return `<article data-position="${stance}"><span>${stance === 2 ? 'Extension request' : labels[stance]}</span><h3>${esc(name)}</h3><p>${esc(reason)}</p>${sources(id, pages)}</article>`;
}
export function analysis(commentsUrl) {
  const doc = (id, title) => link(official + '/document/' + docketId + '-' + id, title);
  return `<section class="brief" aria-labelledby="brief-title">
    <div class="brief-era">Comment analysis · December 2022 – March 2023</div>
    <h2 id="brief-title">Who backed EPA’s plan to protect tribal reserved rights?</h2>
    <p>The ${doc('0001', '2022 proposal')} would require state water quality standards to protect tribal reserved rights. These positions concern that plan alone. The ${doc('0368', '2026 proposal')} would rescind the ${doc('0313', '2024 rule')}.</p>
    <div class="brief-pair">${filings.slice(0, 2).map(row).join('')}</div>
    <details><summary>Compare all ${filings.length} selected comments</summary>
    <p>We selected these examples from 163 archived comments to illustrate different arguments. The counts describe this selection only. Each entry reflects an explicit request in the text or attached letter. Support can include requested changes. Extension requests are separate, even if the same agency later took a position.</p>
    <div class="brief-controls" role="group" aria-label="Filter selected comments">${['All', ...labels].map((s, i) => `<button type="button" data-filter="${i - 1}" aria-pressed="${!i}">${s} · ${i ? filings.filter((f) => f[1] === i - 1).length : filings.length}</button>`).join('')}</div>
    <div class="brief-list">${filings.map(row).join('')}</div>
    <a href="${esc(commentsUrl)}">Browse all docket comments →</a></details>
  </section>`;
}
export function bindAnalysis(section) {
  section.querySelector('.brief-controls').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-filter]');
    if (!button) return;
    for (const option of section.querySelectorAll('[data-filter]'))
      option.setAttribute('aria-pressed', String(option === button));
    for (const item of section.querySelectorAll('.brief-list article'))
      item.hidden =
        button.dataset.filter !== '-1' && item.dataset.position !== button.dataset.filter;
  });
}

import { esc } from './format.js';

// Static pilot for EPA-HQ-OW-2021-0791-0001 only. Page numbers are PDF indices starting at 1.
// Each response describes an issue in the preamble, never attribution to a specific filer.
export const issues = [
  {
    title: 'What happens when states and Tribes disagree?',
    result: 'Assistance added',
    requests: [
      ['0303', 1, 'The Sokaogon Chippewa Community welcomed the direction of the proposal and wanted EPA to step in when consultation falls short, including through mediation.'],
      ['0243', 2, 'South Dakota asked EPA to withdraw the proposal. It warned that unresolved conflicts could stall state water standards and also asked for more time.'],
    ],
    decision: 'EPA added a way for states and rights holders to request help. It declined to create a formal dispute process, citing practical difficulties.',
    pages: [23],
  },
  {
    title: 'Who identifies the rights at stake?',
    result: 'Scope revised',
    requests: [
      ['0261', 2, 'Standing Rock Sioux Tribe opposed giving states a role in evaluating its rights and asked EPA to consult Tribes directly.'],
      ['0184', null, 'Minnesota asked for treaty information, implementation guidance and earlier consultation. See the Recommendations section.'],
    ],
    decision: 'EPA let rights holders decide whether to assert a right and clarified that states need not independently identify every right. It kept a role for states and offered assistance.',
    pages: [12, 23],
  },
  {
    title: 'Should upstream waters be covered explicitly?',
    result: 'No new language',
    requests: [
      ['0174', 2, 'The Squaxin Island Tribe wanted protection for connected waters because upstream conditions affect the habitats its fisheries depend on.'],
    ],
    decision: 'EPA declined to add wording. It said existing requirements already oblige upstream states to protect downstream water quality standards.',
    pages: [13],
  },
  {
    title: 'What does consultation require?',
    result: 'Process clarified',
    requests: [
      ['0277', 1, 'The Muscogee (Creek) Nation supported Tribal input during EPA review of state water standards.'],
      ['0261', 2, 'Standing Rock Sioux Tribe also wanted stronger consultation, but sought it in place of the proposed state role.'],
    ],
    decision: 'EPA clarified that it would offer consultation to rights holders who asserted their rights. The rights holders decide whether to proceed.',
    pages: [24],
  },
];

const rule = 'https://www.govinfo.gov/content/pkg/FR-2024-05-02/pdf/2024-09427.pdf';
const source = (url, label) =>
  `<a target="_blank" rel="noreferrer" href="${esc(url)}">${esc(label)} ↗</a>`;

export function issueReview(archive, docket) {
  return `<section class="issue-review" aria-label="What EPA decided in 2024">
    <h3>What EPA decided in 2024</h3>
    <p>Four issues from the 2022 proposal. These links show how EPA addressed each issue, without attributing a change to a specific letter.</p>
    ${issues.map(issue => `<details>
      <summary>${esc(issue.title)}<small>${esc(issue.result)}</small></summary>
      ${issue.requests.map(([id, page, text]) => {
        const file = archive + docket + '-' + id + '_attachment_1.' + (page ? 'pdf#page=' + page : 'docx');
        return `<p>${esc(text)} ${source(file, '#' + id + (page ? ' · p. ' + page : ' · DOCX'))}</p>`;
      }).join('')}
      <div class="agency-answer"><p><strong>EPA’s response</strong> ${esc(issue.decision)}</p>
      ${issue.pages.map(page => source(rule + '#page=' + page, 'Final rule · p. ' + page)).join(' ')}</div>
    </details>`).join('')}
    <details class="issue-coverage"><summary>Sources and coverage</summary>
      <p>The local archive has 163 filings on the 2022 proposal. Of the 92 with attachments, 62 have fewer than 100 characters in the comment box. EPA reports 162 organizations and individuals. Filings and participants are different counts. ${source(rule + '#page=3', 'EPA’s count')}</p>
      <p>These four comparisons use six filings. Two required reading original files because the extracted text was missing or empty. The separate list below covers 20 selected filings. Neither sample measures public opinion.</p>
      <p>${source('https://www.regulations.gov/document/' + docket + '-0359', 'EPA response document')} · ${source(rule, '2024 final rule')}</p>
    </details>
  </section>`;
}

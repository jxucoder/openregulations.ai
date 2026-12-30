// Shared by the dashboard, report exports, feed and inference boundary.
export const layout = {
  version: 1,
  scope: 'docket',
  blocks: [
    { metric: 'filings', view: 'bars', days: 14 },
    { metric: 'filings', view: 'comparison', days: 7 },
  ],
};
export const sum = (values) => values.reduce((a, b) => a + b, 0);
export function metrics(data, id = '', day = data.days.at(-1)) {
  const index = data.days.indexOf(day);
  if (data.version !== layout.version || index < 6) throw Error('Edition unavailable');
  const rows = Object.entries(data.series).filter(([key]) => !id || key === id);
  const timeline = data.days
    .slice(0, index + 1)
    .map((date, i) => ({ date, n: sum(rows.map(([, r]) => r.counts[i])) }));
  const ranked = rows
    .map(([key, r]) => ({
      id: key,
      title: r.title,
      n: r.counts[index],
      previous: r.counts[index - 1],
    }))
    .filter((r) => r.n)
    .sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
  return { day, id, ranked, timeline, total: timeline.at(-1).n, previous: timeline.at(-2).n };
}
export const urlFor = (day, id = '') =>
  '/daily?' + new URLSearchParams({ date: day, ...(id && { docket: id }) });
export const postings = (day, id = '') =>
  '/search?' +
  new URLSearchParams({
    type: 'comments',
    view: 'individual',
    ...(id && { docket: id }),
    ...(day && { after: day, before: day }),
  });

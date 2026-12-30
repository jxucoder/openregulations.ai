import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync('public/report.json'));
const server = await preview({ preview: { host: '127.0.0.1', port: 5198, open: false } });
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1300, height: 920 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack));
  await page.route('**/reports*', (route) => route.fulfill({ json: data }));
  await page.route('**/records?**', (route) =>
    route.fulfill({
      json: { rows: [], total: 0, pages: 0, agencies: [], recent: [], trending: [], closing: [] },
    }),
  );
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.docket-summary').click();
  await page.locator('.docket-dialog[open] button').click();
  await page.locator('.live-report summary').click();
  await page.getByText('Coverage', { exact: true }).click();
  assert.match(await page.locator('.report-ask [role=status]').innerText(), /repeated/);
  await page.locator('.daily-link').click();
  await page.locator('.headline').waitFor();
  assert.equal(await page.locator('.headline h2').innerText(), '236');
  await page.screenshot({ path: '/tmp/or-daily.png' });
  for (const button of ['[data-chart]', '[data-csv]']) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(button).click()]);
    assert((await file.path()) && !(await file.failure()));
  }
  await page.locator('.digest summary').click();
  assert.match(await page.locator('.digest input').inputValue(), /daily.xml$/);
  await page.setViewportSize({ width: 375, height: 810 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByText('Docket report', { exact: true }).first().click();
  await page.locator('.headline').waitFor();
  assert.match(await page.locator('.headline a').first().getAttribute('href'), /docket=/);
  await page.locator('.headline a').first().click();
  await page.locator('[data-tab="2"]').click();
  await page.locator('.live-report summary').waitFor();
  assert.match(page.url(), /after=/);
  assert.deepEqual(errors, []);
  console.log('Daily, live report, mobile, exports and source links passed');
} finally {
  await browser?.close();
  server.httpServer.close();
}

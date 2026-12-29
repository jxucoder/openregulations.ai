import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 5193, open: false } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  page.setDefaultTimeout(5000);
  const origin = server.resolvedUrls.local[0];
  const id = 'EPA-HQ-OW-2021-0791-0001';
  await page.route('**/records?**', route => route.fulfill({
    json: new URL(route.request().url()).searchParams.has('id')
      ? { id, agencyId: 'EPA', title: 'Private Name', comment: 'Sensitive text' }
      : { rows: [], total: 0, pages: 0 },
  }));
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async value => { window.copied = value; } },
  }));
  await page.goto(origin + 'comment/' + id + '?type=comments&q=private');
  await page.locator('.selected-message .removal-link').waitFor();
  assert.equal(new URL(page.url()).pathname, '/search');
  assert.equal(await page.locator('.selected-message h2').textContent(), 'Private N.');
  assert(await page.locator('.dev-mode').isVisible());
  await page.locator('.selected-message .removal-link').click();
  assert.equal(page.url(), origin + 'removal?id=' + id);
  assert.equal(await page.locator('#record-id').inputValue(), id);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('#location').selectOption('Attachment');
  await page.locator('[data-copy]').click();
  const body = await page.evaluate(() => window.copied);
  assert(body.includes(id) && body.includes('Attachment'));
  assert.doesNotMatch(body, /private|sensitive/i);
  await page.goto(origin + 'removal?id=%22%3E%3Cscript%3E');
  assert.equal(await page.locator('#record-id').inputValue(), '');
  await page.locator('#record-id').fill('ABC&bcc=someone');
  assert.equal(await page.locator('#removal').evaluate(f => f.checkValidity()), false);
  await page.locator('#record-id').fill(id);
  await page.evaluate(() => { navigator.clipboard.writeText = () => { throw Error(); }; });
  await page.locator('[data-copy]').click();
  assert((await page.locator('#removal textarea:visible').inputValue()).includes(id));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('footer .removal-link').click();
  assert.equal(page.url(), origin + 'removal');
  console.log('Privacy request browser checks passed');
} finally {
  await browser?.close();
  await server.close();
}

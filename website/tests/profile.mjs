import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 5197, open: false } });
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1300, height: 750 } });
  page.setDefaultTimeout(5000);
  const requests = [];
  await page.route('**/records?**', route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(query);
    const trending = Array.from({length: 20}, (_, i) => ({id:'D-' + i, title:'Test docket ' + i, mentions:50}));
    return route.fulfill({ json: query.has('section') ? {
      asOf:'2026-03-10', updatedAt:'2026-03-11', trending, recent:[], agencies:[], closing:[],
    } : query.has('id') ? {id:query.get('id'), title:'Test'} : {rows:[],total:0,pages:0} });
  });
  await page.goto(server.resolvedUrls.local[0]);
  const profile = page.locator('.profile-toggle');
  const top = (await profile.boundingBox()).y;
  assert(top > 650);
  await page.locator('[data-section=trending] summary').click();
  await page.locator('[data-section=trending] .sidebar-more').click();
  await page.locator('a[title="Test docket 19"]').scrollIntoViewIfNeeded();
  assert.equal((await profile.boundingBox()).y, top);
  const gear = page.locator('.profile-settings');
  assert.equal(await gear.isVisible(), true);
  await gear.click();
  assert(await page.locator('#profile-options').isHidden());
  await page.locator('.reading-settings [name=sort]').selectOption('old');
  await page.locator('.reading-settings [name=view]').selectOption('individual');
  await page.locator('[data-reset]').click();
  await page.getByText('Save settings').click();
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#list .pending').waitFor();
  assert(requests.some(q => q.get('view') === 'individual' && q.get('sort') === 'old'));
  await page.setViewportSize({width:375,height:780});
  await page.locator('[data-tab="0"]').click();
  await profile.click();
  await page.locator('[data-settings]').click();
  assert(await page.locator('.reading-settings').isVisible());
  assert.equal(await page.locator('.reading-settings [name=sort]').inputValue(), 'old');
  console.log('Profile, ranking pagination, workspace preferences and mobile settings passed');
} finally {
  await browser?.close();
  server.httpServer.close();
}

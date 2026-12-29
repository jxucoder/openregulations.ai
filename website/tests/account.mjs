import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';

const server = await createServer({
  define: {
    'import.meta.env.VITE_ENABLE_EMAIL_SIGN_IN': JSON.stringify('true'),
    'import.meta.env.VITE_ENABLE_SIGN_IN': JSON.stringify('auto'),
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://mock.supabase.co'),
    'import.meta.env.VITE_SUPABASE_KEY': JSON.stringify('sb_publishable_fake'),
  },
  server: { host: '127.0.0.1', port: 5187 },
});
await server.listen();
const origin = server.resolvedUrls.local[0].slice(0, -1);
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 360, height: 770 } });
  page.setDefaultTimeout(5000);
  const email = 'reader@example.com';
  const user = { id: 'user1', email, user_metadata: {}, app_metadata: {}, aud: 'authenticated' };
  const session = {
    user,
    access_token: 'test',
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: 3600,
  };
  const records = [
    {
      record_key: '/document/ABC',
      record: { type: 'documents', id: 'ABC', title: 'Private saved title' },
    },
  ];
  const authRoute = async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.split('/').pop();
    let json = {};
    if (path === 'settings') json = { external: {google:true} };
    if (path === 'authorize') {
      assert.equal(url.searchParams.get('provider'), 'google');
      assert(url.searchParams.has('code_challenge'));
      return route.fulfill({
        status: 302,
        headers: { location: url.searchParams.get('redirect_to') + '?code=test' },
      });
    }
    if (path === 'otp') assert.equal(req.postDataJSON().email, email);
    if (path === 'verify' && req.postDataJSON().token !== '123456')
      return route.fulfill({ status: 403, json: { code: 'otp_expired', message: 'Invalid' } });
    if (path === 'verify' || path === 'token') json = session;
    if (path === 'user') {
      if (req.method() === 'PUT') Object.assign(user.user_metadata, req.postDataJSON().data);
      json = user;
    }
    if (path === 'saved_records') {
      assert.equal(req.headers().authorization, 'Bearer test');
      if (req.method() === 'POST') {
        const row = req.postDataJSON();
        assert.equal(row.user_id, 'user1');
        records.push(row);
      }
      if (req.method() === 'DELETE') {
        assert.equal(url.searchParams.get('user_id'), 'eq.user1');
        records.pop();
      }
      json = records;
    }
    await route.fulfill({ json });
  };
  await page.route('https://mock.supabase.co/**', authRoute);
  const mockRecords = route => {
    const q = new URL(route.request().url()).searchParams;
    return route.fulfill({json: {rows:[],total:0,pages:0,id:q.get('id'),title:'Water',agencyId:'EPA',files:[],comment:'Test comment'}});
  };
  await page.route('**/records?**', mockRecords);
  await page.goto(origin + '/saved');
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await click('Sign in');
  await page.locator('input[name=email]').fill(email);
  await click('Send email code');
  await page.locator('[name=code]').fill('000000');
  await click('Verify and sign in');
  await page.locator('dialog [role=alert]').waitFor();
  await page.locator('[name=code]').fill('123456');
  await click('Verify and sign in');
  await page.getByText('How can OpenRegulations.ai help you?').waitFor();
  await page.locator('[name=answer]').fill('Read comments');
  await click('Continue');
  await page.getByText('Private saved title').waitFor();
  await click('Account');
  assert.equal(user.user_metadata.site_purpose, 'Read comments');
  await click('Sign out');
  await click('Sign in');
  assert.equal(await page.getByText('Private saved title').count(), 0);
  await click('Continue with Google');
  await page.getByText('Private saved title').waitFor();
  assert.equal(page.url(), origin + '/saved');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.reload();
  await page.getByText('Private saved title').waitFor();
  const other = await browser.newPage({viewport:{width:1450,height:900}});
  other.setDefaultTimeout(6000);
  await other.route('https://mock.supabase.co/**', authRoute);
  await other.route('**/records?**', mockRecords);
  await other.goto(origin + '/saved');
  await other.getByRole('button',{name:'Sign in',exact:true}).click();
  await other.getByText('Continue with Google').click();
  await other.getByText('Private saved title').waitFor();
  await other.goto(origin + '/comment/EPA-1-0001?type=comments&docket=EPA-1');
  await other.locator('#note').fill('My synchronized note');
  await other.getByText('Save note', {exact:true}).click();
  await other.locator('.note-form a').waitFor();
  await page.reload();
  await page.getByText('My synchronized note').waitFor();
  page.once("dialog", dialog => dialog.accept());
  await page.locator('[data-save="EPA-1-0001"]').click();
  await page.getByText('My synchronized note').waitFor({state:'hidden'});
  await other.goto(origin);
  await other.locator('.profile-toggle').click();
  await other.locator('[data-settings]').click();
  await other.locator('.reading-settings [name=sort]').selectOption('old');
  await other.locator('.reading-settings [name=view]').selectOption('individual');
  await other.getByText('Save settings').click();
  await other.waitForURL(/sort=old/);
  assert.equal(user.user_metadata.openregs_reading.view,'individual');
  await page.goto(origin);
  await page.locator('[data-tab="0"]').click();
  await page.locator('.profile-toggle').click();
  await page.locator('[data-settings]').click();
  assert.equal(await page.locator('.reading-settings [name=sort]').inputValue(),'old');
  assert.equal(await page.locator('.reading-settings [name=view]').inputValue(),'individual');
  await page.goto(origin+'/saved');
  await click('Remove saved record');
  await page.getByText('Private saved title').waitFor({ state: 'hidden' });
  assert.equal(records.length, 0);
  await click('Account');
  await click('Sign out');
  user.user_metadata = {};
  await click('Sign in');
  await click('Continue with Google');
  await click('Skip');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal(user.user_metadata.site_purpose, '');
  console.log('Account smoke test passed');
} finally {
  await browser?.close();
  await server.close();
}

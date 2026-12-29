import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';

const server = await createServer({
  define: {
    'import.meta.env.VITE_ENABLE_SIGN_IN': JSON.stringify('true'),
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
  await page.route('https://mock.supabase.co/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.split('/').pop();
    let json = {};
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
      if (req.method() === 'PUT') user.user_metadata = req.postDataJSON().data;
      json = user;
    }
    if (path === 'saved_records') {
      assert.equal(req.headers().authorization, 'Bearer test');
      if (req.method() === 'DELETE') {
        assert.equal(url.searchParams.get('user_id'), 'eq.user1');
        records.pop();
      }
      json = records;
    }
    await route.fulfill({ json });
  });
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

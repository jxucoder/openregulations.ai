import { createClient } from '@supabase/supabase-js';
import { esc } from './format.js';
import '../styles/account.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;
const client =
  import.meta.env.VITE_ENABLE_SIGN_IN === 'true' && url && key
    ? createClient(url, key, {
        auth: { flowType: 'pkce', detectSessionInUrl: false },
      })
    : null;
const dialog = document.createElement('dialog');
dialog.className = 'account-dialog';
dialog.setAttribute('aria-labelledby', 'account-title');
if (client) document.body.append(dialog);
let user;
let bookmarks = {};
let loaded = false;
let pending = false;
let refresh;
export const signedIn = () => !!user;
export const accountButton = () =>
  client
    ? `<button type="button" class="account-button" aria-haspopup="dialog">${user ? 'Account' : 'Sign in'}</button>`
    : '';
export const accountRecords = () => bookmarks;
export const accountStatus = () =>
  pending
    ? 'Loading saved records…'
    : loaded
      ? 'Bookmarks and notes sync across devices.'
      : 'Saved records unavailable. <button class="account-retry">Retry</button>';

function show(title, body, submit, closable = true) {
  dialog.oncancel = (event) => {
    if (!closable) event.preventDefault();
  };
  dialog.innerHTML = `${closable ? '<button class="account-close" aria-label="Close">×</button>' : ''}
    <img src="/favicon.svg" width="36" height="36" alt="">
    <h2 id="account-title">${title}</h2><form>${body}<p role="alert"></p></form>`;
  dialog.querySelector('.account-close')?.addEventListener('click', () => dialog.close());
  const form = dialog.querySelector('form');
  form.onsubmit = (event) => {
    event.preventDefault();
    run(() => submit(new FormData(form)));
  };
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input,textarea,form button')?.focus();
  return form;
}

async function run(action) {
  const form = dialog.querySelector('form');
  const error = form.querySelector('[role=alert]');
  error.textContent = '';
  const buttons = form.querySelectorAll('button');
  buttons.forEach((b) => (b.disabled = true));
  try {
    const result = await action();
    if (result?.error) throw result.error;
  } catch (err) {
    error.textContent =
      err.status === 429
        ? 'Please wait a minute before trying again.'
        : err.code === 'otp_expired'
          ? 'Invalid or expired code. Request a new one.'
          : 'Could not complete this step. Please try again.';
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

function login(email = '') {
  const form = show(
    'Sign in to OpenRegulations.ai',
    `
    <p>Keep your bookmarks and notes across devices.</p>
    <button type="button" class="google">Continue with Google</button>
    <div class="account-or">or</div>
    <label>Email address<input required name="email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(email)}"></label>
    <button>Send email code</button>`,
    (data) => sendCode(data.get('email').trim()),
  );
  form.querySelector('.google').onclick = () =>
    run(() => {
      sessionStorage.setItem('auth-return', location.pathname + location.search + location.hash);
      return client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: location.origin + '/auth/callback',
        },
      });
    });
}

async function sendCode(email) {
  const { error } = await client.auth.signInWithOtp({ email });
  if (error) throw error;
  if (!dialog.open) return;
  const form = show(
    'Check your email',
    `
    <p>Enter the code sent to ${esc(email)}.</p>
    <label>Verification code<input name="code" required inputmode="numeric" pattern="[0-9]{6,10}" autocomplete="one-time-code"></label>
    <button>Verify and sign in</button>
    <button type="button" class="resend">Resend code</button>
    <button type="button" class="change">Change email</button>`,
    async (data) => {
      const { error } = await client.auth.verifyOtp({
        email,
        token: data.get('code'),
        type: 'email',
      });
      if (error) throw error;
    },
  );
  form.querySelector('.resend').onclick = () => run(() => sendCode(email));
  form.querySelector('.change').onclick = () => login(email);
}

function welcome() {
  async function finish(answer) {
    const { error } = await client.auth.updateUser({ data: { site_purpose: answer } });
    if (error && answer) throw error;
    dialog.close();
  }
  const form = show(
    'How can OpenRegulations.ai help you?',
    `
    <textarea aria-label="Your answer" rows="4" name="answer" maxlength="1000" placeholder="I want to…"></textarea>
    <button>Continue</button><button type="button" class="skip-purpose">Skip</button>`,
    (data) => finish(data.get('answer').trim()),
    false,
  );
  form.querySelector('.skip-purpose').onclick = () => run(() => finish(''));
}

function account() {
  if (!user) return login();
  show(
    'Your account',
    `<p>${esc(user.email)}</p><a href="/saved">Saved records</a>
    <button>Sign out</button>`,
    () => client.auth.signOut({ scope: 'local' }),
  ).querySelector('a').onclick = () => dialog.close();
}

async function loadRecords(owner) {
  if (pending) return;
  pending = true;
  const items = {};
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client
      .from('saved_records')
      .select('record_key,record')
      .eq('user_id', owner)
      .order('created_at')
      .order('record_key')
      .range(offset, offset + 499);
    if (owner !== user?.id) return;
    if (error) {
      pending = false;
      if (location.pathname === '/saved') refresh();
      return;
    }
    for (const { record_key, record } of data) items[record_key] = record;
    if (data.length < 500) break;
  }
  bookmarks = items;
  pending = false;
  loaded = true;
  refresh();
}

export async function saveRecord(recordKey, record) {
  if (!loaded) throw Error('Unavailable');
  const owner = user.id;
  const table = client.from('saved_records');
  const { error } = await (record
    ? table.upsert({ user_id: owner, record_key: recordKey, record })
    : table.delete().eq('user_id', owner).eq('record_key', recordKey));
  if (error || owner !== user?.id) throw Error('Save failed');
  if (record) bookmarks[recordKey] = record;
  else delete bookmarks[recordKey];
}

export async function startAccount(render) {
  if (!client) return render();
  refresh = render;
  document.addEventListener('click', (event) => {
    if (event.target.closest('.account-button')) account();
    if (event.target.closest('.account-retry') && user) loadRecords(user.id);
  });
  if (location.pathname === '/auth/callback') {
    const code = new URLSearchParams(location.search).get('code');
    const path = sessionStorage.getItem('auth-return');
    sessionStorage.removeItem('auth-return');
    history.replaceState(
      null,
      '',
      path && new URL(path, location.origin).origin === location.origin ? path : '/',
    );
    const result = code && (await client.auth.exchangeCodeForSession(code));
    if (!result || result.error) {
      login();
      dialog.querySelector('[role=alert]').textContent =
        'Google sign-in was not completed. Please try again.';
    }
  }
  render();
  client.auth.onAuthStateChange((event, session) => {
    const next = session?.user;
    if (next?.id === user?.id) return;
    user = next;
    dialog.close();
    bookmarks = {};
    loaded = false;
    pending = false;
    if (user) {
      if (typeof user.user_metadata?.site_purpose !== 'string') welcome();
      loadRecords(next.id);
    }
    render();
  });
}

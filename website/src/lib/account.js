import { createClient } from '@supabase/supabase-js';
import { esc } from './format.js';
import '../styles/account.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;
const enabled = import.meta.env.VITE_ENABLE_SIGN_IN;
let providerReady = enabled === 'true';
const client =
  (providerReady || enabled === 'auto') && url && key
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
let revision = 0;
let writes = 0;
let queue = Promise.resolve();
const guestKey = name => 'openregulations.' + name + '.v1';

export function preference(name) {
  if (user) return user.user_metadata?.['openregs_' + name];
  try { return JSON.parse(localStorage.getItem(guestKey(name))); } catch { return null; }
}

// Each setting has a distinct metadata key. Never send guest notes or saved records
// to the identity provider when someone signs in on a shared computer.
export async function savePreference(name, value) {
  if (!user) {
    localStorage.setItem(guestKey(name), JSON.stringify(value));
    return;
  }
  const owner = user.id;
  const update = async () => {
    if (owner !== user?.id) throw Error('Account changed');
    const { data, error } = await client.auth.updateUser({ data: { ['openregs_' + name]: value } });
    if (error || owner !== user?.id || data.user?.id !== owner) throw Error('Settings unavailable');
    user = data.user;
  };
  queue = queue.catch(() => {}).then(update);
  return queue;
}

export function saveLayout(name, value) {
  return savePreference(name, value).catch(() => {
    const status = document.querySelector('.sync-notice');
    if (status) status.textContent = 'Layout could not be saved. Try again.';
  });
}
export const signedIn = () => !!user;
export const accountButton = () =>
  client
    ? `<button type="button" class="account-button" ${providerReady || user ? '' : 'hidden'} aria-haspopup="dialog">${user ? 'Account' : 'Sign in'}</button>`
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
    <p>Sync saved records, notes and settings across devices. Guest records stay in this browser.</p>
    <button type="button" class="google">Continue with Google</button>
    ${import.meta.env.VITE_ENABLE_EMAIL_SIGN_IN === 'true' ? `<div class="account-or">or</div>
    <label>Email address<input required name="email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(email)}"></label>
    <button>Send email code</button>` : ''}`,
    (data) => sendCode(data.get('email').trim()),
  );
  if (import.meta.env.VITE_ENABLE_EMAIL_SIGN_IN !== 'true') form.onsubmit = event => event.preventDefault();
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
  if (pending || writes) return;
  const version = revision;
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
    if (version !== revision) { pending = false; return; }
    if (error) {
      pending = false;
      if (!loaded && location.pathname === '/saved') refresh();
      return;
    }
    for (const { record_key, record } of data) items[record_key] = record;
    if (data.length < 500) break;
  }
  if (loaded && document.querySelector('dialog[open],.note-form[data-dirty]')) {
    pending = false;
    return;
  }
  const changed = !loaded || JSON.stringify(items) !== JSON.stringify(bookmarks);
  bookmarks = items;
  pending = false;
  loaded = true;
  if (changed) refresh();
}

export async function saveRecord(recordKey, record) {
  if (!loaded) throw Error('Unavailable');
  const owner = user.id;
  writes++;
  revision++;
  try {
    const table = client.from('saved_records');
    const { error } = await (record
      ? table.upsert({ user_id: owner, record_key: recordKey, record })
      : table.delete().eq('user_id', owner).eq('record_key', recordKey));
    if (error || owner !== user?.id) throw Error('Save failed');
    if (record) bookmarks[recordKey] = record;
    else delete bookmarks[recordKey];
  } finally {
    writes--;
    revision++;
  }
}

export async function startAccount(render) {
  if (!client) return render();
  refresh = render;
  // Never block the public feed while checking provider availability.
  if (enabled === 'auto') {
    fetch(url.replace(/\/$/, '') + '/auth/v1/settings', {
      headers: { apikey: key }, referrerPolicy: 'no-referrer', redirect: 'error',
    }).then(response => response.ok ? response.json() : null).then(settings => {
      if (!settings?.external?.google) return;
      providerReady = true;
      for (const button of document.querySelectorAll('.account-button')) button.hidden = false;
    }).catch(() => {});
  }
  // Reconcile other devices on return. Leave any in-progress note or settings edit alone.
  const sync = async () => {
    if (!user || pending || writes || document.hidden || document.querySelector('dialog[open],.note-form[data-dirty]')) return;
    const owner = user.id;
    const { data, error } = await client.auth.getUser();
    if (error || owner !== user?.id || data.user?.id !== owner || document.querySelector('dialog[open],.note-form[data-dirty]')) return;
    const changed = ['reading', 'columns', 'trending'].some(name =>
      JSON.stringify(preference(name)) !== JSON.stringify(data.user.user_metadata?.['openregs_' + name]));
    user = data.user;
    if (changed) refresh();
    await loadRecords(owner);
  };
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('focus', sync);
  setInterval(sync, 60000);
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
  // A restored session can hold metadata from before another device's edits.
  // Resolve the current profile before rendering its preferences.
  const { data: { session: restored } } = await client.auth.getSession();
  if (restored?.user) {
    const { data } = await client.auth.getUser();
    if (data.user?.id === restored.user.id) user = data.user;
  }
  if (user) {
    if (typeof user.user_metadata?.site_purpose !== 'string') welcome();
    loadRecords(user.id);
  }
  render();
  client.auth.onAuthStateChange((event, session) => {
    const next = session?.user;
    if (next?.id === user?.id) return;
    revision++;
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

export async function reportToken() {
  if (!user) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token;
}

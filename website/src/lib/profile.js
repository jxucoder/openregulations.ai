import { Bookmark, ChevronUp, CircleUserRound, Info, Settings, X, createElement } from 'lucide';
import { accountButton, signedIn, preference, savePreference } from './account.js';
import { removalLink } from './removal.js';
import '../styles/profile.css';


const icon = (node, width = 16) => createElement(node, { width, height: width, 'aria-hidden': 'true' }).outerHTML;

export function defaults() {
  try {
    const settings = preference('reading');
    return { sort: settings?.sort === 'old' ? 'old' : 'new', view: settings?.view === 'individual' ? 'individual' : 'grouped' };
  } catch { return { sort: 'new', view: 'grouped' }; }
}

export function profile() {
  return `<div class="profile"><span class="sync-notice" role="status"></span>
    <div class="profile-actions">
    <button class="profile-toggle" aria-expanded="false" aria-controls="profile-options">
      ${icon(CircleUserRound, 28)}<span>Profile<small>${signedIn() ? 'Signed in' : 'Local profile'}</small></span>${icon(ChevronUp)}
    </button>
    <button class="profile-settings" aria-label="Settings" title="Settings" aria-haspopup="dialog">${icon(Settings, 19)}</button>
    </div>
    <div id="profile-options" hidden>
      ${accountButton()}
      <button data-settings>${icon(Settings)} Settings</button>
      <a href="/saved">${icon(Bookmark)} Saved records</a>
      <a href="/about">${icon(Info)} About</a>
      ${removalLink()}
    </div>
  </div>
  <dialog class="reading-settings" aria-labelledby="settings-title">
    <form><div><h2 id="settings-title">Settings</h2><button type="button" aria-label="Close settings">${icon(X, 20)}</button></div>
      <p>${signedIn() ? 'Your settings sync across devices.' : 'Reading preferences are saved in this browser.'}</p>
      <label>Comment order<select name="sort"><option value="new">Latest activity first</option><option value="old">Oldest first</option></select></label>
      <label>Matching comments<select name="view"><option value="grouped">Group matching text</option><option value="individual">Show individually</option></select></label>
      <div><button type="button" data-reset>Reset column widths</button><button class="btn" type="submit">Save settings</button></div>
      <span role="status"></span>
    </form>
  </dialog>`;
}

export function bindProfile(root, signal, apply) {
  const toggle = root.querySelector('.profile-toggle');
  const menu = root.querySelector('#profile-options');
  const dialog = root.querySelector('.reading-settings');
  const form = dialog.querySelector('form');
  const status = form.querySelector('[role=status]');
  function close() {
    toggle.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
  }
  toggle.onclick = () => {
    if (!menu.hidden) return close();
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    menu.querySelector('button:not([hidden])').focus();
  };
  document.addEventListener('click', event => {
    if (!toggle.contains(event.target)) close();
  }, { signal });
  root.querySelector('.profile').onkeydown = event => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.stopPropagation();
      close();
      toggle.focus();
    }
  };
  function openSettings(event) {
    const current = defaults();
    for (const name of ['sort', 'view']) form.elements[name].value = current[name];
    status.textContent = '';
    if (menu.contains(event.currentTarget)) toggle.focus();
    dialog.showModal();
  }
  menu.querySelector('[data-settings]').onclick = openSettings;
  root.querySelector('.profile-settings').onclick = openSettings;
  form.querySelector('[aria-label]').onclick = () => dialog.close();
  form.querySelector('[data-reset]').onclick = () => {
    root.dispatchEvent(new Event('reset-columns'));
    status.textContent = 'Column widths reset.';
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const next = Object.fromEntries(new FormData(form));
    try { await savePreference('reading', next); }
    catch { status.textContent = 'Could not save settings. Please try again.'; return; }
    if (signal.aborted) return;
    dialog.close();
    apply(next);
  };
}

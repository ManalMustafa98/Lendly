import './styles.css';
import { api, sessionUser, signOut } from './api.js';
import { $, closeModal, errorState, html, icon, loading, mount, toast } from './ui.js';
import * as admin from './views/admin.js';
import * as account from './views/account.js';
import * as bookings from './views/bookings.js';
import * as checkout from './views/checkout.js';
import * as home from './views/home.js';
import * as lend from './views/lend.js';
import * as listing from './views/listing.js';
import * as pages from './views/pages.js';
import * as profile from './views/profile.js';

/** App-wide state shared by views. */
export const state = { me: null, meta: null };

export async function refreshMe() {
  state.me = (await sessionUser()) ? (await api('/me').catch(() => ({ user: null }))).user : null;
  renderHeader();
  return state.me;
}

const routes = [
  ['/', home.homeView],
  ['/search', home.searchView],
  ['/listings/:id', listing.listingView],
  ['/signin', account.signInView],
  ['/signup', account.signUpView],
  ['/rentals', bookings.myBookingsView, { auth: true }],
  ['/bookings/:id', bookings.bookingView, { auth: true }],
  ['/pay/:bookingId', checkout.payView, { auth: true }],
  ['/checkout/:paymentId', checkout.cardCheckoutView, { auth: true }],
  ['/payments/:paymentId', checkout.paymentView, { auth: true }],
  ['/lend', lend.dashboardView, { auth: true }],
  ['/lend/new', lend.editorView, { auth: true }],
  ['/lend/listings/:id', lend.editorView, { auth: true }],
  ['/lend/earnings', lend.earningsView, { auth: true }],
  ['/profile', profile.profileView, { auth: true }],
  ['/notifications', profile.notificationsView, { auth: true }],
  ['/admin', admin.adminView, { auth: true, admin: true }],
  ['/admin/:section', admin.adminView, { auth: true, admin: true }],
  ['/how-it-works', pages.howItWorksView],
  ['/protect', pages.protectView],
  ['/terms', pages.termsView]
];

function match(path) {
  for (const [pattern, view, options = {}] of routes) {
    const names = [];
    const regex = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, name) => { names.push(name); return '([^/]+)'; })}$`);
    const found = path.match(regex);
    if (found) return { view, options, params: Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(found[index + 1])])) };
  }
  return null;
}

export function currentRoute() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, search = ''] = hash.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(search)) };
}

export const navigate = (hash) => {
  if (location.hash === hash) route();
  else location.hash = hash;
};

let renderId = 0;
export async function route() {
  const id = ++renderId;
  closeModal();
  const { path, query } = currentRoute();
  const found = match(path);
  const app = $('#app');
  renderHeader();
  if (!found) {
    mount(app, html`<div class="empty-state page-gap">${icon('alert')}<h3>Page not found</h3><a class="button button-primary" href="#/">Go home</a></div>`);
    return;
  }
  if (found.options.auth && !state.me) {
    navigate(`#/signin?next=${encodeURIComponent(location.hash || '#/')}`);
    return;
  }
  if (found.options.admin && !state.me?.isAdmin) {
    mount(app, html`<div class="empty-state page-gap">${icon('alert')}<h3>Admins only</h3><a class="button button-primary" href="#/">Go home</a></div>`);
    return;
  }
  mount(app, loading());
  window.scrollTo(0, 0);
  try {
    await found.view(app, found.params, query, { isCurrent: () => id === renderId });
  } catch (error) {
    if (id !== renderId) return;
    if (error.status === 401) {
      await refreshMe();
      navigate(`#/signin?next=${encodeURIComponent(location.hash)}`);
      return;
    }
    mount(app, errorState(error.message, location.hash));
  }
  if (id === renderId) $('#app').focus({ preventScroll: true });
}

export function renderHeader() {
  const { path } = currentRoute();
  const active = (prefix) => (prefix === '/' ? path === '/' : path.startsWith(prefix)) ? 'page' : null;
  const me = state.me;
  mount($('#site-nav'), html`
    <a href="#/search" aria-current="${active('/search') || active('/listings') || 'false'}">${icon('search')}<span>Browse</span></a>
    ${me ? html`<a href="#/rentals" aria-current="${active('/rentals') || active('/bookings') || 'false'}">${icon('calendar')}<span>Rentals</span></a>
      <a href="#/lend" aria-current="${active('/lend') || 'false'}">${icon('box')}<span>Lending${me.pendingRequests ? html` <b class="badge">${me.pendingRequests}</b>` : ''}</span></a>` : ''}
    ${me?.isAdmin ? html`<a href="#/admin" aria-current="${active('/admin') || 'false'}">${icon('shield')}<span>Admin</span></a>` : ''}`);
  mount($('#header-actions'), me ? html`
    <a class="icon-button" href="#/notifications" aria-label="Notifications${me.unread ? `, ${me.unread} unread` : ''}">${icon('bell')}${me.unread ? html`<b class="dot">${me.unread > 9 ? '9+' : me.unread}</b>` : ''}</a>
    <a class="icon-button" href="#/profile" aria-label="Your profile">${icon('user')}</a>
    <button type="button" class="icon-button" id="sign-out" aria-label="Sign out">${icon('logout')}</button>
    <a class="button button-primary header-cta" href="#/lend/new">${icon('plus')}<span>List equipment</span></a>`
    : html`<a class="button button-quiet" href="#/signin">Sign in</a>
    <a class="button button-primary header-cta" href="#/signup">${icon('plus')}<span>Join Lendly</span></a>`);
  $('#sign-out')?.addEventListener('click', async () => {
    await signOut();
    state.me = null;
    toast('You are signed out.');
    navigate('#/');
  });
}

async function boot() {
  mount($('#modal-close'), icon('close'));
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (event) => { if (event.target === event.currentTarget) closeModal(); });
  try {
    state.meta = await api('/meta', { auth: false });
  } catch (error) {
    mount($('#app'), errorState(`Lendly could not start. ${error.message}`, location.hash || '#/'));
    return;
  }
  await refreshMe();
  window.addEventListener('hashchange', route);
  await route();
  // Keep the notification badge fresh while the tab is open.
  setInterval(() => { if (state.me && document.visibilityState === 'visible') refreshMe().catch(() => {}); }, 60_000);
}

boot();

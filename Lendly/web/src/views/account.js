import { normalizePhone } from '../../../shared/core.mjs';
import { api, signIn, signUp } from '../api.js';
import { navigate, refreshMe, state } from '../main.js';
import { $, errorBox, html, mount, onSubmit, toast } from '../ui.js';

const safeNext = (next) => (typeof next === 'string' && next.startsWith('#/') && !next.startsWith('#/sign') ? next : '#/');

function accountPanel(title, subtitle, body, footer) {
  return html`<section class="account-view"><div class="account-panel">
    <div class="account-heading"><span class="account-mark"><span class="brand-mark" aria-hidden="true"></span></span>
      <h1>${title}</h1><p>${subtitle}</p></div>
    ${body}
    <p class="account-footer">${footer}</p>
  </div></section>`;
}

export async function signInView(app, _params, query) {
  if (state.me) return navigate(safeNext(query.next));
  mount(app, accountPanel('Welcome back', 'Sign in to rent and lend equipment.', html`
    <form class="account-form" id="signin-form">
      <label>Email<input type="email" name="email" autocomplete="email" required></label>
      <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
      ${errorBox()}
      <button class="button button-primary account-submit" type="submit">Sign in</button>
    </form>`, html`New to Lendly? <a href="#/signup${query.next ? `?next=${encodeURIComponent(query.next)}` : ''}">Create an account</a>`));
  onSubmit($('#signin-form', app), async ({ email, password }) => {
    await signIn(email.trim().toLowerCase(), password);
    await refreshMe();
    toast(`Welcome back${state.me?.name ? `, ${state.me.name.split(' ')[0]}` : ''}.`);
    navigate(safeNext(query.next));
  });
}

export async function signUpView(app, _params, query) {
  if (state.me) return navigate(safeNext(query.next));
  mount(app, accountPanel('Join Lendly', 'One account to rent equipment and to lend your own.', html`
    <form class="account-form" id="signup-form">
      <label>Full name<input name="name" autocomplete="name" minlength="2" maxlength="120" required></label>
      <label>Email<input type="email" name="email" autocomplete="email" required></label>
      <label>Mobile number<input type="tel" name="phone" autocomplete="tel" placeholder="0300 1234567" required></label>
      <label>Password <span class="label-hint">at least 8 characters</span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
      ${errorBox()}
      <button class="button button-primary account-submit" type="submit">Create account</button>
      <p class="identity-note">Owners verify their CNIC before publishing a listing. Your number is shared with the other party only after a booking is confirmed.</p>
    </form>`, html`Already have an account? <a href="#/signin${query.next ? `?next=${encodeURIComponent(query.next)}` : ''}">Sign in</a>`));
  onSubmit($('#signup-form', app), async ({ name, email, phone, password }) => {
    const normalized = normalizePhone(phone);
    if (!normalized) throw new Error('Enter a Pakistani mobile number, such as 0300 1234567.');
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password)) throw new Error('Use at least 8 characters with letters and numbers.');
    await signUp(name.trim(), email.trim().toLowerCase(), password);
    await api('/me', { method: 'PUT', body: { name: name.trim(), phone: normalized, city: null, bio: '' } });
    await refreshMe();
    toast('Welcome to Lendly!');
    navigate(safeNext(query.next));
  });
}

import { displayDateTime, isCnic, normalizePhone } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { refreshMe, state } from '../main.js';
import { $, compressPhoto, errorBox, html, icon, mount, onSubmit, toast } from '../ui.js';
import { pageHeader } from './components.js';

export async function profileView(app) {
  await refreshMe();
  const me = state.me;
  const payout = me.payout || {};
  const verification = {
    unverified: html`<p>Verify your identity with your CNIC to publish listings and receive payouts. Renters see a <b>Verified</b> badge on your profile.</p>`,
    pending: html`<p class="notice">${icon('clock')} Your documents are being reviewed. This usually takes less than a day.</p>`,
    verified: html`<p class="notice">${icon('check')} Verified${me.cnicLast4 ? ` · CNIC ending ${me.cnicLast4}` : ''}</p>`,
    rejected: html`<p class="notice warn">${icon('alert')} Not approved${me.kycReason ? `: ${me.kycReason}` : ''}. Please submit again with clear photos.</p>`
  }[me.verificationStatus];
  mount(app, html`${pageHeader('Your profile', me.email)}
    <div class="detail-layout">
      <div class="stack-lg">
        <section class="panel"><h2>Details</h2><form id="profile-form" class="owner-fields">
          <label class="full-field">Full name<input name="name" required minlength="2" maxlength="120" value="${me.name}"></label>
          <label>Mobile number<input name="phone" type="tel" value="${me.phone ? `0${me.phone.slice(3)}` : ''}" placeholder="0300 1234567" required></label>
          <label>City<select name="city"><option value="">Choose…</option>${Object.keys(state.meta.cities).map((city) => html`<option ${city === me.city ? 'selected' : ''}>${city}</option>`)}</select></label>
          <label class="full-field">About you <span class="label-hint">optional</span><textarea name="bio" rows="3" maxlength="1000">${me.bio}</textarea></label>
          <div class="full-field">${errorBox()}<button class="button button-primary" type="submit">Save</button></div>
        </form></section>
        <section class="panel" id="verification"><h2>${icon('shield')} CNIC verification</h2>${verification}
          ${['unverified', 'rejected'].includes(me.verificationStatus) ? html`<form id="kyc-form" class="stack">
            <label>CNIC number<input name="cnic" placeholder="12345-1234567-1" required pattern="\\d{5}-\\d{7}-\\d" inputmode="numeric"></label>
            <div class="two-col">
              <label>CNIC front photo<input type="file" name="front" accept="image/jpeg,image/png,image/webp" required></label>
              <label>CNIC back photo<input type="file" name="back" accept="image/jpeg,image/png,image/webp" required></label>
            </div>
            <label>Selfie holding your CNIC<input type="file" name="selfie" accept="image/jpeg,image/png,image/webp" capture="user" required></label>
            <p class="small muted">Only Lendly's verification team can see these images. We store the last 4 digits of your CNIC, never the full number. This is not official NADRA verification.</p>
            ${errorBox()}<button class="button button-primary" type="submit">Submit for verification</button></form>` : ''}
        </section>
      </div>
      <aside class="stack-lg">
        <section class="panel" id="payout"><h2>${icon('wallet')} Payout account</h2><p class="muted">Where Lendly sends your earnings.</p>
          <form id="payout-form" class="stack">
            <fieldset><legend>Method</legend>
              ${[['bank', 'Bank account (IBAN)'], ['jazzcash', 'JazzCash'], ['easypaisa', 'Easypaisa']].map(([value, label]) =>
                html`<label class="check"><input type="radio" name="method" value="${value}" ${(payout.method || 'bank') === value ? 'checked' : ''}> ${label}</label>`)}
            </fieldset>
            <label>Account title<input name="accountTitle" required maxlength="120" value="${payout.accountTitle || ''}"></label>
            <label id="bank-name-field">Bank name<input name="bankName" maxlength="120" value="${payout.bankName || ''}"></label>
            <label><span id="account-label">IBAN</span><input name="account" required maxlength="40" value="${payout.account || ''}"></label>
            ${errorBox()}<button class="button button-primary" type="submit">Save payout account</button>
          </form></section>
      </aside>
    </div>`);

  onSubmit($('#profile-form', app), async (values) => {
    if (!normalizePhone(values.phone)) throw new Error('Enter a Pakistani mobile number, such as 0300 1234567.');
    await api('/me', { method: 'PUT', body: values });
    await refreshMe();
    toast('Profile saved.');
  });
  const payoutForm = $('#payout-form', app);
  const syncPayout = () => {
    const method = new FormData(payoutForm).get('method');
    $('#bank-name-field', app).hidden = method !== 'bank';
    $('#account-label', app).textContent = method === 'bank' ? 'IBAN' : 'Wallet mobile number';
  };
  payoutForm.addEventListener('change', syncPayout);
  syncPayout();
  onSubmit(payoutForm, async (values) => {
    await api('/me/payout', { method: 'PUT', body: values });
    await refreshMe();
    toast('Payout account saved.');
  });
  const kycForm = $('#kyc-form', app);
  if (kycForm) onSubmit(kycForm, async (values, form) => {
    if (!isCnic(values.cnic)) throw new Error('Enter your CNIC as 12345-1234567-1.');
    const body = new FormData();
    body.append('cnic', values.cnic);
    for (const field of ['front', 'back', 'selfie']) body.append(field, await compressPhoto(form.elements[field].files[0], { maxSide: 1800, maxBytes: 2_500_000 }), `${field}.webp`);
    await api('/me/kyc', { method: 'POST', body });
    toast('Submitted. We will notify you when it is reviewed.');
    profileView(app);
  });
  if (location.hash.includes('#verification') || location.hash.includes('#payout')) {
    document.getElementById(location.hash.split('#').pop())?.scrollIntoView();
  }
}

export async function notificationsView(app) {
  const { notifications } = await api('/notifications');
  mount(app, html`${pageHeader('Notifications')}
    ${notifications.length ? html`<ul class="notification-list">${notifications.map((item) => html`
      <li class="${item.read ? '' : 'unread'}"><a href="${item.link || '#/'}"><b>${item.title}</b>${item.body ? html`<span>${item.body}</span>` : ''}
        <small class="muted">${displayDateTime(item.at)}</small></a></li>`)}</ul>` : html`<p class="muted">You have no notifications.</p>`}`);
  if (notifications.some((item) => !item.read)) {
    await api('/notifications/read', { method: 'POST', body: {} });
    await refreshMe();
  }
}

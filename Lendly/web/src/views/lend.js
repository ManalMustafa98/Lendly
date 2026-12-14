import { conditions, displayDate, displayDateTime, localDateTime, money, percent, plural, toPaisa } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { navigate, refreshMe, state } from '../main.js';
import { $, $$, compressPhoto, confirmModal, errorBox, html, icon, mount, onSubmit, toast } from '../ui.js';
import { bookingRow } from './bookings.js';
import { emptyState, listingCard, pageHeader } from './components.js';

function verificationBanner() {
  const status = state.me.verificationStatus;
  if (status === 'verified') return '';
  const text = {
    unverified: 'Verify your CNIC to publish listings and receive payouts. It takes 2 minutes.',
    pending: 'Your CNIC verification is being reviewed. You can prepare listings meanwhile.',
    rejected: `Your verification was not approved${state.me.kycReason ? `: ${state.me.kycReason}` : ''}. Please submit again.`
  }[status];
  return html`<p class="notice ${status === 'pending' ? '' : 'warn'}">${icon('shield')} ${text}
    ${status !== 'pending' ? html` <a href="#/profile#verification">Verify now</a>` : ''}</p>`;
}

export async function dashboardView(app) {
  const [{ listings }, { bookings }, { totals }] = await Promise.all([
    api('/my/listings'), api('/my/bookings?role=owner'), api('/me/earnings')
  ]);
  const requests = bookings.filter((booking) => ['requested', 'accepted', 'payment_pending', 'confirmed', 'active', 'returned', 'in_dispute'].includes(booking.status));
  mount(app, html`
    <section class="owner-banner"><div><h1>Your lending</h1><p>List equipment, accept requests and get paid by Lendly.</p></div>
      <a class="button button-lime" href="#/lend/new">${icon('plus')} New listing</a></section>
    ${verificationBanner()}
    <div class="stat-row">
      <a class="stat" href="#/lend/earnings"><span>Upcoming earnings</span><b>${money(totals.upcoming)}</b><small>${plural(totals.upcomingCount, 'active booking')}</small></a>
      <a class="stat" href="#/lend/earnings"><span>Payouts pending</span><b>${money(totals.pending)}</b><small>Sent by Lendly after completion</small></a>
      <a class="stat" href="#/lend/earnings"><span>Paid out</span><b>${money(totals.paid)}</b><small>All time</small></a>
    </div>
    <section class="section"><div class="section-heading split"><h2>Bookings in progress</h2><a class="text-link" href="#/rentals?role=owner">All bookings ${icon('arrow')}</a></div>
      ${requests.length ? html`<div class="booking-list">${requests.map((booking) => bookingRow(booking, 'owner'))}</div>`
        : html`<p class="muted">No active requests or rentals.</p>`}</section>
    <section class="section"><div class="section-heading split"><h2>Your listings</h2><span class="count">${plural(listings.length, 'listing')}</span></div>
      ${listings.length ? html`<div class="card-grid">${listings.map((listing) => html`<div class="owner-listing">
          ${listingCard(listing)}
          <div class="owner-listing-bar"><span class="pill pill-${listing.status}">${listing.status}</span>
            ${listing.pendingRequests ? html`<span class="badge">${plural(listing.pendingRequests, 'request')}</span>` : ''}
            <a class="button button-quiet" href="#/lend/listings/${listing.id}">Edit</a></div></div>`)}</div>`
        : emptyState('box', 'No listings yet', 'Your first listing takes about 5 minutes.', html`<a class="button button-primary" href="#/lend/new">${icon('plus')} List equipment</a>`)}
    </section>`);
}

const rupees = (paisa) => (paisa ? Math.round(paisa / 100) : '');

function listingForm(listing = {}) {
  const meta = state.meta;
  const city = listing.city || state.me.city || 'Karachi';
  const plans = meta.protectionPlans;
  const selected = (value, current) => (value === current ? 'selected' : '');
  return html`<form id="listing-form" class="stack-lg">
    <section class="panel"><h2>The basics</h2><div class="owner-fields">
      <label class="full-field">Title<input name="title" required minlength="3" maxlength="120" value="${listing.title || ''}" placeholder="e.g. Canon EOS R6 with 24-105mm lens"></label>
      <label>Category<select name="category" required>${meta.categories.map(({ name }) => html`<option ${selected(name, listing.category)}>${name}</option>`)}</select></label>
      <label>Condition<select name="condition">${Object.entries(conditions).map(([value, label]) => html`<option value="${value}" ${selected(value, listing.condition || 'good')}>${label}</option>`)}</select></label>
      <label>Brand and model<input name="brandModel" maxlength="120" value="${listing.brandModel || ''}"></label>
      <label>Search tags <span class="label-hint">comma separated</span><input name="tags" maxlength="300" value="${listing.tags || ''}" placeholder="dslr, wedding, video"></label>
      <label class="full-field">Description<textarea name="description" rows="5" minlength="20" maxlength="4000" required>${listing.description || ''}</textarea></label>
      <label class="full-field">What's included <span class="label-hint">one per line</span><textarea name="included" rows="3">${(listing.included || []).join('\n')}</textarea></label>
    </div></section>
    <section class="panel"><h2>Location and handover</h2><div class="owner-fields">
      <label>City<select name="city" id="listing-city">${Object.keys(meta.cities).map((name) => html`<option ${selected(name, city)}>${name}</option>`)}</select></label>
      <label>Area<select name="area" id="listing-area">${meta.cities[city].map((area) => html`<option ${selected(area, listing.area)}>${area}</option>`)}</select></label>
      <label class="full-field">Pickup address <span class="label-hint">shown to the renter only after payment</span><input name="pickupAddress" maxlength="300" value="${listing.pickupAddress || ''}"></label>
      <label class="check"><input type="checkbox" name="pickupAvailable" ${listing.pickupAvailable === false ? '' : 'checked'}> Renter can pick up</label>
      <label class="check"><input type="checkbox" name="deliveryAvailable" ${listing.deliveryAvailable ? 'checked' : ''}> I can deliver</label>
      <label>Delivery fee <span class="label-hint">PKR</span><input type="number" name="deliveryFee" min="0" value="${rupees(listing.deliveryFee) || 0}"></label>
      <label>Delivery note<input name="deliveryNote" maxlength="300" value="${listing.deliveryNote || ''}" placeholder="e.g. within 10 km"></label>
    </div></section>
    <section class="panel"><h2>Pricing</h2><p class="muted">Set at least one rate. Lendly keeps ${percent(meta.fees.ownerCommissionBps)} commission; renters pay a separate ${percent(meta.fees.renterServiceFeeBps)} service fee.</p>
      <div class="owner-fields">
      <label>Hourly rate <span class="label-hint">PKR</span><input type="number" name="hourlyRate" min="1" value="${rupees(listing.hourlyRate)}"></label>
      <label>Daily rate <span class="label-hint">PKR</span><input type="number" name="dailyRate" min="1" value="${rupees(listing.dailyRate)}"></label>
      <label>Weekly rate <span class="label-hint">PKR</span><input type="number" name="weeklyRate" min="1" value="${rupees(listing.weeklyRate)}"></label>
      <label>Security deposit <span class="label-hint">PKR, refundable</span><input type="number" name="deposit" min="0" required value="${rupees(listing.deposit) || 0}"></label>
      <label>Minimum rental <span class="label-hint">hours</span><input type="number" name="minHours" min="1" value="${listing.minHours || 1}"></label>
      <label>Maximum rental <span class="label-hint">hours, optional</span><input type="number" name="maxHours" min="1" value="${listing.maxHours || ''}"></label>
      <label>Cancellation policy<select name="cancellationPolicy">${Object.entries(meta.cancellationPolicies).map(([value, policy]) =>
        html`<option value="${value}" ${selected(value, listing.cancellationPolicy || 'moderate')}>${policy.label}</option>`)}</select></label>
      <label class="check"><input type="checkbox" name="instantBook" ${listing.instantBook ? 'checked' : ''}> Instant book (no approval needed)</label>
      <label class="full-field">Rules for renters<textarea name="rules" rows="2" maxlength="2000">${listing.rules || ''}</textarea></label>
    </div></section>
    <section class="panel protect-panel"><h2>${icon('shield')} Lendly Protect</h2>
      <p>Protect your equipment against accidental damage and theft during rentals. Approved claims are paid from the renter's deposit first, then by Lendly Protect.</p>
      <label>Replacement value <span class="label-hint">PKR, what it would cost to replace</span><input type="number" name="replacementValue" min="100" required value="${rupees(listing.replacementValue)}"></label>
      <div class="plan-grid" role="radiogroup" aria-label="Protection plan">
        <label class="plan"><input type="radio" name="protectionPlan" value="" ${listing.protectionPlan ? '' : 'checked'}><b>No protection</b><span>Damage is settled from the security deposit only.</span></label>
        ${Object.entries(plans).map(([key, plan]) => html`<label class="plan"><input type="radio" name="protectionPlan" value="${key}" ${listing.protectionPlan === key ? 'checked' : ''}>
          <b>${plan.label}</b><span>${percent(plan.premium_bps)} of each rental · covers up to ${percent(plan.coverage_bps)} of value · ${percent(plan.deductible_bps)} deductible</span></label>`)}
      </div>
      <fieldset class="payer"><legend>Who pays the protection fee?</legend>
        <label class="check"><input type="radio" name="protectionPayer" value="owner" ${listing.protectionPayer !== 'renter' ? 'checked' : ''}> I pay it (deducted from my payout)</label>
        <label class="check"><input type="radio" name="protectionPayer" value="renter" ${listing.protectionPayer === 'renter' ? 'checked' : ''}> The renter pays it (added to their total)</label>
      </fieldset>
      <p class="small muted">Lendly Protect is a protection plan run by Lendly, not an insurance policy. <a href="#/protect">Read the terms</a>.</p>
    </section>
    ${errorBox()}
    <div class="row-actions"><button class="button button-primary" type="submit">${listing.id ? 'Save changes' : 'Save and add photos'}</button></div>
  </form>`;
}

function readListingForm(form) {
  const v = Object.fromEntries(new FormData(form));
  const optional = (value) => (value === '' || value === undefined ? null : toPaisa(value));
  return {
    title: v.title, category: v.category, condition: v.condition, brandModel: v.brandModel, tags: v.tags, description: v.description,
    included: String(v.included || '').split('\n').map((line) => line.trim()).filter(Boolean),
    city: v.city, area: v.area, pickupAddress: v.pickupAddress,
    pickupAvailable: form.elements.pickupAvailable.checked, deliveryAvailable: form.elements.deliveryAvailable.checked,
    deliveryFee: toPaisa(v.deliveryFee || 0), deliveryNote: v.deliveryNote,
    hourlyRate: optional(v.hourlyRate), dailyRate: optional(v.dailyRate), weeklyRate: optional(v.weeklyRate),
    deposit: toPaisa(v.deposit || 0), minHours: Number(v.minHours || 1), maxHours: v.maxHours ? Number(v.maxHours) : null,
    cancellationPolicy: v.cancellationPolicy, instantBook: form.elements.instantBook.checked, rules: v.rules,
    replacementValue: toPaisa(v.replacementValue), protectionPlan: v.protectionPlan || null, protectionPayer: v.protectionPlan ? v.protectionPayer : null
  };
}

export async function editorView(app, { id }) {
  const listing = id ? (await api(`/my/listings/${id}`)).listing : null;
  mount(app, html`
    <nav class="breadcrumbs"><a href="#/lend">${icon('back')} Your lending</a></nav>
    ${pageHeader(listing ? listing.title : 'List your equipment', listing ? html`Status: <span class="pill pill-${listing.status}">${listing.status}</span>${listing.statusReason ? ` · ${listing.statusReason}` : ''}` : 'Renters see this page. Clear photos and an honest description get more bookings.',
      listing ? html`<div class="row-actions">
        ${listing.status === 'active' ? html`<a class="button button-quiet" href="#/listings/${listing.id}">View</a><button class="button button-quiet" data-status="paused">Pause</button>` : ''}
        ${['draft', 'paused'].includes(listing.status) ? html`<button class="button button-primary" data-status="active">${icon('check')} Publish</button>` : ''}
        ${listing.status !== 'rejected' ? html`<button class="button button-danger-quiet" data-status="archived">Delete</button>` : ''}</div>` : '')}
    ${verificationBanner()}
    ${listing ? html`<section class="panel" id="photos"><h2>Photos <span class="count">${listing.photos.length} / 8</span></h2>
      <p class="muted">The first photo is the cover. Use daylight and show any wear honestly.</p>
      <div class="photo-manager">${listing.photos.map((photo, index) => html`<figure>
        <img src="${photo.url}" alt="Photo ${index + 1}">
        <figcaption>${index === 0 ? html`<b>Cover</b>` : html`<button type="button" class="link-button" data-cover="${photo.id}">Make cover</button>`}
          <button type="button" class="link-button danger" data-delete-photo="${photo.id}">Remove</button></figcaption></figure>`)}</div>
      ${listing.photos.length < 8 ? html`<form id="photo-form" class="row-actions start">
        <input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple required aria-label="Choose photos">
        <button class="button button-primary" type="submit">${icon('upload')} Upload</button>${errorBox()}</form>` : ''}
    </section>
    <section class="panel"><h2>Blocked dates</h2><p class="muted">Block times when the item is not available. Booked times are blocked automatically.</p>
      <ul class="plain">${listing.blocks.map((block) => html`<li>${displayDateTime(block.start)} – ${displayDateTime(block.end)} ${block.note ? `· ${block.note}` : ''}
        <button type="button" class="link-button danger" data-delete-block="${block.id}">Remove</button></li>`)}</ul>
      <form id="block-form" class="block-form"><label>From<input type="datetime-local" name="start" required></label>
        <label>To<input type="datetime-local" name="end" required></label><label>Note<input name="note" maxlength="200"></label>
        <button class="button button-quiet" type="submit">Block</button>${errorBox()}</form>
    </section>` : ''}
    ${listingForm(listing || {})}`);

  const form = $('#listing-form', app);
  $('#listing-city', form).addEventListener('change', (event) => {
    mount($('#listing-area', form), html`${state.meta.cities[event.target.value].map((area) => html`<option>${area}</option>`)}`);
  });
  onSubmit(form, async () => {
    const body = readListingForm(form);
    if (listing) {
      await api(`/listings/${listing.id}`, { method: 'PUT', body });
      toast('Saved.');
      editorView(app, { id: listing.id });
    } else {
      const created = await api('/listings', { method: 'POST', body });
      toast('Saved as a draft. Add photos, then publish.');
      navigate(`#/lend/listings/${created.id}`);
    }
  });
  if (!listing) return;
  const reload = () => editorView(app, { id: listing.id });

  $$('[data-status]', app).forEach((button) => button.addEventListener('click', async () => {
    const status = button.dataset.status;
    if (status === 'archived' && !(await confirmModal('Delete this listing?', 'It will be hidden from renters and your dashboard.', { confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api(`/listings/${listing.id}/status`, { method: 'POST', body: { status } });
      toast({ active: 'Published! Renters can now find it.', paused: 'Paused.', archived: 'Deleted.' }[status]);
      if (status === 'archived') navigate('#/lend'); else reload();
    } catch (error) {
      toast(error.message, { error: true });
    }
  }));
  const photoForm = $('#photo-form', app);
  if (photoForm) onSubmit(photoForm, async () => {
    const files = [...photoForm.elements.photos.files].slice(0, 8 - listing.photos.length);
    const body = new FormData();
    for (const file of files) body.append('photos', await compressPhoto(file), 'photo.webp');
    await api(`/listings/${listing.id}/photos`, { method: 'POST', body });
    toast(`${plural(files.length, 'photo')} added.`);
    reload();
  });
  $$('[data-delete-photo]', app).forEach((button) => button.addEventListener('click', async () => {
    await api(`/listings/${listing.id}/photos/${button.dataset.deletePhoto}`, { method: 'DELETE' }).catch((error) => toast(error.message, { error: true }));
    reload();
  }));
  $$('[data-cover]', app).forEach((button) => button.addEventListener('click', async () => {
    const ids = [button.dataset.cover, ...listing.photos.map((photo) => photo.id).filter((photoId) => photoId !== button.dataset.cover)];
    await api(`/listings/${listing.id}/photos/order`, { method: 'PUT', body: { ids } }).catch((error) => toast(error.message, { error: true }));
    reload();
  }));
  onSubmit($('#block-form', app), async (values) => {
    await api(`/listings/${listing.id}/blocks`, { method: 'POST', body: values });
    toast('Dates blocked.');
    reload();
  });
  $$('[data-delete-block]', app).forEach((button) => button.addEventListener('click', async () => {
    await api(`/listings/${listing.id}/blocks/${button.dataset.deleteBlock}`, { method: 'DELETE' }).catch((error) => toast(error.message, { error: true }));
    reload();
  }));
  const now = localDateTime(Date.now());
  $$('#block-form input[type="datetime-local"]', app).forEach((input) => { input.min = now; });
  await refreshMe();
}

export async function earningsView(app) {
  const { totals, payouts } = await api('/me/earnings');
  const payout = state.me.payout;
  mount(app, html`<nav class="breadcrumbs"><a href="#/lend">${icon('back')} Your lending</a></nav>
    ${pageHeader('Earnings', 'Lendly pays you after each rental is completed.')}
    <div class="stat-row">
      <div class="stat"><span>Upcoming</span><b>${money(totals.upcoming)}</b><small>Paid bookings not yet completed</small></div>
      <div class="stat"><span>Pending payout</span><b>${money(totals.pending)}</b><small>Being sent to your account</small></div>
      <div class="stat"><span>Paid out</span><b>${money(totals.paid)}</b><small>All time</small></div>
    </div>
    <p class="notice">${icon('wallet')} ${payout ? html`Payouts go to your ${payout.method === 'bank' ? `${payout.bankName} account ${payout.account}` : `${payout.method === 'jazzcash' ? 'JazzCash' : 'Easypaisa'} ${payout.account}`}.`
      : html`Add a payout account to receive money.`} <a href="#/profile#payout">${payout ? 'Change' : 'Add payout account'}</a></p>
    <section class="panel"><h2>Payouts</h2>${payouts.length ? html`<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Booking</th><th>Amount</th><th>Status</th><th>Reference</th><th>Date</th></tr></thead>
      <tbody>${payouts.map((row) => html`<tr><td><a href="#/bookings/${row.bookingId}">${row.code}</a><br><span class="small muted">${row.title}</span></td>
        <td>${money(row.amount)}</td><td><span class="pill pill-${row.status}">${row.status}</span></td><td>${row.reference || '—'}</td>
        <td>${displayDate(row.paidAt || row.createdAt)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">No payouts yet.</p>`}</section>`);
}

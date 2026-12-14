import { displayDateTime, money, percent, plural, toPaisa } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { navigate, refreshMe, state } from '../main.js';
import { $, closeModal, compressPhoto, confirmModal, errorBox, html, icon, mount, onSubmit, openModal, stars, toast } from '../ui.js';
import { emptyState, moneyRows, pageHeader, statusLabel, statusPill } from './components.js';

export function bookingRow(booking, role) {
  return html`<a class="booking-row" href="#/bookings/${booking.id}">
    <div class="thumb">${booking.coverUrl ? html`<img src="${booking.coverUrl}" alt="" loading="lazy">` : icon('box')}</div>
    <div class="grow"><h3>${booking.listingTitle}</h3>
      <p class="muted">${displayDateTime(booking.start)} → ${displayDateTime(booking.end)}</p>
      <p class="muted small">${booking.code} · ${role === 'owner' ? 'Renter' : 'Owner'}: ${booking.otherName}</p></div>
    <div class="end">${statusPill(booking.status)}<b>${money(booking.total)}</b><span class="muted small">${role === 'owner' ? 'your payout' : 'total'}</span></div>
  </a>`;
}

export async function myBookingsView(app, _params, query) {
  const role = query.role === 'owner' ? 'owner' : 'renter';
  const { bookings } = await api(`/my/bookings?role=${role}`);
  mount(app, html`${pageHeader(role === 'owner' ? 'Bookings of your equipment' : 'Your rentals', role === 'owner' ? 'Requests and rentals of items you lend.' : 'Everything you have booked on Lendly.')}
    <div class="tabs" role="tablist">
      <a role="tab" href="#/rentals" aria-selected="${role === 'renter'}">I'm renting</a>
      <a role="tab" href="#/rentals?role=owner" aria-selected="${role === 'owner'}">I'm lending</a>
    </div>
    ${bookings.length ? html`<div class="booking-list">${bookings.map((booking) => bookingRow(booking, role))}</div>`
      : emptyState('calendar', role === 'owner' ? 'No bookings yet' : 'No rentals yet',
        role === 'owner' ? 'When someone books your equipment it shows up here.' : 'Find something to rent and it will show up here.',
        html`<a class="button button-primary" href="${role === 'owner' ? '#/lend/new' : '#/search'}">${role === 'owner' ? 'List equipment' : 'Browse equipment'}</a>`)}`);
}

const stepOrder = ['requested', 'accepted', 'confirmed', 'active', 'returned', 'completed'];
const stepNames = { requested: 'Requested', accepted: 'Accepted', confirmed: 'Paid', active: 'Picked up', returned: 'Returned', completed: 'Completed' };

function progress(booking) {
  const reached = new Set(booking.events.map((event) => (event.status === 'payment_pending' ? 'accepted' : event.status)));
  if (['declined', 'expired', 'cancelled'].includes(booking.status)) return '';
  return html`<ol class="progress">${stepOrder.map((step) => html`<li class="${reached.has(step) ? 'done' : ''} ${booking.status === step ? 'current' : ''}">${stepNames[step]}</li>`)}</ol>`;
}

function nextStepText(booking) {
  const r = booking.role;
  const texts = {
    requested: r === 'owner' ? 'Accept or decline within 24 hours.' : 'Waiting for the owner to accept. You pay only after they accept.',
    accepted: r === 'renter' ? 'Pay within 48 hours to confirm your booking.' : 'Waiting for the renter to pay.',
    payment_pending: 'Lendly is verifying the bank transfer. This usually takes a few business hours.',
    confirmed: 'At pickup, check the item together and both confirm the pickup checklist.',
    active: 'When the item comes back, check it together and both confirm the return checklist.',
    returned: r === 'owner' ? 'You have 48 hours to report damage. After that the rental completes and your payout is scheduled.' : 'If there are no issues within 48 hours, your deposit is refunded automatically.',
    in_dispute: 'Lendly is reviewing a claim on this booking. Both sides can add their account below.',
    completed: 'This rental is complete. Leave a review to help others.',
    declined: booking.statusReason || 'The owner declined this request.',
    expired: 'This booking expired.',
    cancelled: booking.statusReason || 'This booking was cancelled.'
  };
  return texts[booking.status];
}

export async function bookingView(app, { id }, _query, { isCurrent }) {
  const { booking } = await api(`/bookings/${id}`);
  const m = booking.money;
  const r = booking.role;
  const party = r === 'owner' ? booking.renter : booking.owner;
  const has = (action) => booking.actions.includes(action);
  const reload = () => bookingView(app, { id }, _query, { isCurrent });

  mount(app, html`
    <nav class="breadcrumbs"><a href="${r === 'owner' ? '#/rentals?role=owner' : '#/rentals'}">${icon('back')} ${r === 'owner' ? 'Lending bookings' : 'Your rentals'}</a></nav>
    <header class="page-header"><div><p class="muted">${booking.code}</p><h1><a href="#/listings/${booking.listingId}">${booking.listingTitle}</a></h1></div>${statusPill(booking.status)}</header>
    ${progress(booking)}
    <p class="notice">${icon('clock')} ${nextStepText(booking)}</p>
    <div class="detail-layout">
      <div class="stack-lg">
        <section class="panel actions-panel">${actionButtons(booking)}</section>
        <section class="panel"><h2>Rental details</h2>
          <dl class="facts">
            <div><dt>Pickup</dt><dd>${displayDateTime(booking.start)} PKT</dd></div>
            <div><dt>Return</dt><dd>${displayDateTime(booking.end)} PKT</dd></div>
            <div><dt>Duration</dt><dd>${plural(booking.amount, booking.unit)}</dd></div>
            <div><dt>${booking.delivery ? 'Delivery' : 'Pickup'} area</dt><dd>${booking.location.area}, ${booking.location.city}</dd></div>
            ${booking.location.pickupAddress ? html`<div class="span2"><dt>Pickup address</dt><dd>${booking.location.pickupAddress}</dd></div>` : ''}
            <div><dt>${r === 'owner' ? 'Renter' : 'Owner'}</dt><dd>${party.name} ${party.verified ? html`<span class="verified">${icon('check')} verified</span>` : ''}</dd></div>
            <div><dt>Phone</dt><dd>${party.phone || html`<span class="muted">Shown after payment</span>`}</dd></div>
            ${booking.note ? html`<div class="span2"><dt>Renter's note</dt><dd>${booking.note}</dd></div>` : ''}
          </dl>
        </section>
        ${booking.claims.length ? html`<section class="panel"><h2>Claims</h2>${booking.claims.map((claim) => html`
          <article class="claim">
            <p><b>${claim.kind === 'damage' ? 'Damage claim by owner' : 'Issue reported by renter'}</b> · ${money(claim.amountClaimed)} · ${statusPill(claim.status === 'open' ? 'in_dispute' : 'completed')}</p>
            <p class="prewrap">${claim.description}</p>
            ${claim.evidence.length ? html`<div class="evidence">${claim.evidence.map((url) => html`<a href="${url}" target="_blank" rel="noopener">${icon('upload')} Evidence</a>`)}</div>` : ''}
            ${claim.response ? html`<p class="reply"><b>Response:</b> ${claim.response}</p>` : ''}
            ${claim.status !== 'open' ? html`<p class="notice">${claim.status === 'approved' ? 'Approved' : 'Rejected'}: ${claim.decisionNote}
              ${claim.fromDeposit ? html` · ${money(claim.fromDeposit)} from deposit` : ''}${claim.fromProtection ? html` · ${money(claim.fromProtection)} from Lendly Protect` : ''}${claim.refundToRenter ? html` · ${money(claim.refundToRenter)} refunded to renter` : ''}</p>` : ''}
          </article>`)}</section>` : ''}
        ${booking.checklists.length || booking.photos.length ? html`<section class="panel"><h2>Pickup and return records</h2>
          <ul class="plain">${booking.checklists.map((item) => html`<li>${icon('check')} ${item.party === 'owner' ? 'Owner' : 'Renter'} confirmed ${item.stage === 'handover' ? 'pickup' : 'return'} · ${displayDateTime(item.at)}${item.notes ? html` — “${item.notes}”` : ''}</li>`)}</ul>
          ${booking.photos.length ? html`<div class="photo-strip">${booking.photos.map((photo) => html`<a href="${photo.url}" target="_blank" rel="noopener"><img src="${photo.url}" alt="${photo.stage} photo" loading="lazy"></a>`)}</div>` : ''}
        </section>` : ''}
        ${booking.myReview || booking.theirReview ? html`<section class="panel"><h2>Reviews</h2>
          ${booking.myReview ? html`<p>${stars(booking.myReview.rating)} <b>You:</b> ${booking.myReview.body}</p>` : ''}
          ${booking.theirReview ? html`<p>${stars(booking.theirReview.rating)} <b>${party.name}:</b> ${booking.theirReview.body}</p>`
            : booking.myReview ? html`<p class="muted">Their review becomes visible when they submit theirs, or after 14 days.</p>` : ''}</section>` : ''}
        ${r !== 'admin' ? html`<section class="panel"><h2>Messages</h2>
          <div class="thread" id="thread" aria-live="polite"></div>
          <form id="message-form" class="message-form"><label class="sr-only" for="message-body">Message</label>
            <textarea id="message-body" name="body" rows="2" maxlength="2000" placeholder="Write a message…" required></textarea>
            <button class="button button-primary" type="submit">Send</button></form>
          ${!['confirmed', 'active', 'returned', 'in_dispute', 'completed'].includes(booking.status)
            ? html`<p class="muted small">Phone numbers are hidden until the booking is paid, to keep both of you protected.</p>` : ''}
        </section>` : ''}
      </div>
      <aside class="stack-lg">
        <section class="panel"><h2>${r === 'owner' ? 'Your earnings' : 'Price'}</h2>
          ${moneyRows([
            [`${money(m.rate)} × ${plural(booking.amount, booking.unit)}`, money(m.subtotal)],
            m.deliveryFee ? ['Delivery', money(m.deliveryFee)] : null,
            m.serviceFee !== null ? [`Service fee (${percent(m.rates.serviceFeeBps)})`, money(m.serviceFee)] : null,
            m.tax ? ['Tax on fees', money(m.tax)] : null,
            m.commission !== null ? [`Lendly commission (${percent(m.rates.commissionBps)})`, `− ${money(m.commission)}`] : null,
            m.premium && (m.premiumPayer === 'renter' ? r !== 'owner' : r !== 'renter') ? [`Lendly Protect`, m.premiumPayer === 'owner' ? `− ${money(m.premium)}` : money(m.premium)] : null,
            r !== 'owner' ? ['Security deposit (refundable)', money(m.deposit)] : null,
            m.renterTotal !== null ? ['Renter pays', money(m.renterTotal), r !== 'owner'] : null,
            m.ownerPayout !== null ? ['Owner receives', money(m.ownerPayout), r === 'owner'] : null
          ])}
          ${booking.protection ? html`<p class="small muted">${icon('shield')} Lendly Protect ${booking.protection.terms.label}: covers up to ${percent(booking.protection.terms.coverage_bps)} of ${money(booking.protection.replacementValue)}, ${percent(booking.protection.terms.deductible_bps)} deductible.</p>` : ''}
          <p class="small muted">Cancellation: ${state.meta.cancellationPolicies[booking.cancellationPolicy].summary}</p>
        </section>
        ${booking.payments.length ? html`<section class="panel"><h2>Payments</h2><ul class="plain">${booking.payments.map((payment) => html`
          <li><a href="#/payments/${payment.id}">${payment.method === 'card' ? 'Card' : 'Bank transfer'} · ${money(payment.amount)}</a>
            <span class="pill pill-${payment.status}">${payment.status.replace('_', ' ')}</span>${payment.reason ? html`<br><span class="small muted">${payment.reason}</span>` : ''}</li>`)}</ul></section>` : ''}
        ${booking.refunds.length ? html`<section class="panel"><h2>Refunds</h2><ul class="plain">${booking.refunds.map((refund) => html`
          <li>${money(refund.amount)} · ${refund.reason} · <b>${refund.status === 'processed' ? `sent (${refund.reference})` : 'being processed'}</b></li>`)}</ul></section>` : ''}
        ${booking.payout ? html`<section class="panel"><h2>Payout</h2><p>${money(booking.payout.amount)} · <b>${booking.payout.status === 'paid' ? `sent (${booking.payout.reference})` : 'scheduled'}</b></p></section>` : ''}
        <section class="panel"><h2>History</h2><ol class="timeline">${booking.events.map((event) => html`
          <li><b>${statusLabel(event.status)}</b><span class="muted small">${displayDateTime(event.at)}${event.note ? ` · ${event.note}` : ''}</span></li>`)}</ol></section>
      </aside>
    </div>`);

  wireActions(app, booking, reload);
  if (r !== 'admin') wireMessages(app, booking, isCurrent);
}

function actionButtons(booking) {
  const has = (action) => booking.actions.includes(action);
  const buttons = [
    has('accept') && html`<button class="button button-primary" data-action="accept">${icon('check')} Accept request</button>`,
    has('decline') && html`<button class="button button-quiet" data-action="decline">Decline</button>`,
    has('pay') && html`<a class="button button-primary" href="#/pay/${booking.id}">${icon('card')} Pay ${money(booking.money.renterTotal)}</a>`,
    has('handover') && html`<button class="button button-primary" data-action="handover">${icon('check')} Confirm pickup</button>`,
    has('return') && html`<button class="button button-primary" data-action="return">${icon('check')} Confirm return</button>`,
    has('claim') && html`<button class="button button-quiet" data-action="claim">${icon('alert')} ${booking.role === 'owner' ? 'Report damage' : 'Report a problem'}</button>`,
    has('respond') && html`<button class="button button-primary" data-action="respond">Respond to claim</button>`,
    has('review') && html`<button class="button button-primary" data-action="review">${icon('star')} Leave a review</button>`,
    has('cancel') && html`<button class="button button-danger-quiet" data-action="cancel">Cancel booking</button>`
  ].filter(Boolean);
  return buttons.length ? html`<div class="row-actions start">${buttons}</div>` : html`<p class="muted">No actions needed from you right now.</p>`;
}

function wireActions(app, booking, reload) {
  const run = async (work, message) => {
    try {
      await work();
      if (message) toast(message);
      await refreshMe();
      await reload();
    } catch (error) {
      toast(error.message, { error: true });
    }
  };
  app.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', async () => {
    const action = button.dataset.action;
    if (action === 'accept') run(() => api(`/bookings/${booking.id}/accept`, { method: 'POST', body: {} }), 'Accepted. The renter has 48 hours to pay.');
    if (action === 'decline') {
      const reason = await confirmModal('Decline this request?', 'The renter will be told. A short reason helps them.', { confirmLabel: 'Decline', danger: true, reasonLabel: 'Reason' });
      if (reason) run(() => api(`/bookings/${booking.id}/decline`, { method: 'POST', body: { reason } }), 'Request declined.');
    }
    if (action === 'cancel') {
      const preview = booking.cancellationPreview;
      const message = preview ? `You will be refunded ${money(preview.total)} (deposit included) under the ${booking.cancellationPolicy} policy.`
        : booking.role === 'owner' && booking.status === 'confirmed' ? 'The renter gets a full refund. Cancelling paid bookings hurts your reputation.' : 'No payment has been taken.';
      const reason = await confirmModal('Cancel this booking?', message, { confirmLabel: 'Cancel booking', danger: true, reasonLabel: 'Reason' });
      if (reason) run(() => api(`/bookings/${booking.id}/cancel`, { method: 'POST', body: { reason } }), 'Booking cancelled.');
    }
    if (action === 'handover' || action === 'return') checklistModal(booking, action, () => run(async () => {}, null));
    if (action === 'claim') claimModal(booking, () => run(async () => {}, null));
    if (action === 'respond') {
      const claim = booking.claims.find((item) => item.status === 'open');
      openModal('Respond to the claim', html`<form id="respond-form" class="stack"><p class="prewrap">${claim.description}</p>
        <label>Your side<textarea name="response" rows="5" minlength="5" maxlength="3000" required></textarea></label>${errorBox()}
        <button class="button button-primary" type="submit">Send response</button></form>`, {
        onMount: (root) => onSubmit($('#respond-form', root), async ({ response }) => {
          await api(`/claims/${claim.id}/respond`, { method: 'POST', body: { response } });
          closeModal();
          run(async () => {}, 'Response sent to Lendly.');
        })
      });
    }
    if (action === 'review') {
      openModal('Leave a review', html`<form id="review-form" class="stack">
        <fieldset class="rating-input"><legend>Rating</legend>${[5, 4, 3, 2, 1].map((value) => html`
          <label><input type="radio" name="rating" value="${value}" ${value === 5 ? 'checked' : ''} required> ${'★'.repeat(value)}</label>`)}</fieldset>
        <label>Review <span class="label-hint">optional</span><textarea name="body" rows="4" maxlength="2000"></textarea></label>${errorBox()}
        <button class="button button-primary" type="submit">Submit review</button></form>`, {
        onMount: (root) => onSubmit($('#review-form', root), async ({ rating, body }) => {
          await api(`/bookings/${booking.id}/reviews`, { method: 'POST', body: { rating: Number(rating), body } });
          closeModal();
          run(async () => {}, 'Thanks for your review.');
        })
      });
    }
  }));
}

function checklistModal(booking, stage, done) {
  const items = booking.checklistItems[stage === 'handover' ? 'handover' : 'return'];
  openModal(stage === 'handover' ? 'Confirm pickup' : 'Confirm return', html`<form id="checklist-form" class="stack">
    <p>Check the item together. Both of you confirm; photos protect both sides if there is a dispute later.</p>
    ${items.map((item) => html`<label class="check"><input type="checkbox" name="item" value="${item}"> ${item}</label>`)}
    <label>Photos <span class="label-hint">up to 6</span><input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple></label>
    <label>Notes <span class="label-hint">optional</span><textarea name="notes" rows="2" maxlength="1000" placeholder="e.g. small scratch on left side, already there"></textarea></label>
    ${errorBox()}<button class="button button-primary" type="submit">Confirm ${stage === 'handover' ? 'pickup' : 'return'}</button></form>`, {
    onMount: (root) => onSubmit($('#checklist-form', root), async (_values, form) => {
      const checked = new Set([...form.querySelectorAll('[name="item"]:checked')].map((input) => input.value));
      const body = new FormData();
      body.append('items', JSON.stringify(Object.fromEntries(items.map((item) => [item, checked.has(item)]))));
      body.append('notes', form.elements.notes.value);
      const files = [...form.elements.photos.files].slice(0, 6);
      for (const file of files) body.append('photos', await compressPhoto(file, { maxSide: 1400, maxBytes: 900 * 1024 }), 'photo.webp');
      await api(`/bookings/${booking.id}/checklist/${stage}`, { method: 'POST', body });
      closeModal();
      toast('Confirmed.');
      done();
    })
  });
}

function claimModal(booking, done) {
  const owner = booking.role === 'owner';
  openModal(owner ? 'Report damage' : 'Report a problem', html`<form id="claim-form" class="stack">
    <p>${owner ? (booking.protection ? 'This rental has Lendly Protect. Approved damage is paid from the deposit first, then by Lendly Protect up to the plan limits.'
      : 'Approved damage is paid from the renter’s security deposit.') : 'Tell us what went wrong (for example, the item did not work or was not as described). Lendly reviews every report.'}</p>
    <label>What happened?<textarea name="description" rows="5" minlength="10" maxlength="3000" required></textarea></label>
    <label>${owner ? 'Repair or replacement cost' : 'Refund you are asking for'} <span class="label-hint">PKR</span><input type="number" name="amount" min="1" step="1" required></label>
    <label>Evidence ${owner ? '' : html`<span class="label-hint">optional</span>`}<input type="file" name="evidence" accept="image/jpeg,image/png,image/webp,application/pdf" multiple ${owner ? 'required' : ''}></label>
    ${errorBox()}<button class="button button-primary" type="submit">Submit to Lendly</button></form>`, {
    onMount: (root) => onSubmit($('#claim-form', root), async (values, form) => {
      const body = new FormData();
      body.append('description', values.description);
      body.append('amount', String(toPaisa(values.amount)));
      for (const file of [...form.elements.evidence.files].slice(0, 6)) {
        body.append('evidence', file.type === 'application/pdf' ? file : await compressPhoto(file), file.type === 'application/pdf' ? file.name : 'evidence.webp');
      }
      await api(`/bookings/${booking.id}/claims`, { method: 'POST', body });
      closeModal();
      toast('Submitted. Lendly will review it and contact both of you.');
      done();
    })
  });
}

function wireMessages(app, booking, isCurrent) {
  const thread = $('#thread', app);
  let lastId = 0;
  const append = (messages) => {
    if (!messages.length && !lastId) mount(thread, html`<p class="muted">No messages yet.</p>`);
    if (messages.length && !lastId) thread.innerHTML = '';
    for (const message of messages) {
      lastId = message.id;
      thread.insertAdjacentHTML('beforeend', html`<div class="message ${message.mine ? 'mine' : ''}"><p>${message.body}</p>
        <span class="small muted">${message.mine ? 'You' : message.sender} · ${displayDateTime(message.at)}</span></div>`.toString());
    }
    if (messages.length) thread.scrollTop = thread.scrollHeight;
  };
  const poll = async () => {
    if (!isCurrent() || !thread.isConnected) return;
    try {
      append((await api(`/bookings/${booking.id}/messages?after=${lastId}`)).messages);
    } catch { /* keep polling */ }
    setTimeout(poll, 12_000);
  };
  poll();
  onSubmit($('#message-form', app), async ({ body }, form) => {
    const result = await api(`/bookings/${booking.id}/messages`, { method: 'POST', body: { body } });
    form.reset();
    if (result.masked) toast('Phone numbers are hidden until the booking is paid.');
    append((await api(`/bookings/${booking.id}/messages?after=${lastId}`)).messages);
  });
}

export { navigate };

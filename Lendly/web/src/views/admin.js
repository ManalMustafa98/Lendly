import { dateNearToday, displayDate, displayDateTime, money, percent, toPaisa } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { navigate } from '../main.js';
import { $, $$, confirmModal, errorBox, html, icon, loading, mount, onSubmit, openModal, closeModal, toast } from '../ui.js';
import { pageHeader, statusLabel, statusPill } from './components.js';

const sections = [
  ['', 'Dashboard'], ['kyc', 'Verifications'], ['payments', 'Bank transfers'], ['payouts', 'Payouts'], ['refunds', 'Refunds'],
  ['claims', 'Claims'], ['reports', 'Reports'], ['bookings', 'Bookings'], ['listings', 'Listings'], ['users', 'Users'], ['settings', 'Settings']
];

export async function adminView(app, { section = '' }, query) {
  const views = { '': dashboard, kyc, payments, payouts, refunds, claims, reports, bookings, listings, users, settings };
  const view = views[section];
  if (!view) return navigate('#/admin');
  const { queues } = await api('/admin/stats');
  mount(app, html`${pageHeader('Admin', 'Run the Lendly marketplace.')}
    <nav class="tabs admin-tabs" aria-label="Admin sections">${sections.map(([key, label]) => html`
      <a href="#/admin${key ? `/${key}` : ''}" aria-current="${key === section ? 'page' : 'false'}">${label}${queues[key] ? html` <b class="badge">${queues[key]}</b>` : ''}</a>`)}</nav>
    <div id="admin-body">${loading()}</div>`);
  const body = $('#admin-body', app);
  const reload = () => adminView(app, { section }, query);
  await view(body, query, reload);
}

async function act(promise, message, reload) {
  try {
    await promise;
    toast(message);
    closeModal();
    await reload();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

async function dashboard(body, query) {
  const from = query.from || dateNearToday(-30);
  const to = query.to || dateNearToday(1);
  const [{ stats, bookingsByStatus, queues }, ledger] = await Promise.all([api(`/admin/stats?from=${from}&to=${to}`), api('/admin/ledger')]);
  mount(body, html`
    <form class="row-actions start" id="range-form"><label>From<input type="date" name="from" value="${from}"></label>
      <label>To<input type="date" name="to" value="${to}"></label><button class="button button-quiet" type="submit">Update</button></form>
    <div class="stat-row">
      <div class="stat"><span>Gross bookings (GMV)</span><b>${money(stats.gmv)}</b><small>${stats.paid_bookings} paid bookings</small></div>
      <div class="stat"><span>Lendly revenue</span><b>${money(stats.revenue)}</b><small>Commission ${money(stats.commission)} · Fees ${money(stats.service_fees)}</small></div>
      <div class="stat"><span>Lendly Protect</span><b>${money(stats.premiums)}</b><small>Claims paid ${money(stats.claims_paid)}</small></div>
      <div class="stat"><span>Users</span><b>${stats.total_users}</b><small>${stats.new_users} new · ${stats.active_listings} active listings</small></div>
    </div>
    <div class="detail-layout">
      <section class="panel"><h2>Bookings by status</h2><ul class="plain">${Object.entries(bookingsByStatus).map(([status, count]) => html`<li>${statusPill(status)} ${count}</li>`)}</ul>
        ${Object.keys(bookingsByStatus).length ? '' : html`<p class="muted">No bookings in this period.</p>`}</section>
      <section class="panel"><h2>Money held</h2><dl class="money-rows">
        <div><dt>Cash held by Lendly</dt><dd>${money(stats.cash)}</dd></div>
        <div><dt>Owed to owners</dt><dd>${money(stats.owed_to_owners)}</dd></div>
        <div><dt>Deposits held</dt><dd>${money(stats.deposits_held)}</dd></div>
        <div><dt>Ledger</dt><dd>${ledger.unbalancedTransactions ? html`<b class="danger">${ledger.unbalancedTransactions} unbalanced</b>` : 'Balanced ✓'}</dd></div></dl>
        <h3>Queues</h3><ul class="plain">${Object.entries(queues).map(([key, count]) => html`<li><a href="#/admin/${key}">${key}</a>: ${count}</li>`)}</ul></section>
    </div>`);
  onSubmit($('#range-form', body), async (values) => navigate(`#/admin?from=${values.from}&to=${values.to}`));
}

async function kyc(body, _query, reload) {
  const { items } = await api('/admin/kyc');
  mount(body, items.length ? html`<div class="queue">${items.map((item) => html`<article class="panel queue-item">
    <h3>${item.name} <span class="muted small">${item.email} · ${item.phone} · ${item.city || 'no city'}</span></h3>
    <p>CNIC ending <b>${item.cnicLast4}</b> · submitted ${displayDateTime(item.at)}</p>
    <div class="kyc-images">${[['front', 'Front'], ['back', 'Back'], ['selfie', 'Selfie']].map(([key, label]) => html`<a href="${item[key]}" target="_blank" rel="noopener"><img src="${item[key]}" alt="${label}"><span>${label}</span></a>`)}</div>
    <div class="row-actions start"><button class="button button-primary" data-approve="${item.id}">Approve</button><button class="button button-danger-quiet" data-reject="${item.id}">Reject</button></div>
  </article>`)}</div>` : html`<p class="muted">No verifications waiting.</p>`);
  $$('[data-approve]', body).forEach((button) => button.addEventListener('click', () =>
    act(api(`/admin/kyc/${button.dataset.approve}`, { method: 'POST', body: { decision: 'approve' } }), 'Verified.', reload)));
  $$('[data-reject]', body).forEach((button) => button.addEventListener('click', async () => {
    const reason = await confirmModal('Reject verification', 'The user will see this reason.', { confirmLabel: 'Reject', danger: true, reasonLabel: 'Reason' });
    if (reason) act(api(`/admin/kyc/${button.dataset.reject}`, { method: 'POST', body: { decision: 'reject', reason } }), 'Rejected.', reload);
  }));
}

async function payments(body, _query, reload) {
  const { items } = await api('/admin/payments');
  mount(body, items.length ? html`<div class="queue">${items.map((item) => html`<article class="panel queue-item">
    <h3>${money(item.amount)} · <code>${item.reference}</code></h3>
    <p>${item.payer} (${item.email}) for <a href="#/bookings/${item.bookingId}">${item.bookingCode}</a> · ${item.title}</p>
    <p>Sender: <b>${item.senderName}</b> · Transaction ID: <b>${item.transferTxnId}</b> · ${displayDateTime(item.at)}</p>
    ${item.receiptUrl ? html`<p><a href="${item.receiptUrl}" target="_blank" rel="noopener">${icon('upload')} Open receipt</a></p>` : ''}
    <p class="small muted">Check that the amount and the reference appear in Lendly's bank statement before approving.</p>
    <div class="row-actions start"><button class="button button-primary" data-approve="${item.id}">Mark received</button><button class="button button-danger-quiet" data-reject="${item.id}">Not received</button></div>
  </article>`)}</div>` : html`<p class="muted">No transfers waiting.</p>`);
  $$('[data-approve]', body).forEach((button) => button.addEventListener('click', () =>
    act(api(`/admin/payments/${button.dataset.approve}`, { method: 'POST', body: { decision: 'approve' } }), 'Payment confirmed; booking is confirmed.', reload)));
  $$('[data-reject]', body).forEach((button) => button.addEventListener('click', async () => {
    const reason = await confirmModal('Transfer not received', 'The renter will be asked to pay again.', { confirmLabel: 'Reject', danger: true, reasonLabel: 'Reason' });
    if (reason) act(api(`/admin/payments/${button.dataset.reject}`, { method: 'POST', body: { decision: 'reject', reason } }), 'Payment rejected.', reload);
  }));
}

function referencePrompt(title, text, url, message, reload) {
  openModal(title, html`<form id="reference-form" class="stack"><p>${text}</p>
    <label>Transfer reference<input name="reference" required minlength="3" maxlength="120"></label>${errorBox()}
    <button class="button button-primary" type="submit">Confirm</button></form>`, {
    onMount: (root) => onSubmit($('#reference-form', root), async ({ reference }) => act(api(url, { method: 'POST', body: { reference } }), message, reload))
  });
}

async function payouts(body, query, reload) {
  const status = query.status === 'paid' ? 'paid' : 'pending';
  const { items } = await api(`/admin/payouts?status=${status}`);
  const destination = (d) => d.method ? `${d.method === 'bank' ? `${d.bankName} · ${d.account}` : `${d.method} · ${d.account}`} · ${d.accountTitle}` : 'No payout account yet';
  mount(body, html`<p><a href="#/admin/payouts${status === 'paid' ? '' : '?status=paid'}">${status === 'paid' ? 'Show pending' : 'Show paid'}</a></p>
    ${items.length ? html`<div class="table-wrap"><table class="data-table"><thead><tr><th>Owner</th><th>Booking</th><th>Amount</th><th>Send to</th><th></th></tr></thead>
    <tbody>${items.map((item) => html`<tr><td>${item.owner}<br><span class="small muted">${item.phone}</span></td>
      <td><a href="#/bookings/${item.bookingId}">${item.bookingCode}</a></td><td><b>${money(item.amount)}</b></td>
      <td>${destination(item.destination)}</td>
      <td>${item.status === 'pending' ? html`<button class="button button-primary" data-paid="${item.id}">Mark paid</button>` : item.reference}</td></tr>`)}</tbody></table></div>`
    : html`<p class="muted">Nothing here.</p>`}`);
  $$('[data-paid]', body).forEach((button) => button.addEventListener('click', () =>
    referencePrompt('Mark payout as paid', 'Send the money from Lendly’s bank account first, then enter the transfer reference.', `/admin/payouts/${button.dataset.paid}/paid`, 'Payout marked as paid.', reload)));
}

async function refunds(body, query, reload) {
  const status = query.status === 'processed' ? 'processed' : 'pending';
  const { items } = await api(`/admin/refunds?status=${status}`);
  mount(body, html`<p><a href="#/admin/refunds${status === 'processed' ? '' : '?status=processed'}">${status === 'processed' ? 'Show pending' : 'Show processed'}</a></p>
    ${items.length ? html`<div class="table-wrap"><table class="data-table"><thead><tr><th>Renter</th><th>Booking</th><th>Amount</th><th>Reason</th><th>Paid by</th><th></th></tr></thead>
    <tbody>${items.map((item) => html`<tr><td>${item.renter}<br><span class="small muted">${item.phone}</span></td>
      <td><a href="#/bookings/${item.bookingId}">${item.bookingCode}</a></td><td><b>${money(item.amount)}</b></td><td>${item.reason}</td><td>${item.paidBy || '—'}</td>
      <td>${item.status === 'pending' ? html`<button class="button button-primary" data-refund="${item.id}">Mark refunded</button>` : item.reference}</td></tr>`)}</tbody></table></div>`
    : html`<p class="muted">Nothing here.</p>`}`);
  $$('[data-refund]', body).forEach((button) => button.addEventListener('click', () =>
    referencePrompt('Mark refund as sent', 'Refund the renter (card refund through the gateway, or bank transfer), then enter the reference.', `/admin/refunds/${button.dataset.refund}/processed`, 'Refund recorded.', reload)));
}

async function claims(body, _query, reload) {
  const { items } = await api('/admin/claims');
  mount(body, items.length ? html`<div class="queue">${items.map((item) => html`<article class="panel queue-item">
    <h3>${item.kind === 'damage' ? 'Damage claim' : 'Renter issue'} · ${money(item.amountClaimed)} · <a href="#/bookings/${item.bookingId}">${item.bookingCode}</a></h3>
    <p>${item.title} · owner ${item.owner} · renter ${item.renter} · filed by ${item.filedBy} ${displayDateTime(item.at)}</p>
    <p class="prewrap">${item.description}</p>
    ${item.evidence.length ? html`<div class="kyc-images">${item.evidence.map((url) => html`<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="Evidence"></a>`)}</div>` : ''}
    <p><b>Response:</b> ${item.response || html`<span class="muted">none yet</span>`}</p>
    <p class="small">Deposit held: <b>${money(item.depositHeld)}</b> · Owed to owner: <b>${money(item.ownerOwed)}</b>
      ${item.protection ? html` · Protect ${item.protection.terms.label}: up to ${percent(item.protection.terms.coverage_bps)} of ${money(item.protection.replacementValue)}, ${percent(item.protection.terms.deductible_bps)} deductible` : ' · No Lendly Protect'}</p>
    <div class="row-actions start"><button class="button button-primary" data-decide="${item.id}">Decide</button></div>
  </article>`)}</div>` : html`<p class="muted">No open claims.</p>`);
  $$('[data-decide]', body).forEach((button) => button.addEventListener('click', () => {
    const item = items.find((claim) => claim.id === button.dataset.decide);
    openModal('Decide claim', html`<form id="decide-form" class="stack">
      <fieldset><legend>Decision</legend><label class="check"><input type="radio" name="decision" value="approve" checked> Approve</label>
        <label class="check"><input type="radio" name="decision" value="reject"> Reject</label></fieldset>
      <label>Approved amount <span class="label-hint">PKR, up to ${money(item.amountClaimed)}</span><input type="number" name="approved" min="1" max="${item.amountClaimed / 100}" value="${item.amountClaimed / 100}"></label>
      ${item.kind === 'damage' ? html`<label>Take from deposit <span class="label-hint">PKR, up to ${money(item.depositHeld)}</span><input type="number" name="fromDeposit" min="0" max="${item.depositHeld / 100}" value="${Math.min(item.depositHeld, item.amountClaimed) / 100}"></label>
        <p class="small muted">${item.protection ? 'Any remainder is paid by Lendly Protect, capped by coverage and minus the deductible.' : 'No Lendly Protect: any remainder is not covered by Lendly.'}</p>`
        : html`<p class="small muted">Approved amount is refunded to the renter from the owner's payout (up to ${money(item.ownerOwed)}).</p>`}
      <label>Decision note <span class="label-hint">shown to both parties</span><textarea name="note" rows="3" minlength="5" required></textarea></label>
      ${errorBox()}<button class="button button-primary" type="submit">Submit decision</button></form>`, {
      onMount: (root) => onSubmit($('#decide-form', root), async (values) => act(api(`/admin/claims/${item.id}`, { method: 'POST', body: {
        decision: values.decision, note: values.note, approvedAmount: toPaisa(values.approved),
        fromDeposit: values.fromDeposit !== undefined ? toPaisa(values.fromDeposit) : undefined
      } }), 'Claim decided. Booking completed.', reload))
    });
  }));
}

async function reports(body, _query, reload) {
  const { items } = await api('/admin/reports');
  mount(body, items.length ? html`<div class="queue">${items.map((item) => html`<article class="panel queue-item">
    <h3>${item.listingTitle ? html`Listing: <a href="#/listings/${item.listingId}">${item.listingTitle}</a>` : `User: ${item.userName}`}</h3>
    <p>${item.reason}</p><p class="small muted">By ${item.reporter} · ${displayDateTime(item.at)}</p>
    <div class="row-actions start"><button class="button button-quiet" data-resolve="${item.id}">Resolve</button></div></article>`)}</div>`
    : html`<p class="muted">No open reports.</p>`);
  $$('[data-resolve]', body).forEach((button) => button.addEventListener('click', async () => {
    const resolution = await confirmModal('Resolve report', 'Describe what you did (e.g. paused the listing).', { confirmLabel: 'Resolve', reasonLabel: 'Resolution' });
    if (resolution) act(api(`/admin/reports/${button.dataset.resolve}/resolve`, { method: 'POST', body: { resolution } }), 'Resolved.', reload);
  }));
}

function searchBox(section, query) {
  return html`<form class="row-actions start" id="admin-search"><label class="grow">Search<input name="q" value="${query.q || ''}"></label>
    <button class="button button-quiet" type="submit">Search</button></form>`;
}
const wireSearch = (body, section) => onSubmit($('#admin-search', body), async ({ q }) => navigate(`#/admin/${section}?q=${encodeURIComponent(q)}`));

async function bookings(body, query, reload) {
  const { items } = await api(`/admin/bookings?q=${encodeURIComponent(query.q || '')}`);
  mount(body, html`${searchBox('bookings', query)}<div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Item</th><th>Renter → Owner</th><th>Start</th><th>Total</th><th>Status</th><th></th></tr></thead>
    <tbody>${items.map((item) => html`<tr><td><a href="#/bookings/${item.id}">${item.code}</a></td><td>${item.title}</td><td>${item.renter} → ${item.owner}</td>
      <td>${displayDate(item.start)}</td><td>${money(item.total)}</td><td>${statusPill(item.status)}</td>
      <td>${['requested', 'accepted', 'confirmed'].includes(item.status) ? html`<button class="button button-danger-quiet" data-cancel="${item.id}">Cancel</button>` : ''}</td></tr>`)}</tbody></table></div>`);
  wireSearch(body, 'bookings');
  $$('[data-cancel]', body).forEach((button) => button.addEventListener('click', async () => {
    const reason = await confirmModal('Cancel booking', 'Paid bookings are refunded in full to the renter.', { confirmLabel: 'Cancel booking', danger: true, reasonLabel: 'Reason' });
    if (reason) act(api(`/admin/bookings/${button.dataset.cancel}/cancel`, { method: 'POST', body: { reason } }), 'Booking cancelled.', reload);
  }));
}

async function listings(body, query, reload) {
  const { items } = await api(`/admin/listings?q=${encodeURIComponent(query.q || '')}`);
  mount(body, html`${searchBox('listings', query)}<div class="table-wrap"><table class="data-table"><thead><tr><th>Listing</th><th>Owner</th><th>City</th><th>Status</th><th></th></tr></thead>
    <tbody>${items.map((item) => html`<tr><td><a href="#/listings/${item.id}">${item.title}</a><br><span class="small muted">${item.category}</span></td><td>${item.owner}</td><td>${item.city}</td>
      <td><span class="pill pill-${item.status}">${item.status}</span>${item.reason ? html`<br><span class="small muted">${item.reason}</span>` : ''}</td>
      <td class="row-actions">${item.status === 'active' ? html`<button class="button button-quiet" data-moderate="${item.id}" data-to="paused">Pause</button>
        <button class="button button-danger-quiet" data-moderate="${item.id}" data-to="rejected">Reject</button>`
        : ['paused', 'rejected'].includes(item.status) ? html`<button class="button button-quiet" data-moderate="${item.id}" data-to="active">Reinstate</button>` : ''}</td></tr>`)}</tbody></table></div>`);
  wireSearch(body, 'listings');
  $$('[data-moderate]', body).forEach((button) => button.addEventListener('click', async () => {
    const status = button.dataset.to;
    const reason = status === 'active' ? 'ok' : await confirmModal(`${status === 'paused' ? 'Pause' : 'Reject'} listing`, 'The owner will see this reason.', { confirmLabel: 'Confirm', danger: true, reasonLabel: 'Reason' });
    if (reason) act(api(`/admin/listings/${button.dataset.moderate}/status`, { method: 'POST', body: { status, reason } }), 'Listing updated.', reload);
  }));
}

async function users(body, query, reload) {
  const { items } = await api(`/admin/users?q=${encodeURIComponent(query.q || '')}`);
  mount(body, html`${searchBox('users', query)}<div class="table-wrap"><table class="data-table"><thead><tr><th>User</th><th>Phone</th><th>City</th><th>Verification</th><th>Activity</th><th></th></tr></thead>
    <tbody>${items.map((item) => html`<tr><td>${item.name}${item.isAdmin ? html` <span class="pill">admin</span>` : ''}<br><span class="small muted">${item.email}</span></td>
      <td>${item.phone}</td><td>${item.city || '—'}</td><td>${item.verification}</td><td>${item.listings} listings · ${item.rentals} rentals</td>
      <td>${item.isAdmin ? '' : html`<button class="button ${item.suspended ? 'button-quiet' : 'button-danger-quiet'}" data-suspend="${item.id}" data-value="${!item.suspended}">${item.suspended ? 'Unsuspend' : 'Suspend'}</button>`}</td></tr>`)}</tbody></table></div>`);
  wireSearch(body, 'users');
  $$('[data-suspend]', body).forEach((button) => button.addEventListener('click', () =>
    act(api(`/admin/users/${button.dataset.suspend}/suspend`, { method: 'POST', body: { suspended: button.dataset.value === 'true' } }), 'User updated.', reload)));
}

async function settings(body, _query, reload) {
  const { settings: s } = await api('/admin/settings');
  const pct = (bps) => bps / 100;
  mount(body, html`<form id="settings-form" class="stack-lg">
    <section class="panel"><h2>Fees</h2><div class="owner-fields">
      <label>Owner commission %<input type="number" step="0.01" min="0" max="50" name="owner_commission" value="${pct(s.owner_commission_bps)}" required></label>
      <label>Renter service fee %<input type="number" step="0.01" min="0" max="50" name="renter_service_fee" value="${pct(s.renter_service_fee_bps)}" required></label>
      <label>Tax on Lendly fees % <span class="label-hint">confirm with your accountant</span><input type="number" step="0.01" min="0" max="50" name="tax_on_fees" value="${pct(s.tax_on_fees_bps)}" required></label>
    </div><p class="small muted">Changes apply to new bookings. Existing bookings keep the rates they were priced with.</p></section>
    <section class="panel"><h2>Lendly Protect plans</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>Plan</th><th>Label</th><th>Fee %</th><th>Coverage %</th><th>Deductible %</th></tr></thead>
      <tbody>${['basic', 'standard', 'premium'].map((key) => html`<tr><td>${key}</td>
        <td><input name="${key}_label" value="${s.protection_plans[key].label}" required></td>
        <td><input type="number" step="0.01" min="0" max="50" name="${key}_premium" value="${pct(s.protection_plans[key].premium_bps)}" required></td>
        <td><input type="number" step="0.01" min="0" max="100" name="${key}_coverage" value="${pct(s.protection_plans[key].coverage_bps)}" required></td>
        <td><input type="number" step="0.01" min="0" max="50" name="${key}_deductible" value="${pct(s.protection_plans[key].deductible_bps)}" required></td></tr>`)}</tbody></table></div></section>
    <section class="panel"><h2>Lendly bank account (shown to renters)</h2><div class="owner-fields">
      <label>Account title<input name="account_title" value="${s.bank_details.account_title}" required></label>
      <label>Bank<input name="bank_name" value="${s.bank_details.bank_name}" required></label>
      <label>IBAN<input name="iban" value="${s.bank_details.iban}" required></label>
      <label>Raast ID<input name="raast_id" value="${s.bank_details.raast_id}"></label></div></section>
    ${errorBox()}<div class="row-actions"><button class="button button-primary" type="submit">Save settings</button></div></form>`);
  onSubmit($('#settings-form', body), async (v) => {
    const bps = (value) => Math.round(Number(value) * 100);
    const plans = Object.fromEntries(['basic', 'standard', 'premium'].map((key) => [key, {
      label: v[`${key}_label`], premium_bps: bps(v[`${key}_premium`]), coverage_bps: bps(v[`${key}_coverage`]), deductible_bps: bps(v[`${key}_deductible`])
    }]));
    await api('/admin/settings', { method: 'PUT', body: {
      owner_commission_bps: bps(v.owner_commission), renter_service_fee_bps: bps(v.renter_service_fee), tax_on_fees_bps: bps(v.tax_on_fees),
      protection_plans: plans, bank_details: { account_title: v.account_title, bank_name: v.bank_name, iban: v.iban, raast_id: v.raast_id }
    } });
    toast('Settings saved.');
    await reload();
  });
}

export { statusLabel };

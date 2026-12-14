import { categoryIcon, dateNearToday, displayDate, displayDateTime, money, percent, plural, units } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { navigate, state } from '../main.js';
import { $, $$, errorBox, html, icon, mount, onSubmit, openModal, stars, toast, closeModal } from '../ui.js';
import { moneyRows, rateList } from './components.js';

export function quoteRows(quote) {
  return moneyRows([
    [`${money(quote.rate)} × ${plural(quote.amount, quote.unit)}`, money(quote.subtotal)],
    quote.deliveryFee ? ['Delivery', money(quote.deliveryFee)] : null,
    [`Lendly service fee (${percent(quote.rates.serviceFeeBps)})`, money(quote.serviceFee)],
    quote.tax ? [`Tax on fees (${percent(quote.rates.taxBps)})`, money(quote.tax)] : null,
    quote.premium && quote.premiumPayer === 'renter' ? [`Lendly Protect (${quote.plan})`, money(quote.premium)] : null,
    ['Refundable security deposit', money(quote.deposit)],
    ['Total to pay', money(quote.renterTotal), true]
  ]);
}

export async function listingView(app, { id }) {
  const { listing } = await api(`/listings/${id}`);
  const offered = Object.keys(units).filter((unit) => listing[{ hour: 'hourlyRate', day: 'dailyRate', week: 'weeklyRate' }[unit]]);
  const policy = state.meta.cancellationPolicies[listing.cancellationPolicy];
  const photos = listing.photos;
  mount(app, html`
    <nav class="breadcrumbs"><a href="#/search">${icon('back')} Browse</a> / <a href="#/search?category=${encodeURIComponent(listing.category)}">${listing.category}</a></nav>
    ${listing.status !== 'active' ? html`<p class="notice warn">${icon('alert')} This listing is ${listing.status} and not visible to renters.</p>` : ''}
    <div class="listing-layout">
      <div class="listing-main">
        <div class="gallery">
          <div class="gallery-main">${photos[0] ? html`<img id="gallery-main" src="${photos[0].url}" alt="${listing.title}">` : icon(categoryIcon(listing.category))}</div>
          ${photos.length > 1 ? html`<div class="gallery-thumbs">${photos.map((photo, index) => html`
            <button type="button" data-photo="${photo.url}" aria-label="Photo ${index + 1}" aria-pressed="${index === 0}"><img src="${photo.url}" alt=""></button>`)}</div>` : ''}
        </div>
        <p class="card-category">${listing.category}</p>
        <h1 class="listing-title">${listing.title}</h1>
        <p class="listing-sub">${icon('pin')} ${listing.area}, ${listing.city}
          ${listing.owner.rating ? html` · Owner rated ${stars(listing.owner.rating.average)} ${listing.owner.rating.average} (${plural(listing.owner.rating.count, 'review')})` : ''}</p>
        <div class="fact-row">
          <span>${icon('box')} ${listing.conditionLabel}</span>
          ${listing.brandModel ? html`<span>${icon('tools')} ${listing.brandModel}</span>` : ''}
          ${listing.pickupAvailable ? html`<span>${icon('pin')} Pickup</span>` : ''}
          ${listing.deliveryAvailable ? html`<span>${icon('truck')} Delivery ${money(listing.deliveryFee)}</span>` : ''}
          ${listing.instantBook ? html`<span>${icon('bolt')} Instant book</span>` : ''}
        </div>
        <section class="panel"><h2>About this equipment</h2><p class="prewrap">${listing.description}</p>
          ${listing.included.length ? html`<h3>What's included</h3><ul class="ticks">${listing.included.map((item) => html`<li>${icon('check')} ${item}</li>`)}</ul>` : ''}
          ${listing.rules ? html`<h3>Owner's rules</h3><p class="prewrap">${listing.rules}</p>` : ''}
          ${listing.deliveryNote ? html`<h3>Delivery</h3><p>${listing.deliveryNote}</p>` : ''}
        </section>
        ${listing.protection ? html`<section class="panel protect-panel"><h2>${icon('shield')} Protected by Lendly Protect · ${listing.protection.terms.label}</h2>
          <p>Accidental damage and theft during your rental are covered up to ${percent(listing.protection.terms.coverage_bps)} of the replacement value
          (${money(listing.replacementValue)}), after a ${percent(listing.protection.terms.deductible_bps)} deductible.
          ${listing.protection.payer === 'renter' ? html`The ${percent(listing.protection.terms.premium_bps)} protection fee is added to your total.` : 'The owner pays the protection fee.'}
          <a href="#/protect">How Lendly Protect works</a></p></section>` : ''}
        <section class="panel"><h2>Cancellation: ${policy.label}</h2><p>${policy.summary} Your security deposit is always refunded in full when you cancel.</p></section>
        <section class="panel owner-card">
          <div class="avatar">${listing.owner.name[0]}</div>
          <div><h2>${listing.owner.name}</h2>
            <p class="muted">${listing.owner.verified ? html`<span class="verified">${icon('check')} CNIC verified</span> · ` : ''}Member since ${displayDate(listing.owner.memberSince)} · ${plural(listing.owner.completedRentals, 'completed rental')}</p></div>
        </section>
        <section class="panel"><h2>Reviews</h2>${listing.reviews.length ? html`<ul class="reviews">${listing.reviews.map((review) => html`
          <li><p>${stars(review.rating)} <b>${review.author}</b> <span class="muted">· ${displayDate(review.createdAt)}</span></p>${review.body ? html`<p>${review.body}</p>` : ''}</li>`)}</ul>`
          : html`<p class="muted">No reviews yet.</p>`}</section>
        ${state.me && !listing.isOwner ? html`<button type="button" class="text-link report-link" id="report">Report this listing</button>` : ''}
      </div>
      <aside class="booking-box panel" aria-label="Book this equipment">
        <p class="booking-price">${rateList(listing)}</p>
        <p class="muted small">Deposit ${money(listing.deposit)} · minimum ${plural(listing.minHours, 'hour')}</p>
        ${listing.isOwner ? html`<p class="notice">This is your listing. <a href="#/lend/listings/${listing.id}">Edit it</a></p>` : html`
        <form id="book-form" class="stack">
          <div class="two-col">
            <label>Start date<input type="date" name="startDate" min="${dateNearToday(0)}" value="${dateNearToday(1)}" required></label>
            <label>Start time <span class="label-hint">PKT</span><input type="time" name="startTime" value="10:00" step="1800" required></label>
            <label>Duration<input type="number" name="amount" min="1" max="720" value="${listing.dailyRate ? 1 : Math.max(4, listing.minHours)}" required></label>
            <label>Unit<select name="unit">${offered.map((unit) => html`<option value="${unit}" ${unit === (listing.dailyRate ? 'day' : offered[0]) ? 'selected' : ''}>${unit[0].toUpperCase() + unit.slice(1)}s</option>`)}</select></label>
          </div>
          ${listing.deliveryAvailable ? html`<label class="check"><input type="checkbox" name="delivery" ${listing.pickupAvailable ? '' : 'checked disabled'}> Deliver to me (+${money(listing.deliveryFee)})</label>` : ''}
          <label>Message to owner <span class="label-hint">optional</span><textarea name="note" rows="2" maxlength="1000" placeholder="What will you use it for?"></textarea></label>
          <div id="quote" class="quote-box" aria-live="polite"></div>
          ${errorBox()}
          <button type="submit" class="button button-primary wide">${listing.instantBook ? 'Book now' : 'Request to book'}</button>
          <p class="muted small center">${listing.instantBook ? 'Instant book: pay right away to confirm.' : 'The owner has 24 hours to accept. You pay only after they accept.'}</p>
        </form>`}
        ${listing.busy.length ? html`<details class="busy"><summary>${plural(listing.busy.length, 'booked period')}</summary><ul>
          ${listing.busy.map((range) => html`<li>${displayDateTime(range.start)} – ${displayDateTime(range.end)}</li>`)}</ul></details>` : ''}
      </aside>
    </div>`);

  $$('[data-photo]', app).forEach((button) => button.addEventListener('click', () => {
    $('#gallery-main').src = button.dataset.photo;
    $$('[data-photo]', app).forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
  }));
  $('#report', app)?.addEventListener('click', () => openModal('Report this listing', html`<form id="report-form" class="stack">
      <label>What is wrong?<textarea name="reason" rows="4" minlength="5" maxlength="1000" required></textarea></label>${errorBox()}
      <button class="button button-primary" type="submit">Send report</button></form>`, {
    onMount(root) {
      onSubmit($('#report-form', root), async ({ reason }) => {
        await api('/reports', { method: 'POST', body: { listingId: listing.id, reason } });
        closeModal();
        toast('Thanks. Our team will review this listing.');
      });
    }
  }));

  const form = $('#book-form', app);
  if (!form) return;
  const fields = () => {
    const values = Object.fromEntries(new FormData(form));
    return { listingId: listing.id, startDate: values.startDate, startTime: values.startTime, amount: Number(values.amount),
      unit: values.unit, delivery: form.elements.delivery ? form.elements.delivery.checked : false, note: values.note };
  };
  let timer;
  let sequence = 0;
  const refreshQuote = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++sequence;
      try {
        const { quote } = await api('/quote', { method: 'POST', body: fields(), auth: false });
        if (mine === sequence) mount($('#quote', app), quoteRows(quote));
      } catch (error) {
        if (mine === sequence) mount($('#quote', app), html`<p class="muted">${error.message}</p>`);
      }
    }, 250);
  };
  form.addEventListener('input', refreshQuote);
  refreshQuote();
  onSubmit(form, async () => {
    if (!state.me) {
      navigate(`#/signin?next=${encodeURIComponent(location.hash)}`);
      return;
    }
    if (!state.me.phone) throw new Error('Add your mobile number in your profile before you book.');
    const booking = await api('/bookings', { method: 'POST', body: fields() });
    toast(booking.status === 'accepted' ? 'Booked! Complete payment to confirm.' : 'Request sent. The owner has 24 hours to respond.');
    navigate(booking.status === 'accepted' ? `#/pay/${booking.id}` : `#/bookings/${booking.id}`);
  });
}

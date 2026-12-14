import { displayDateTime, money, plural } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { navigate, refreshMe, state } from '../main.js';
import { $, compressPhoto, errorBox, html, icon, mount, onSubmit, toast } from '../ui.js';
import { moneyRows, pageHeader } from './components.js';

export async function payView(app, { bookingId }) {
  const { booking } = await api(`/bookings/${bookingId}`);
  if (booking.role !== 'renter' || !booking.actions.includes('pay')) {
    navigate(`#/bookings/${bookingId}`);
    return;
  }
  const m = booking.money;
  const sandbox = state.meta.paymentsMode === 'sandbox';
  mount(app, html`${pageHeader('Pay Lendly', `${booking.code} · ${booking.listingTitle}`)}
    <div class="detail-layout">
      <section class="panel stack">
        <h2>Choose how to pay</h2>
        <p class="muted">You pay Lendly, not the owner. Lendly releases the owner's payout only after the item is returned safely, and refunds your deposit automatically.</p>
        <div class="pay-options">
          <button type="button" class="pay-option" data-method="card">${icon('card')}<b>Debit or credit card</b><span>Visa, Mastercard, UnionPay. Confirmed instantly.${sandbox ? ' (Test mode)' : ''}</span></button>
          <button type="button" class="pay-option" data-method="bank_transfer">${icon('bank')}<b>Bank transfer</b><span>IBFT or Raast from any Pakistani bank or wallet. Confirmed after Lendly checks your receipt.</span></button>
        </div>
        ${errorBox()}
      </section>
      <aside class="panel"><h2>Summary</h2>
        <p class="muted">${displayDateTime(booking.start)} → ${displayDateTime(booking.end)}</p>
        ${moneyRows([
          ['Rental', money(m.subtotal)], m.deliveryFee ? ['Delivery', money(m.deliveryFee)] : null, ['Service fee', money(m.serviceFee)],
          m.tax ? ['Tax on fees', money(m.tax)] : null, m.premium && m.premiumPayer === 'renter' ? ['Lendly Protect', money(m.premium)] : null,
          ['Security deposit (refundable)', money(m.deposit)], ['Total', money(m.renterTotal), true]])}
      </aside>
    </div>`);
  app.querySelectorAll('[data-method]').forEach((button) => button.addEventListener('click', async () => {
    app.querySelectorAll('[data-method]').forEach((other) => { other.disabled = true; });
    try {
      const result = await api(`/bookings/${bookingId}/pay`, { method: 'POST', body: { method: button.dataset.method } });
      navigate(result.checkoutUrl || `#/payments/${result.payment.id}`);
    } catch (error) {
      const box = $('.form-error', app);
      box.textContent = error.message;
      box.hidden = false;
      app.querySelectorAll('[data-method]').forEach((other) => { other.disabled = false; });
    }
  }));
}

/** Stands in for a card gateway's hosted page. Only reachable in sandbox mode. */
export async function cardCheckoutView(app, { paymentId }) {
  const { payment } = await api(`/payments/${paymentId}`);
  if (payment.status !== 'initiated') {
    navigate(`#/payments/${paymentId}`);
    return;
  }
  mount(app, html`<section class="gateway">
    <div class="gateway-banner">${icon('alert')} <b>TEST MODE</b> — Lendly Test Gateway. No real money moves and no card is charged.</div>
    <div class="gateway-card panel">
      <p class="muted">Paying Lendly</p>
      <h1>${money(payment.amount)}</h1>
      <p class="muted">${payment.booking.code} · ${payment.booking.title}</p>
      <form id="card-form" class="stack" autocomplete="off">
        <label>Name on card<input name="holder" required maxlength="80"></label>
        <label>Card number<input name="cardNumber" inputmode="numeric" placeholder="4242 4242 4242 4242" required maxlength="23"></label>
        <div class="two-col"><label>Expiry<input name="expiry" placeholder="MM/YY" required maxlength="5"></label>
          <label>CVC<input name="cvc" inputmode="numeric" required maxlength="4"></label></div>
        ${errorBox()}
        <button class="button button-primary wide" type="submit">${icon('card')} Pay ${money(payment.amount)}</button>
      </form>
      <details class="small"><summary>Test cards</summary><ul class="plain">
        <li><code>4242 4242 4242 4242</code> — succeeds</li><li><code>4000 0000 0000 0002</code> — declined</li>
        <li>Any future expiry date and any 3-digit CVC.</li></ul></details>
    </div></section>`);
  onSubmit($('#card-form', app), async (values) => {
    const result = await api(`/mock-gateway/${paymentId}/charge`, { method: 'POST', body: values });
    if (result.status === 'failed') throw new Error(`${result.reason} Go back to the booking to try again.`);
    await refreshMe();
    toast('Payment successful. Your booking is confirmed.');
    navigate(`#/payments/${paymentId}`);
  });
}

export async function paymentView(app, { paymentId }) {
  const { payment } = await api(`/payments/${paymentId}`);
  const b = payment.booking;
  const breakdown = moneyRows([
    [`Rental (${plural(b.amount, b.unit)})`, money(b.subtotal)], b.deliveryFee ? ['Delivery', money(b.deliveryFee)] : null,
    ['Service fee', money(b.serviceFee)], b.tax ? ['Tax on fees', money(b.tax)] : null, b.premium ? ['Lendly Protect', money(b.premium)] : null,
    ['Security deposit (refundable)', money(b.deposit)], ['Total', money(b.total), true]]);

  if (payment.method === 'bank_transfer' && payment.status === 'initiated') {
    mount(app, html`${pageHeader('Pay by bank transfer', `${b.code} · ${b.title}`)}
      <div class="detail-layout">
        <section class="panel stack">
          <h2>1. Transfer ${money(payment.amount)} to Lendly</h2>
          <dl class="facts bank-facts">
            <div><dt>Account title</dt><dd>${payment.bank.account_title}</dd></div>
            <div><dt>Bank</dt><dd>${payment.bank.bank_name}</dd></div>
            <div class="span2"><dt>IBAN</dt><dd><code>${payment.bank.iban}</code></dd></div>
            ${payment.bank.raast_id ? html`<div><dt>Raast ID</dt><dd>${payment.bank.raast_id}</dd></div>` : ''}
            <div><dt>Amount</dt><dd><b>${money(payment.amount)}</b></dd></div>
            <div class="span2"><dt>Reference (put this in the transfer note)</dt><dd><code class="big">${payment.reference}</code></dd></div>
          </dl>
          <p class="notice warn">${icon('alert')} These are demo bank details. Do not send real money.</p>
          <h2>2. Upload your receipt</h2>
          <form id="receipt-form" class="stack">
            <label>Sender account name<input name="senderName" required maxlength="120"></label>
            <label>Transaction ID / TID<input name="transferTxnId" required maxlength="80"></label>
            <label>Receipt screenshot or PDF<input type="file" name="receipt" accept="image/jpeg,image/png,image/webp,application/pdf" required></label>
            ${errorBox()}
            <button class="button button-primary" type="submit">${icon('upload')} Submit for verification</button>
          </form>
        </section>
        <aside class="panel"><h2>Summary</h2>${breakdown}</aside>
      </div>`);
    onSubmit($('#receipt-form', app), async (values, form) => {
      const file = form.elements.receipt.files[0];
      const body = new FormData();
      body.append('senderName', values.senderName);
      body.append('transferTxnId', values.transferTxnId);
      body.append('receipt', file.type === 'application/pdf' ? file : await compressPhoto(file, { maxSide: 2000, maxBytes: 2_500_000 }),
        file.type === 'application/pdf' ? file.name : 'receipt.webp');
      await api(`/payments/${paymentId}/receipt`, { method: 'POST', body });
      toast('Receipt submitted. Lendly will verify it shortly.');
      paymentView(app, { paymentId });
    });
    return;
  }

  const statusText = {
    initiated: 'Waiting for payment.', pending_verification: 'Lendly is verifying your transfer. You will be notified when it is confirmed.',
    succeeded: 'Paid. Thank you!', failed: payment.reason || 'This payment did not go through.', cancelled: 'This payment was cancelled.'
  }[payment.status];
  mount(app, html`${pageHeader(payment.status === 'succeeded' ? 'Payment receipt' : 'Payment status', `${b.code} · ${b.title}`,
      payment.status === 'succeeded' ? html`<button type="button" class="button button-quiet" id="print-receipt">Print</button>` : '')}
    <section class="panel receipt">
      <p class="notice ${payment.status === 'failed' ? 'warn' : ''}">${icon(payment.status === 'succeeded' ? 'check' : 'clock')} ${statusText}</p>
      <dl class="facts">
        <div><dt>Payment reference</dt><dd><code>${payment.reference}</code></dd></div>
        <div><dt>Method</dt><dd>${payment.method === 'card' ? `Card${payment.cardLast4 ? ` ending ${payment.cardLast4}` : ''}` : 'Bank transfer'}${payment.testMode ? ' (test)' : ''}</dd></div>
        <div><dt>Paid by</dt><dd>${payment.payerName}</dd></div>
        <div><dt>Date</dt><dd>${displayDateTime(payment.updatedAt)} PKT</dd></div>
        <div><dt>Rental</dt><dd>${displayDateTime(b.start)} → ${displayDateTime(b.end)}</dd></div>
        ${payment.transferTxnId ? html`<div><dt>Transfer ID</dt><dd>${payment.transferTxnId}</dd></div>` : ''}
      </dl>
      ${breakdown}
      <p class="small muted">Paid to Lendly. The security deposit is refunded after the item is returned without issues.</p>
      <div class="row-actions start"><a class="button button-primary" href="#/bookings/${payment.bookingId}">Go to booking</a>
        ${payment.status === 'failed' ? html`<a class="button button-quiet" href="#/pay/${payment.bookingId}">Try again</a>` : ''}</div>
    </section>`);
  $('#print-receipt', app)?.addEventListener('click', () => window.print());
}

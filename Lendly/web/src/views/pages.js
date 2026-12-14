import { percent } from '../../../shared/core.mjs';
import { state } from '../main.js';
import { html, icon, mount } from '../ui.js';
import { pageHeader } from './components.js';

export function howItWorksView(app) {
  const fees = state.meta.fees;
  mount(app, html`${pageHeader('How Lendly works', 'A marketplace for renting equipment from people near you, across Pakistan.')}
    <div class="prose">
      <h2>For renters</h2>
      <ol><li>Search by what you need, your city and your dates. Every listing shows the full price before you book.</li>
        <li>Request to book. The owner accepts within 24 hours (or instantly, for Instant Book listings).</li>
        <li>Pay Lendly by card or bank transfer within 48 hours. Your money is held by Lendly, not the owner.</li>
        <li>Meet the owner, check the item together and confirm pickup in the app. Do the same at return.</li>
        <li>If there are no issues within 48 hours of return, your security deposit is refunded automatically.</li></ol>
      <h2>For owners</h2>
      <ol><li>Create a free listing with photos, rates and a security deposit. Verify your CNIC once.</li>
        <li>Optionally add Lendly Protect to cover accidental damage and theft.</li>
        <li>Accept requests you are happy with. Contact details are shared only after the renter pays.</li>
        <li>After the rental completes, Lendly sends your earnings to your bank account, JazzCash or Easypaisa.</li></ol>
      <h2>Fees</h2>
      <ul><li>Owners: ${percent(fees.ownerCommissionBps)} commission on the rental amount.</li>
        <li>Renters: ${percent(fees.renterServiceFeeBps)} service fee on the rental amount.</li>
        ${fees.taxOnFeesBps ? html`<li>Tax of ${percent(fees.taxOnFeesBps)} applies to Lendly's fees.</li>` : ''}
        <li>Security deposits are refundable and are not a fee.</li></ul>
      <p><a class="button button-primary" href="#/search">${icon('search')} Start browsing</a></p>
    </div>`);
}

export function protectView(app) {
  const plans = state.meta.protectionPlans;
  mount(app, html`${pageHeader('Lendly Protect', 'Optional protection for owners against accidental damage and theft during a rental.')}
    <div class="prose">
      <p class="notice warn">${icon('alert')} Lendly Protect is a protection plan operated by Lendly. It is not an insurance policy and is not underwritten by a licensed insurer. Lendly intends to partner with an SECP-licensed insurer or takaful operator before offering insurance.</p>
      <h2>Plans</h2>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Plan</th><th>Fee (of rental amount)</th><th>Covers up to</th><th>Deductible</th></tr></thead>
        <tbody>${Object.values(plans).map((plan) => html`<tr><td><b>${plan.label}</b></td><td>${percent(plan.premium_bps)}</td>
          <td>${percent(plan.coverage_bps)} of replacement value</td><td>${percent(plan.deductible_bps)} of the covered amount</td></tr>`)}</tbody></table></div>
      <h2>How it works</h2>
      <ul><li>The owner turns on Lendly Protect per listing, declares the replacement value and chooses who pays the fee: the owner (deducted from the payout) or the renter (added to the total).</li>
        <li>Coverage applies only during a paid booking, from confirmed pickup until confirmed return.</li>
        <li>To claim, the owner reports damage with photos and a repair estimate within 48 hours of return. The renter can respond.</li>
        <li>Lendly decides each claim. Approved amounts are paid from the renter's security deposit first, then by Lendly Protect up to the plan limit, minus the deductible.</li></ul>
      <h2>Not covered</h2>
      <ul><li>Normal wear and tear, cosmetic marks that do not affect use.</li><li>Damage from use against the listing's rules or the law.</li>
        <li>Loss or damage outside a booking period.</li><li>Items whose condition was misrepresented in the listing.</li>
        <li>Claims without photos from the pickup and return checklists, or filed more than 48 hours after return.</li></ul>
    </div>`);
}

export function termsView(app) {
  mount(app, html`${pageHeader('Terms (MVP draft)', 'Plain-language summary. To be replaced by terms reviewed by a lawyer before launch.')}
    <div class="prose">
      <p class="notice warn">${icon('alert')} This is a demo build. Card payments use a test gateway and bank details are placeholders. Do not send real money.</p>
      <ul><li>Lendly is a marketplace. Owners are responsible for the condition and safety of their equipment; renters for using it safely and returning it on time.</li>
        <li>Renters pay Lendly. Lendly holds payments and releases owner payouts after completion, minus Lendly's commission.</li>
        <li>Cancellations are refunded according to the listing's cancellation policy. Security deposits are always refunded on cancellation.</li>
        <li>Disputes and damage claims are decided by Lendly based on the checklists, photos and messages recorded in the app.</li>
        <li>CNIC images are used only to verify identity and are visible only to Lendly staff. Lendly stores only the last 4 digits of your CNIC.</li>
        <li>Prices are in Pakistani Rupees and times in Pakistan Standard Time.</li></ul>
    </div>`);
}

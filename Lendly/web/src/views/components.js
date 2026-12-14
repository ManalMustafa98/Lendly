import { bookingStatuses, categoryIcon, money } from '../../../shared/core.mjs';
import { html, icon, stars } from '../ui.js';

export function bestRate(listing) {
  if (listing.dailyRate) return html`<strong>${money(listing.dailyRate)}</strong> / day`;
  if (listing.hourlyRate) return html`<strong>${money(listing.hourlyRate)}</strong> / hour`;
  return html`<strong>${money(listing.weeklyRate)}</strong> / week`;
}

export function rateList(listing) {
  return [listing.hourlyRate && `${money(listing.hourlyRate)}/hr`, listing.dailyRate && `${money(listing.dailyRate)}/day`,
    listing.weeklyRate && `${money(listing.weeklyRate)}/week`].filter(Boolean).join(' · ');
}

export const protectBadge = (protection) => protection
  ? html`<span class="card-badge protect">${icon('shield')} Lendly Protect</span>` : '';

export function listingCard(listing, { compare = null } = {}) {
  return html`<article class="listing-card">
    <a class="card-link" href="#/listings/${listing.id}" aria-label="${listing.title}">
      <div class="card-image" data-icon-bg>
        ${listing.coverUrl ? html`<img src="${listing.coverUrl}" alt="" loading="lazy">` : icon(categoryIcon(listing.category))}
        ${protectBadge(listing.protection)}
        ${listing.instantBook ? html`<span class="card-badge instant">${icon('bolt')} Instant</span>` : ''}
      </div>
      <div class="card-content">
        <p class="card-category">${listing.category}</p>
        <h3>${listing.title}</h3>
        <p class="card-location">${icon('pin')}${listing.area}, ${listing.city}</p>
        <p class="card-meta">
          ${listing.rating ? html`${stars(listing.rating.average)} <span>${listing.rating.average} (${listing.rating.count})</span>` : html`<span class="muted">New</span>`}
          ${listing.ownerVerified ? html`<span class="verified">${icon('check')} Verified owner</span>` : ''}
        </p>
        <p class="card-price">${bestRate(listing)}${listing.deposit ? html`<span class="rate-text">Deposit ${money(listing.deposit)}</span>` : ''}</p>
      </div>
    </a>
    ${compare ? html`<button type="button" class="compare-toggle" data-compare="${listing.id}" aria-pressed="${compare.has(listing.id)}">
      ${icon(compare.has(listing.id) ? 'check' : 'compare')} Compare</button>` : ''}
  </article>`;
}

export const statusLabel = (status) => bookingStatuses[status] || status;
export const statusPill = (status) => html`<span class="pill pill-${status}">${statusLabel(status)}</span>`;

export function moneyRows(rows) {
  return html`<dl class="money-rows">${rows.filter(Boolean).map(([label, value, strong]) =>
    html`<div class="${strong ? 'total' : ''}"><dt>${label}</dt><dd>${value}</dd></div>`)}</dl>`;
}

export function emptyState(iconName, title, text, action = '') {
  return html`<div class="empty-state">${icon(iconName)}<h3>${title}</h3><p>${text}</p>${action}</div>`;
}

export function pageHeader(title, subtitle = '', actions = '') {
  return html`<header class="page-header"><div><h1>${title}</h1>${subtitle ? html`<p>${subtitle}</p>` : ''}</div>${actions}</header>`;
}

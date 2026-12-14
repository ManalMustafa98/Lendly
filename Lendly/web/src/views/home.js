import { categoryIcon, dateNearToday, money, plural, units } from '../../../shared/core.mjs';
import { api } from '../api.js';
import { navigate, state } from '../main.js';
import { $, $$, html, icon, mount, openModal } from '../ui.js';
import { emptyState, listingCard, rateList } from './components.js';

const cityOptions = (selected = '') => html`<option value="">All Pakistan</option>${Object.keys(state.meta.cities).map((city) =>
  html`<option value="${city}" ${city === selected ? 'selected' : ''}>${city}</option>`)}`;
const areaOptions = (city, selected = '') => html`<option value="">${city ? `All of ${city}` : 'Choose a city first'}</option>${(state.meta.cities[city] || []).map((area) =>
  html`<option value="${area}" ${area === selected ? 'selected' : ''}>${area}</option>`)}`;
const categoryOptions = (selected = '') => html`<option value="">All categories</option>${state.meta.categories.map(({ name }) =>
  html`<option value="${name}" ${name === selected ? 'selected' : ''}>${name}</option>`)}`;

function searchForm(query = {}, { standalone = false } = {}) {
  return html`<form class="search-panel${standalone ? ' search-panel-page' : ''}" id="search-form" role="search">
    <div class="search-heading"><span class="search-icon">${icon('search')}</span><h2>Find equipment near you</h2></div>
    <div class="search-fields">
      <label>What do you need?<input name="q" type="search" placeholder="e.g. DSLR camera, generator" maxlength="120" value="${query.q || ''}"></label>
      <label>City<select name="city" id="search-city">${cityOptions(query.city)}</select></label>
      <label>Area<select name="area" id="search-area">${areaOptions(query.city, query.area)}</select></label>
      <label>Category<select name="category">${categoryOptions(query.category)}</select></label>
      <label>From <span class="label-hint">optional</span><input name="startDate" type="date" min="${dateNearToday(0)}" value="${query.startDate || ''}"></label>
      <fieldset><legend>For how long?</legend><div class="duration-inputs">
        <input name="amount" type="number" min="1" max="720" value="${query.amount || '1'}" aria-label="Duration">
        <select name="unit" aria-label="Unit">${Object.keys(units).map((unit) => html`<option value="${unit}" ${unit === (query.unit || 'day') ? 'selected' : ''}>${unit[0].toUpperCase() + unit.slice(1)}s</option>`)}</select>
      </div></fieldset>
    </div>
    <div class="search-actions">
      <div class="filter-chips">
        ${[['delivery', 'Delivery available'], ['protected', 'Lendly Protect'], ['verified', 'Verified owners'], ['instant', 'Instant book']].map(([name, label]) =>
          html`<label class="chip"><input type="checkbox" name="${name}" value="1" ${query[name] === '1' ? 'checked' : ''}> ${label}</label>`)}
      </div>
      <button class="button button-primary match-button" type="submit">${icon('search')} Search</button>
    </div>
  </form>`;
}

function wireSearchForm(root) {
  const form = $('#search-form', root);
  $('#search-city', form).addEventListener('change', (event) => mount($('#search-area', form), areaOptions(event.target.value)));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ''));
    if (!values.startDate) { delete values.amount; delete values.unit; }
    navigate(`#/search?${new URLSearchParams(values)}`);
  });
}

export async function homeView(app) {
  const { listings } = await api('/listings?sort=rating', { auth: false });
  mount(app, html`
    <section class="hero">
      <div class="hero-picture"></div>
      <div class="hero-copy">
        <p class="hero-location">${icon('pin')} Karachi · Lahore · Islamabad · and 5 more cities</p>
        <h1>Rent it.<br><em>Don't buy it.</em></h1>
        <p class="hero-description">Cameras, generators, tools, machinery and more, from verified owners near you. Pay Lendly securely; owners get paid after a safe return.</p>
      </div>
    </section>
    ${searchForm()}
    <section class="section">
      <div class="section-heading"><h2>Browse by category</h2></div>
      <div class="category-grid">${state.meta.categories.map(({ name }) => html`
        <a class="category-tile" href="#/search?category=${encodeURIComponent(name)}">${icon(categoryIcon(name))}<span>${name}</span></a>`)}</div>
    </section>
    <section class="section">
      <div class="section-heading split"><h2>Top-rated near you</h2><a class="text-link" href="#/search">See all ${icon('arrow')}</a></div>
      <div class="card-grid">${listings.slice(0, 6).map((listing) => listingCard(listing))}</div>
    </section>
    <section class="section how">
      <div class="how-col"><h2>Renting on Lendly</h2><ol>
        <li><b>Find it.</b> Search by city, dates and budget. See the full price, deposit included, before you book.</li>
        <li><b>Book and pay Lendly.</b> Pay by card or bank transfer. The owner is paid only after the item comes back safely.</li>
        <li><b>Pick up, use, return.</b> Check the item together at pickup and return. Your deposit comes back automatically.</li></ol></div>
      <div class="how-col"><h2>Lending on Lendly</h2><ol>
        <li><b>List for free.</b> Add photos, your rates and a security deposit. Verify your CNIC once.</li>
        <li><b>Protect it.</b> Add Lendly Protect to cover accidental damage and theft during rentals.</li>
        <li><b>Get paid.</b> Lendly keeps a ${state.meta.fees.ownerCommissionBps / 100}% commission and pays the rest to your bank, JazzCash or Easypaisa.</li></ol>
        <a class="button button-lime" href="#/lend/new">${icon('plus')} List your equipment</a></div>
    </section>`);
  wireSearchForm(app);
}

const compareIds = new Set();

export async function searchView(app, _params, query) {
  const params = new URLSearchParams();
  for (const key of ['q', 'city', 'area', 'category', 'delivery', 'protected', 'verified', 'instant', 'sort', 'page', 'minPrice', 'maxPrice']) {
    if (query[key]) params.set(key, query[key]);
  }
  if (query.startDate) {
    const amount = Number(query.amount) || 1;
    const unit = units[query.unit] ? query.unit : 'day';
    const start = Date.parse(`${query.startDate}T09:00:00+05:00`);
    params.set('start', `${query.startDate}T09:00`);
    params.set('end', new Date(start + amount * units[unit].hours * 3_600_000 + 5 * 3_600_000).toISOString().slice(0, 16));
  }
  const { listings, total, page, pageSize } = await api(`/listings?${params}`, { auth: false });
  const pages = Math.ceil(total / pageSize);
  const link = (changes) => `#/search?${new URLSearchParams({ ...query, ...changes })}`;
  mount(app, html`
    ${searchForm(query, { standalone: true })}
    <section class="section">
      <div class="section-heading split">
        <div><h2>${query.q ? `Results for “${query.q}”` : query.category || 'All equipment'}</h2>
          <p class="muted">${plural(total, 'listing')}${query.city ? ` in ${query.area ? `${query.area}, ` : ''}${query.city}` : ' across Pakistan'}${query.startDate ? ` · available from ${query.startDate}` : ''}</p></div>
        <label class="inline-label">Sort <select id="sort">
          ${[['', 'Best match'], ['rating', 'Top rated'], ['price_low', 'Price: low to high'], ['price_high', 'Price: high to low'], ['newest', 'Newest']].map(([value, label]) =>
            html`<option value="${value}" ${value === (query.sort || '') ? 'selected' : ''}>${label}</option>`)}
        </select></label>
      </div>
      ${listings.length ? html`<div class="card-grid" id="results">${listings.map((listing) => listingCard(listing, { compare: compareIds }))}</div>`
        : emptyState('search', 'No equipment matches', 'Try another city, fewer filters, or different dates.', html`<a class="button button-quiet" href="#/search">Clear search</a>`)}
      ${pages > 1 ? html`<nav class="pagination" aria-label="Pages">
        ${page > 1 ? html`<a class="button button-quiet" href="${link({ page: page - 1 })}">Previous</a>` : ''}
        <span>Page ${page} of ${pages}</span>
        ${page < pages ? html`<a class="button button-quiet" href="${link({ page: page + 1 })}">Next</a>` : ''}</nav>` : ''}
    </section>
    <div class="compare-tray" id="compare-tray" hidden>
      <strong id="compare-count"></strong>
      <div class="tray-actions"><button type="button" class="button button-quiet" id="compare-clear">Clear</button>
      <button type="button" class="button button-primary" id="compare-open">Compare</button></div>
    </div>`);
  wireSearchForm(app);
  $('#sort', app).addEventListener('change', (event) => navigate(link({ sort: event.target.value, page: 1 })));

  const byId = new Map(listings.map((listing) => [listing.id, listing]));
  const updateTray = () => {
    $('#compare-tray').hidden = compareIds.size === 0;
    $('#compare-count').textContent = `${plural(compareIds.size, 'listing')} selected`;
    $('#compare-open').disabled = compareIds.size < 2;
    $$('[data-compare]', app).forEach((button) => button.setAttribute('aria-pressed', String(compareIds.has(button.dataset.compare))));
  };
  $('#results', app)?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-compare]');
    if (!button) return;
    const id = button.dataset.compare;
    if (compareIds.has(id)) compareIds.delete(id);
    else if (compareIds.size < 3) compareIds.add(id);
    updateTray();
  });
  $('#compare-clear').addEventListener('click', () => { compareIds.clear(); updateTray(); });
  $('#compare-open').addEventListener('click', () => {
    const chosen = [...compareIds].map((id) => byId.get(id)).filter(Boolean);
    openModal('Compare equipment', html`<div class="table-wrap"><table class="comparison-table">
      <thead><tr><th scope="col">Detail</th>${chosen.map((listing) => html`<th scope="col"><a href="#/listings/${listing.id}">${listing.title}</a></th>`)}</tr></thead>
      <tbody>
        <tr><th scope="row">Location</th>${chosen.map((listing) => html`<td>${listing.area}, ${listing.city}</td>`)}</tr>
        <tr><th scope="row">Rates</th>${chosen.map((listing) => html`<td>${rateList(listing)}</td>`)}</tr>
        <tr><th scope="row">Deposit</th>${chosen.map((listing) => html`<td>${money(listing.deposit)}</td>`)}</tr>
        <tr><th scope="row">Lendly Protect</th>${chosen.map((listing) => html`<td>${listing.protection ? listing.protection.plan : 'No'}</td>`)}</tr>
        <tr><th scope="row">Delivery</th>${chosen.map((listing) => html`<td>${listing.deliveryAvailable ? 'Yes' : 'Pickup only'}</td>`)}</tr>
        <tr><th scope="row">Rating</th>${chosen.map((listing) => html`<td>${listing.rating ? `${listing.rating.average} (${listing.rating.count})` : 'New'}</td>`)}</tr>
      </tbody></table></div>`, { wide: true });
  });
  // Drop selections that are not on this page.
  for (const id of compareIds) if (!byId.has(id)) compareIds.delete(id);
  updateTray();
}

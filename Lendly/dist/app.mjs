import {
  areas, categories, categoryIcons, buildRequest, dateNearToday, displayDate, findMatches,
  listingFromFields, localDateTime, money, parseKarachi, quantity, quote, seedListings
} from './marketplace.mjs';

const $ = (selector) => document.querySelector(selector);
const iconPaths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v5m8-5v5M4 11h16"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  sparkles: '<path d="M9 3 7 8 2 10l5 2 2 5 2-5 5-2-5-2-2-5ZM17 13l1.3 3.7L22 18l-3.7 1.3L17 23l-1.3-3.7L12 18l3.7-1.3L17 13Zm1-11v4m-2-2h4"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm-8 4.5 8 4.5 8-4.5M12 12v9M8 5.25l8 4.5"/>',
  camera: '<path d="M5 6h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="12.5" r="3.5"/>',
  kitchen: '<path d="M5 3v8c0 2 4 2 4 0V3M7 3v18m11 0V3c-3 1-4 4-4 8v2h4"/>',
  tools: '<path d="M14 7a4 4 0 0 0-5-4l2 2-2 2-2-2a4 4 0 0 0 4 5l7 7a2 2 0 0 0 3-3l-7-7Zm-7 7-4 4a2 2 0 0 0 3 3l4-4"/>',
  print: '<path d="M7 8V3h10v5M7 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-3M7 13h10v8H7zM6 11h.1"/>',
  compare: '<rect x="3" y="5" width="7" height="14" rx="1.4"/><rect x="14" y="5" width="7" height="14" rx="1.4"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'
};

function iconMarkup(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name]}</svg>`;
}

function icon(name) {
  return `<span data-icon="${name}" aria-hidden="true">${iconMarkup(name)}</span>`;
}

const escapeText = (value) => String(value).replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const storageKey = 'lendly.marketplace.listings.v1';
const rentalsStorageKey = 'lendly.marketplace.rentals.v1';
const accountsStorageKey = 'lendly.auth.accounts.v1';
const sessionStorageKey = 'lendly.auth.session.v1';
const passwordIterations = 210_000;
const seeds = seedListings();
const searchForm = $('#search-form');
const listingForm = $('#listing-form');
const dialog = $('#listing-dialog');
const inventory = $('#inventory');
const cards = $('#cards');
const loginForm = $('#login-form');
const signupForm = $('#signup-form');
let activeCategory = '';
let activeRentalListing = null;
let photoPreviewUrl = '';
let request = null;
let compareIds = new Set();
let ownerListings = readListings();
let toastTimer;
let ownerView = false;
let accountView = false;
let currentUser = null;

function readListings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function readRentals() {
  let serialized;
  try {
    serialized = localStorage.getItem(rentalsStorageKey);
  } catch {
    throw new Error('Browser storage is unavailable. Enable site storage and try again.');
  }
  if (!serialized) return [];
  let rentals;
  try {
    rentals = JSON.parse(serialized);
  } catch {
    throw new Error('Saved rental requests could not be read. Clear this browser’s Lendly rental data and try again.');
  }
  if (!Array.isArray(rentals) || rentals.some((rental) =>
    !rental || typeof rental.listingId !== 'string' || !Number.isFinite(rental.start)
    || !Number.isFinite(rental.end) || rental.end <= rental.start)) {
    throw new Error('Saved rental data is invalid. Clear this browser’s Lendly rental data and try again.');
  }
  return rentals;
}

function readAccounts() {
  let serialized;
  try {
    serialized = localStorage.getItem(accountsStorageKey);
  } catch {
    throw new Error('Browser storage is unavailable. Enable site storage and try again.');
  }
  if (!serialized) return [];
  let accounts;
  try {
    accounts = JSON.parse(serialized);
  } catch {
    throw new Error('Saved account data could not be read. Clear this browser’s Lendly account data and sign up again.');
  }
  if (!Array.isArray(accounts) || accounts.some((account) =>
    !account || typeof account.email !== 'string' || typeof account.name !== 'string'
    || typeof account.salt !== 'string' || typeof account.passwordHash !== 'string')) {
    throw new Error('Saved account data is invalid. Clear this browser’s Lendly account data and sign up again.');
  }
  return accounts;
}

function saveAccounts(accounts) {
  try {
    localStorage.setItem(accountsStorageKey, JSON.stringify(accounts));
  } catch {
    throw new Error('Could not save this account in browser storage. Check available storage and try again.');
  }
}

function restoreSession() {
  try {
    const email = sessionStorage.getItem(sessionStorageKey);
    if (!email) return null;
    const account = readAccounts().find((saved) => saved.email === email);
    return account ? { email: account.email, name: account.name } : null;
  } catch {
    return null;
  }
}

function toHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error('Saved password data is invalid.');
  return Uint8Array.from(value.match(/.{2}/g), (byte) => parseInt(byte, 16));
}

async function hashPassword(password, salt) {
  if (!crypto.subtle) throw new Error('Secure password hashing is unavailable. Open Lendly through localhost or HTTPS.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt, iterations: passwordIterations, hash: 'SHA-256'
  }, key, 256);
  return toHex(new Uint8Array(derived));
}

function hashesMatch(expected, actual) {
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
}

function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not process this photo. Try a different image.'));
    }, 'image/webp', quality);
  });
}

function blobDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read the processed photo.'));
    });
    reader.addEventListener('error', () => reject(new Error('Could not read the processed photo.')));
    reader.readAsDataURL(blob);
  });
}

async function prepareListingPhoto(file) {
  if (!file) return '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPG, PNG, or WebP photo.');
  }
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a photo smaller than 10 MB.');

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Could not open this photo. Try a different image.');
  }

  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo processing is unavailable in this browser.');
    for (const maxSide of [1000, 800, 640]) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.8, 0.68, 0.56]) {
        const blob = await canvasBlob(canvas, quality);
        if (blob.size <= 450 * 1024) return await blobDataUrl(blob);
      }
    }
    throw new Error('This photo is still too large after compression. Choose a smaller image.');
  } finally {
    bitmap.close();
  }
}

function clearListingPhotoPreview() {
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = '';
  $('#listing-image-preview-img').removeAttribute('src');
  $('#listing-image-preview').hidden = true;
}

function listingImageMarkup(listing, alt = '') {
  const src = listing.imageData || (listing.image ? `assets/${listing.image}.webp` : '');
  return src
    ? `<img src="${escapeText(src)}" alt="${escapeText(alt)}" loading="lazy">`
    : icon(categoryIcons[listing.category] || 'box');
}

function showAccountMessage(message, error = false) {
  const status = $('#account-message');
  status.textContent = message;
  status.classList.toggle('error', error);
  status.hidden = !message;
}

function enterMarketplace(account) {
  try {
    sessionStorage.setItem(sessionStorageKey, account.email);
  } catch {
    showAccountMessage('Could not start a sign-in session. Enable browser session storage and try again.', true);
    return false;
  }
  currentUser = { email: account.email, name: account.name };
  location.hash = '#browse';
  updateView();
  toast(`Welcome${account.name ? `, ${account.name}` : ''}.`);
  return true;
}

const allListings = () => [...ownerListings, ...seeds];
const getListing = (id) => allListings().find((listing) => listing.id === id);
const availabilityWindow = (listing) => `${displayDate(listing.from)} – ${displayDate(listing.to)} PKT`;
const unitRate = (listing) => `${money(listing.rate)} / ${listing.unit}`;

function setError(selector, message = '') {
  const alert = $(selector);
  alert.textContent = message;
  alert.hidden = !message;
}

function toast(message) {
  window.clearTimeout(toastTimer);
  $('#toast-message').textContent = message;
  $('#toast').hidden = false;
  toastTimer = window.setTimeout(() => { $('#toast').hidden = true; }, 4500);
}

function indicateCategory() {
  $('#categories').querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.category === activeCategory));
  });
}

function listingCard(listing, result, best) {
  const name = escapeText(listing.name);
  const id = escapeText(listing.id);
  const compared = compareIds.has(listing.id);
  const preview = listingImageMarkup(listing);
  const badge = best ? `<span class="card-badge best">${icon('sparkles')} Top match</span>` : '';
  const now = Date.now();
  const status = result ? 'Available for your rental' : listing.to < now ? 'Availability ended'
    : listing.from > now ? `From ${displayDate(listing.from)}` : `Available until ${displayDate(listing.to)}`;
  const price = result
    ? `<strong>${money(result.total)}</strong> total<span class="rate-text">${quantity(result.chargedUnits, listing.unit)} at ${unitRate(listing)}</span>`
    : `<strong>${money(listing.rate)}</strong> / ${listing.unit}`;
  return `<article class="listing-card">
    <div class="card-image" data-category="${escapeText(listing.category)}">${preview}${badge}</div>
    <div class="card-content">
      <p class="card-category">${escapeText(listing.category)}</p>
      <h3>${name}</h3>
      <p class="card-location">${icon('pin')}${escapeText(listing.area)}</p>
      <p class="card-availability ${!result && listing.from > now ? 'unavailable' : ''}">${icon('calendar')}${status}</p>
      <p class="card-price">${price}</p>
      <div class="card-actions">
        <button class="button button-primary rent-button" type="button" data-rent="${id}" aria-label="Rent ${name}">Rent</button>
        <button class="button button-quiet" type="button" data-details="${id}" aria-label="View details for ${name}">View details</button>
        <button class="button button-quiet compare-button" type="button" data-compare="${id}" aria-label="Compare ${name}" aria-pressed="${compared}">${icon(compared ? 'check' : 'compare')} Compare</button>
      </div>
    </div>
  </article>`;
}

function renderInventory() {
  const title = $('#inventory-title');
  const description = $('#inventory-description');
  const context = $('#search-context');
  const empty = $('#empty-state');
  $('#categories').hidden = Boolean(request);
  $('#results-controls').hidden = !request;
  context.hidden = !request;
  if (!request) {
    const listings = allListings().filter((listing) => !activeCategory || listing.category === activeCategory);
    title.textContent = 'Explore equipment';
    const listingCount = quantity(listings.length, 'listing');
    description.textContent = activeCategory ? listingCount : `${listingCount} across Karachi`;
    indicateCategory();
    cards.innerHTML = listings.map((listing) => listingCard(listing)).join('');
    empty.hidden = listings.length > 0;
    $('#empty-state h3').textContent = 'No equipment in this category';
    $('#empty-description').textContent = 'No equipment has been listed in this category yet.';
    $('#edit-search').textContent = 'Show all equipment';
    return;
  }
  const { matches, matchingEquipment, availableEquipment } = findMatches(allListings(), request);
  const best = matches[0]?.listing.id;
  const sort = $('#sort').value;
  if (sort === 'low') matches.sort((a, b) => a.total - b.total);
  if (sort === 'high') matches.sort((a, b) => b.total - a.total);
  const unavailable = matchingEquipment - availableEquipment;
  const overBudget = availableEquipment - matches.length;
  const excluded = [unavailable ? `${unavailable} unavailable for your dates` : '', overBudget ? `${overBudget} over budget` : ''].filter(Boolean);
  title.textContent = 'Recommended equipment';
  description.textContent = [`${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`, ...excluded].join(' · ');
  context.textContent = [request.need, request.area || 'All Karachi', quantity(request.amount, request.unit),
    `${displayDate(request.start)} – ${displayDate(request.end)} PKT`,
    request.budget === null ? 'Any budget' : `Up to ${money(request.budget)} total`].join(' · ');
  cards.innerHTML = matches.map((result) => listingCard(result.listing, result, result.listing.id === best)).join('');
  empty.hidden = matches.length > 0;
  $('#empty-state h3').textContent = 'No matches for this search';
  $('#empty-description').textContent = !matchingEquipment
    ? 'Try a broader equipment name or search all Karachi neighborhoods.'
    : !availableEquipment ? 'Try a different start time or a shorter rental.'
      : 'Try a higher budget or a shorter rental.';
  $('#edit-search').textContent = 'Edit search';
}

function renderOwner() {
  $('#owner-count').textContent = quantity(ownerListings.length, 'listing');
  $('#owner-items').innerHTML = ownerListings.length
    ? ownerListings.map((listing) => `<article class="owner-item">
        ${listing.imageData ? `<img class="owner-item-image" src="${escapeText(listing.imageData)}" alt="${escapeText(listing.name)}" loading="lazy">` : ''}
        <h3>${escapeText(listing.name)}</h3>
        <p>${escapeText(listing.area)} · ${unitRate(listing)}</p>
        <p>${icon('calendar')} ${availabilityWindow(listing)}</p>
        <button type="button" class="button button-quiet" data-find="${escapeText(listing.id)}">Find in marketplace</button>
      </article>`).join('')
    : `<div class="owner-empty"><span class="empty-icon" data-icon="box" aria-hidden="true">${iconMarkup('box')}</span>
        <h3>No listings yet</h3><p>Your equipment will appear here after you add a listing.</p>
      </div>`;
}

function renderTray() {
  const count = compareIds.size;
  $('#compare-tray').hidden = ownerView || count === 0;
  $('#compare-count').textContent = `${quantity(count, 'listing')} selected`;
  $('#compare-hint').textContent = count < 2 ? 'Select at least two listings.' : 'Compare up to three listings.';
  $('#open-compare').disabled = count < 2;
  cards.querySelectorAll('[data-compare]').forEach((button) => {
    const selected = compareIds.has(button.dataset.compare);
    button.setAttribute('aria-pressed', String(selected));
    button.innerHTML = `${icon(selected ? 'check' : 'compare')} Compare`;
  });
}

function showResults() {
  $('#inventory-title').focus({ preventScroll: true });
  inventory.scrollIntoView({ block: 'start', behavior: 'instant' });
}

let showResultsOnNavigate = false;
function updateView() {
  if (!currentUser && location.hash !== '#account') {
    location.hash = '#account';
    return;
  }
  if (currentUser && location.hash === '#account') {
    location.hash = '#browse';
    return;
  }
  ownerView = ['#owner', '#list'].includes(location.hash);
  accountView = location.hash === '#account';
  $('#renter-view').hidden = ownerView || accountView;
  $('#owner-view').hidden = !ownerView;
  $('#account-view').hidden = !accountView;
  $('#nav-account').hidden = Boolean(currentUser);
  $('#logout-button').hidden = !currentUser;
  $('#nav-browse').toggleAttribute('aria-current', !ownerView && !accountView);
  $('#nav-owner').toggleAttribute('aria-current', ownerView);
  $('#nav-account').toggleAttribute('aria-current', accountView);
  (accountView ? $('#nav-account') : ownerView ? $('#nav-owner') : $('#nav-browse')).setAttribute('aria-current', 'page');
  renderOwner();
  renderInventory();
  renderTray();
  if (accountView) {
    $('#account-title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } else if (location.hash === '#list') {
    $('#listing-title').focus({ preventScroll: true });
    $('#listing-panel').scrollIntoView({ block: 'start' });
  } else if (showResultsOnNavigate && !ownerView) {
    showResultsOnNavigate = false;
    showResults();
  } else {
    window.scrollTo(0, 0);
  }
}

function setSearchValues(values) {
  Object.entries(values).forEach(([name, value]) => { searchForm.elements.namedItem(name).value = value; });
  updateDurationLimit();
}

function seedListingDates() {
  listingForm.elements.from.value = `${dateNearToday(1)}T08:00`;
  listingForm.elements.to.value = `${dateNearToday(8)}T20:00`;
}

function updateDurationLimit() {
  searchForm.elements.amount.max = searchForm.elements.unit.value === 'day' ? '30' : '720';
}

function resetComparison() {
  compareIds.clear();
  renderTray();
}

function runSearch() {
  try {
    request = buildRequest(Object.fromEntries(new FormData(searchForm)));
    setError('#search-error');
  } catch (error) {
    setError('#search-error', error.message);
    return false;
  }
  $('#sort').value = 'best';
  resetComparison();
  renderInventory();
  if (!ownerView) showResults();
  return true;
}

function showDetails(listing) {
  const pricing = request ? quote(listing, request) : null;
  const photo = listing.imageData || listing.image
    ? `<img class="dialog-image" src="${escapeText(listing.imageData || `assets/${listing.image}.webp`)}" alt="${escapeText(listing.name)}">`
    : '';
  $('#dialog-title').textContent = listing.name;
  $('#dialog-body').innerHTML = `${photo}<p>${escapeText(listing.description || listing.category)}</p>
    <dl class="dialog-facts">
      <div><dt>Neighborhood</dt><dd>${escapeText(listing.area)}</dd></div>
      <div><dt>Rental rate</dt><dd>${unitRate(listing)}</dd></div>
      <div><dt>Available from</dt><dd>${displayDate(listing.from)} PKT</dd></div>
      <div><dt>Available until</dt><dd>${displayDate(listing.to)} PKT</dd></div>
    </dl>${pricing ? `<p class="dialog-note"><strong>${money(pricing.total)} total</strong> · ${quantity(pricing.chargedUnits, listing.unit)} at ${unitRate(listing)} · Available for your rental.</p>` : ''}`;
  dialog.showModal();
}

function getRentalQuote(listing, fields) {
  const rentalRequest = buildRequest({
    need: listing.name,
    area: listing.area,
    startDate: fields.startDate,
    startTime: fields.startTime,
    amount: fields.amount,
    unit: fields.unit,
    budget: ''
  });
  if (rentalRequest.start <= Date.now()) throw new Error('Choose a future start date and time.');
  const pricing = quote(listing, rentalRequest);
  if (!pricing.available) {
    throw new Error(`Choose a time within this listing’s availability: ${availabilityWindow(listing)}.`);
  }
  const overlaps = readRentals().some((rental) =>
    rental.listingId === listing.id && rental.start < rentalRequest.end && rental.end > rentalRequest.start);
  if (overlaps) throw new Error('This item already has a rental request during that time.');
  return { rentalRequest, pricing };
}

function updateRentalEstimate(listing, form) {
  const estimate = $('#rent-estimate');
  try {
    const { rentalRequest, pricing } = getRentalQuote(listing, Object.fromEntries(new FormData(form)));
    estimate.textContent = `Estimated total: ${money(pricing.total)} · ${quantity(pricing.chargedUnits, listing.unit)} at ${unitRate(listing)} · ${displayDate(rentalRequest.start)} PKT`;
  } catch (error) {
    estimate.textContent = error.message;
  }
}

function showRentalConfirmation(listing, rental) {
  activeRentalListing = null;
  $('#dialog-title').textContent = 'Rental request saved';
  $('#dialog-body').innerHTML = `<p>Your request is saved in this browser prototype.</p>
    <dl class="dialog-facts">
      <div><dt>Equipment</dt><dd>${escapeText(listing.name)}</dd></div>
      <div><dt>Rental period</dt><dd>${displayDate(rental.start)} – ${displayDate(rental.end)} PKT</dd></div>
      <div><dt>Duration</dt><dd>${quantity(rental.chargedUnits, listing.unit)}</dd></div>
      <div><dt>Estimated total</dt><dd>${money(rental.total)}</dd></div>
    </dl>
    <p class="dialog-note">This demo does not process payment or notify the equipment owner.</p>`;
  toast(`Rental request saved for ${listing.name}.`);
}

function showRentalForm(listing) {
  activeRentalListing = listing;
  const suggestedStart = parseKarachi(`${dateNearToday(1)}T10:00`);
  const start = listing.from > suggestedStart ? listing.from : suggestedStart;
  const [startDate, startTime] = localDateTime(start).split('T');
  const hourSelected = listing.unit === 'hour' ? ' selected' : '';
  const daySelected = listing.unit === 'day' ? ' selected' : '';
  $('#dialog-title').textContent = `Rent ${listing.name}`;
  $('#dialog-body').innerHTML = `<p>Available ${availabilityWindow(listing)} · ${unitRate(listing)}</p>
    <form id="rent-form" class="rent-form">
      <div class="rent-fields">
        <label for="rent-start-date">Start date
          <input id="rent-start-date" name="startDate" type="date" min="${dateNearToday(0)}" value="${startDate}" required>
        </label>
        <label for="rent-start-time">Start time <span class="label-hint">PKT</span>
          <input id="rent-start-time" name="startTime" type="time" value="${startTime}" required>
        </label>
        <label for="rent-amount">Duration
          <input id="rent-amount" name="amount" type="number" min="1" max="${listing.unit === 'day' ? 30 : 720}" step="1" value="1" required>
        </label>
        <label for="rent-unit">Unit
          <select id="rent-unit" name="unit">
            <option value="hour"${hourSelected}>Hours</option>
            <option value="day"${daySelected}>Days</option>
          </select>
        </label>
      </div>
      <p id="rent-estimate" class="rent-estimate" aria-live="polite"></p>
      <p class="booking-note">Confirming saves a local demo request only. No payment is taken and the owner is not notified.</p>
      <p id="rent-error" class="form-error" role="alert" hidden></p>
      <button class="button button-primary" type="submit">Confirm rental request</button>
    </form>`;
  const form = $('#rent-form');
  const unitInput = $('#rent-unit');
  const amountInput = $('#rent-amount');
  const updateEstimate = () => updateRentalEstimate(listing, form);
  unitInput.addEventListener('change', () => {
    amountInput.max = unitInput.value === 'day' ? '30' : '720';
    updateEstimate();
  });
  form.addEventListener('input', () => {
    setError('#rent-error');
    updateEstimate();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const { rentalRequest, pricing } = getRentalQuote(listing, Object.fromEntries(new FormData(form)));
      const rental = {
        id: crypto.randomUUID(),
        listingId: listing.id,
        listingName: listing.name,
        userEmail: currentUser.email,
        start: rentalRequest.start,
        end: rentalRequest.end,
        chargedUnits: pricing.chargedUnits,
        total: pricing.total
      };
      let rentals;
      try {
        rentals = readRentals();
        localStorage.setItem(rentalsStorageKey, JSON.stringify([...rentals, rental]));
      } catch (error) {
        throw error instanceof Error ? error : new Error('Could not save this rental request.');
      }
      showRentalConfirmation(listing, rental);
    } catch (error) {
      setError('#rent-error', error instanceof Error ? error.message : 'Could not save this rental request.');
    } finally {
      submit.disabled = false;
    }
  });
  updateEstimate();
  dialog.showModal();
}

function showComparison() {
  const selected = [...compareIds].map(getListing).filter(Boolean);
  if (selected.length < 2) return;
  const selectedQuotes = request ? selected.map((listing) => quote(listing, request)) : [];
  const totalMin = Math.min(...selectedQuotes.map((pricing) => pricing.total));
  const rows = [
    ['Neighborhood', selected.map((listing) => escapeText(listing.area))],
    ['Rental rate', selected.map(unitRate)],
    ['Availability window', selected.map(availabilityWindow)]
  ];
  if (request) rows.push(
    ['Fits your rental window', selectedQuotes.map((pricing) => pricing.available ? 'Available' : 'Unavailable')],
    ['Total for your rental', selectedQuotes.map((pricing, i) =>
      `${money(pricing.total)}<br>${quantity(pricing.chargedUnits, selected[i].unit)} charged`)]
  );
  $('#dialog-title').textContent = 'Compare equipment';
  $('#dialog-body').innerHTML = `<p>${request
    ? `${quantity(request.amount, request.unit)} starting ${displayDate(request.start)} PKT`
    : 'Enter a rental date and duration to compare total prices.'}</p>
    <div class="table-wrap" tabindex="0" aria-label="Equipment comparison">
      <table class="comparison-table">
        <thead><tr><th scope="col">Listing details</th>${selected.map((listing) => `<th scope="col">${escapeText(listing.name)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([label, values]) => `<tr><th scope="row">${label}</th>${values.map((value, i) =>
          `<td${label === 'Total for your rental' && selectedQuotes[i].total === totalMin ? ' class="best-total"' : ''}>${value}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>`;
  dialog.showModal();
}

document.querySelectorAll('[data-icon]').forEach((placeholder) => {
  placeholder.innerHTML = iconMarkup(placeholder.dataset.icon);
  placeholder.setAttribute('aria-hidden', 'true');
});
const optionMarkup = (values) => values.map((value) => `<option value="${escapeText(value)}">${escapeText(value)}</option>`).join('');
$('#area').insertAdjacentHTML('beforeend', optionMarkup(areas));
$('#listing-area').insertAdjacentHTML('beforeend', optionMarkup(areas));
$('#listing-category').insertAdjacentHTML('beforeend', optionMarkup(categories));
$('#categories').innerHTML = ['', ...categories].map((category) =>
  `<button class="category" type="button" data-category="${escapeText(category)}" aria-pressed="false">${icon(categoryIcons[category] || 'grid')}${escapeText(category || 'All equipment')}</button>`).join('');

$('#start-date').value = dateNearToday(1);
seedListingDates();
currentUser = restoreSession();
if (!currentUser && location.hash !== '#account') location.hash = '#account';
if (currentUser && location.hash === '#account') location.hash = '#browse';
updateView();
window.addEventListener('hashchange', updateView);
window.addEventListener('storage', ({ key }) => {
  if (key !== storageKey && key !== null) return;
  ownerListings = readListings();
  compareIds = new Set([...compareIds].filter(getListing));
  renderOwner();
  renderInventory();
  renderTray();
});
document.addEventListener('click', (event) => {
  const nav = event.target.closest('a[href^="#"]');
  if (nav?.getAttribute('href') === location.hash) {
    event.preventDefault();
    updateView();
  }
});

searchForm.addEventListener('submit', (event) => { event.preventDefault(); runSearch(); });
searchForm.elements.unit.addEventListener('change', updateDurationLimit);
searchForm.addEventListener('input', () => setError('#search-error'));
$('#demo-button').addEventListener('click', () => {
  setSearchValues({ need: 'Commercial oven', area: 'Gulshan-e-Iqbal', startDate: dateNearToday(1),
    startTime: '10:00', amount: 4, unit: 'hour', budget: 5500 });
  runSearch();
});
$('#sort').addEventListener('change', renderInventory);
$('#clear-search').addEventListener('click', () => {
  request = null;
  activeCategory = '';
  resetComparison();
  renderInventory();
  showResults();
});
$('#edit-search').addEventListener('click', () => {
  if (request) $('#need').focus();
  else { activeCategory = ''; renderInventory(); showResults(); }
});
$('#categories').addEventListener('click', (event) => {
  const category = event.target.closest('[data-category]');
  if (!category) return;
  activeCategory = category.dataset.category;
  renderInventory();
});
cards.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.rent) {
    const listing = getListing(button.dataset.rent);
    if (listing) showRentalForm(listing);
  }
  if (button.dataset.details) {
    const listing = getListing(button.dataset.details);
    if (listing) showDetails(listing);
  }
  if (button.dataset.compare) {
    const id = button.dataset.compare;
    if (compareIds.has(id)) compareIds.delete(id);
    else if (compareIds.size < 3) compareIds.add(id);
    else toast('Select up to three listings to compare.');
    renderTray();
  }
});
$('#clear-compare').addEventListener('click', () => {
  resetComparison();
  $('#inventory-title').focus({ preventScroll: true });
});
$('#open-compare').addEventListener('click', showComparison);

function showAccountForm(signup) {
  loginForm.hidden = signup;
  signupForm.hidden = !signup;
  $('#login-tab').setAttribute('aria-pressed', String(!signup));
  $('#signup-tab').setAttribute('aria-pressed', String(signup));
  showAccountMessage('');
}

$('#login-tab').addEventListener('click', () => showAccountForm(false));
$('#signup-tab').addEventListener('click', () => showAccountForm(true));
loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector('[type="submit"]');
  submit.disabled = true;
  showAccountMessage('');
  try {
    const fields = Object.fromEntries(new FormData(loginForm));
    const email = fields.email.trim().toLowerCase();
    const account = readAccounts().find((saved) => saved.email === email);
    const salt = account ? fromHex(account.salt) : crypto.getRandomValues(new Uint8Array(16));
    const candidateHash = await hashPassword(fields.password, salt);
    if (!account || !hashesMatch(account.passwordHash, candidateHash)) {
      throw new Error('Email or password is incorrect.');
    }
    loginForm.reset();
    enterMarketplace(account);
  } catch (error) {
    showAccountMessage(error instanceof Error ? error.message : 'Could not sign in. Please try again.', true);
  } finally {
    submit.disabled = false;
  }
});

signupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = signupForm.querySelector('[type="submit"]');
  submit.disabled = true;
  showAccountMessage('');
  try {
    const fields = Object.fromEntries(new FormData(signupForm));
    const email = fields.email.trim().toLowerCase();
    const phone = fields.phone.trim();
    if (fields.name.trim().length < 2) throw new Error('Enter your full name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    if (!/^(?:\+92|0)[ -]?3\d{2}[ -]?\d{7}$/.test(phone)) {
      throw new Error('Enter a valid Pakistani mobile number, such as +92 300 1234567.');
    }
    if (!/^\d{5}-\d{7}-\d$/.test(fields.cnic)) throw new Error('Enter your CNIC as 12345-1234567-1.');
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(fields.password)) {
      throw new Error('Password must have at least 8 characters, including an uppercase letter, a lowercase letter, and a number.');
    }
    if (fields.password !== fields.passwordConfirm) throw new Error('The passwords do not match.');

    const accounts = readAccounts();
    if (accounts.some((saved) => saved.email === email)) {
      throw new Error('An account with this email already exists. Log in instead.');
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const account = {
      email,
      name: fields.name.trim(),
      phone,
      salt: toHex(salt),
      passwordHash: await hashPassword(fields.password, salt)
    };
    saveAccounts([...accounts, account]);
    signupForm.reset();
    if (!enterMarketplace(account)) {
      showAccountForm(false);
      showAccountMessage('Your account was saved. Log in to continue.', true);
    }
  } catch (error) {
    showAccountMessage(error instanceof Error ? error.message : 'Could not create your account. Please try again.', true);
  } finally {
    submit.disabled = false;
  }
});

$('#logout-button').addEventListener('click', () => {
  try {
    sessionStorage.removeItem(sessionStorageKey);
  } catch {
    toast('Could not end the session. Enable browser session storage and try again.');
    return;
  }
  currentUser = null;
  showAccountForm(false);
  location.hash = '#account';
  updateView();
});

listingForm.addEventListener('input', () => setError('#listing-error'));
$('#listing-image').addEventListener('change', (event) => {
  setError('#listing-error');
  clearListingPhotoPreview();
  const [file] = event.currentTarget.files;
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    event.currentTarget.value = '';
    setError('#listing-error', 'Choose a JPG, PNG, or WebP photo.');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    event.currentTarget.value = '';
    setError('#listing-error', 'Choose a photo smaller than 10 MB.');
    return;
  }
  photoPreviewUrl = URL.createObjectURL(file);
  $('#listing-image-preview-img').src = photoPreviewUrl;
  $('#listing-image-preview').hidden = false;
});
listingForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = listingForm.querySelector('[type="submit"]');
  submit.disabled = true;
  setError('#listing-error');
  try {
    const fields = Object.fromEntries(new FormData(listingForm));
    const imageData = await prepareListingPhoto(listingForm.elements.image.files[0]);
    const listing = listingFromFields(fields, crypto.randomUUID());
    if (imageData) listing.imageData = imageData;
    const updated = [listing, ...readListings()];
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      throw new Error('This browser could not save the listing and photo. Check available browser storage and try again.');
    }
    ownerListings = updated;
    listingForm.reset();
    clearListingPhotoPreview();
    seedListingDates();
    renderOwner();
    renderInventory();
    toast(`${listing.name} added to the marketplace.`);
  } catch (error) {
    setError('#listing-error', error instanceof Error ? error.message : 'Could not save this listing.');
  } finally {
    submit.disabled = false;
  }
});
$('#owner-items').addEventListener('click', (event) => {
  const button = event.target.closest('[data-find]');
  if (!button) return;
  const listing = getListing(button.dataset.find);
  if (!listing) return;
  const [startDate, startTime] = localDateTime(listing.from).split('T');
  const fitsDay = listing.to - listing.from >= 24 * 3_600_000;
  setSearchValues({ need: listing.name, area: listing.area, startDate, startTime,
    amount: 1, unit: listing.unit === 'day' && fitsDay ? 'day' : 'hour', budget: '' });
  if (runSearch()) {
    showResultsOnNavigate = true;
    location.hash = '#browse';
  }
});

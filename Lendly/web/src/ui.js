// Small UI toolkit: escaped HTML templates, icons, dialog, toast, forms, photo compression.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value) => String(value).replace(/[&<>"']/g, (character) => escapes[character]);

class Raw {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}
export const raw = (value) => new Raw(String(value));
const renderValue = (value) => {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  return esc(value);
};
/** Tagged template: every interpolated value is escaped unless wrapped in raw() or produced by html``. */
export const html = (strings, ...values) =>
  raw(strings.reduce((out, string, index) => out + string + (index < values.length ? renderValue(values[index]) : ''), ''));

export function mount(element, view) {
  element.innerHTML = renderValue(view);
}

// ---------- icons ----------
const paths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v5m8-5v5M4 11h16"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm-8 4.5 8 4.5 8-4.5M12 12v9"/>',
  camera: '<path d="M5 6h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="12.5" r="3.5"/>',
  kitchen: '<path d="M5 3v8c0 2 4 2 4 0V3M7 3v18m11 0V3c-3 1-4 4-4 8v2h4"/>',
  tools: '<path d="M14 7a4 4 0 0 0-5-4l2 2-2 2-2-2a4 4 0 0 0 4 5l7 7a2 2 0 0 0 3-3l-7-7Zm-7 7-4 4a2 2 0 0 0 3 3l4-4"/>',
  print: '<path d="M7 8V3h10v5M7 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-3M7 13h10v8H7z"/>',
  drone: '<circle cx="5" cy="5" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="m7 7 3 3m7-3-3 3m-7 7 3-3m7 3-3-3"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>',
  light: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.7 1 2.5h6c0-.8.2-1.7 1-2.5A6 6 0 0 0 12 3Z"/>',
  speaker: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="14" r="3.5"/><circle cx="12" cy="7" r="1"/>',
  machine: '<path d="M3 17h11V9H8l-3 4H3v4Zm11-5h3l4 5h-7M6 20a2 2 0 1 0 0-.1M17 20a2 2 0 1 0 0-.1M14 9 18 3l3 2"/>',
  power: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
  clean: '<path d="M14 3h4v5l-2 2v11H8V10L6 8V3h4m0 0v4h4V3"/>',
  tent: '<path d="M12 3 2 20h20L12 3Zm0 0v17m-4 0 4-7 4 7"/>',
  shield: '<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2Zm4 4h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  message: '<path d="M4 5h16v11H9l-5 4V5Z"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  bank: '<path d="m3 9 9-5 9 5M5 9v9m4-9v9m6-9v9m4-9v9M3 20h18"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 20h16"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="M12 3 2 20h20L12 3Zm0 6v5m0 3v.1"/>',
  wallet: '<path d="M4 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3"/><path d="M16 13h2"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  compare: '<rect x="3" y="5" width="7" height="14" rx="1.4"/><rect x="14" y="5" width="7" height="14" rx="1.4"/>',
  truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.1M17 19a2 2 0 1 0 0-.1"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
  sparkles: '<path d="M9 3 7 8 2 10l5 2 2 5 2-5 5-2-5-2-2-5ZM17 13l1.3 3.7L22 18l-3.7 1.3L17 23l-1.3-3.7L12 18l3.7-1.3L17 13Z"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/>'
};
export const icon = (name, label = '') =>
  raw(`<span class="icon" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.box}</svg></span>`);

// ---------- toast ----------
let toastTimer;
export function toast(message, { error = false } = {}) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, error ? 7000 : 4500);
}

// ---------- modal ----------
export function openModal(title, body, { onMount, wide = false } = {}) {
  const dialog = $('#modal');
  $('#modal-title').textContent = title;
  mount($('#modal-body'), body);
  dialog.classList.toggle('wide', wide);
  if (!dialog.open) dialog.showModal();
  onMount?.($('#modal-body'));
  return dialog;
}
export const closeModal = () => $('#modal').open && $('#modal').close();

export function confirmModal(title, message, { confirmLabel = 'Confirm', danger = false, reasonLabel = null } = {}) {
  return new Promise((resolve) => {
    openModal(title, html`<form class="stack" id="confirm-form">
      <p>${message}</p>
      ${reasonLabel ? html`<label>${reasonLabel}<textarea name="reason" rows="3" maxlength="500" required></textarea></label>` : ''}
      <div class="row-actions">
        <button type="button" class="button button-quiet" data-cancel>Back</button>
        <button type="submit" class="button ${danger ? 'button-danger' : 'button-primary'}">${confirmLabel}</button>
      </div></form>`, {
      onMount(root) {
        let settled = false;
        const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
        $('#modal').addEventListener('close', () => finish(null), { once: true });
        $('[data-cancel]', root).addEventListener('click', () => closeModal());
        $('#confirm-form', root).addEventListener('submit', (event) => {
          event.preventDefault();
          finish(reasonLabel ? new FormData(event.currentTarget).get('reason') : true);
          closeModal();
        });
      }
    });
  });
}

// ---------- forms ----------
export const formValues = (form) => Object.fromEntries(new FormData(form));

/** Wire a form: disables the submit button while `handler` runs and shows its error inline. */
export function onSubmit(form, handler) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector('.form-error');
    if (error) error.hidden = true;
    if (submit) submit.disabled = true;
    try {
      await handler(formValues(form), form);
    } catch (problem) {
      if (error) {
        error.textContent = problem.message;
        error.hidden = false;
      } else toast(problem.message, { error: true });
    } finally {
      if (submit && submit.isConnected) submit.disabled = false;
    }
  });
}

export const errorBox = () => html`<p class="form-error" role="alert" hidden></p>`;

// ---------- photos ----------
function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not process this photo.'))), 'image/webp', quality));
}

/** Resize and compress a photo in the browser to WebP under `maxBytes`. */
export async function compressPhoto(file, { maxSide = 1600, maxBytes = 900 * 1024 } = {}) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose JPG, PNG, or WebP photos.');
  if (file.size > 15 * 1024 * 1024) throw new Error('Each photo must be smaller than 15 MB.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Could not open this photo. Try a different image.');
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    for (const side of [maxSide, 1200, 900]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.7, 0.58]) {
        const blob = await canvasBlob(canvas, quality);
        if (blob.size <= maxBytes) return blob;
      }
    }
    throw new Error('This photo is too large even after compression. Choose a smaller image.');
  } finally {
    bitmap.close();
  }
}

export const stars = (rating) => html`<span class="stars" role="img" aria-label="${rating} out of 5">${'★'.repeat(Math.round(rating))}${'☆'.repeat(5 - Math.round(rating))}</span>`;

export function statusPill(status, labels) {
  return html`<span class="pill pill-${status}">${labels[status] || status}</span>`;
}

export const loading = () => html`<div class="loading" role="status"><span class="spinner"></span> Loading…</div>`;

export function errorState(message, retryHash = '') {
  return html`<div class="empty-state">${icon('alert')}<h3>Something went wrong</h3><p>${message}</p>
    ${retryHash ? html`<a class="button button-quiet" href="${retryHash}">Try again</a>` : ''}</div>`;
}

// Pure logic shared by the browser (web/) and the API (server/). No DOM, no Node APIs.
// Money is always integer paisa (1 PKR = 100 paisa). Times are epoch milliseconds, shown in PKT (UTC+5).

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
const KARACHI_OFFSET = 5 * HOUR;

export const cities = {
  Karachi: ['Clifton', 'DHA', 'Gulshan-e-Iqbal', 'Gulistan-e-Johar', 'North Nazimabad', 'PECHS', 'Saddar', 'Korangi'],
  Lahore: ['Gulberg', 'DHA', 'Johar Town', 'Model Town', 'Bahria Town', 'Cantt', 'Iqbal Town', 'Wapda Town'],
  Islamabad: ['F-6', 'F-7', 'F-10', 'G-9', 'G-11', 'E-11', 'Blue Area', 'Bahria Enclave'],
  Rawalpindi: ['Bahria Town', 'Saddar', 'Satellite Town', 'Chaklala', 'Gulraiz', 'Askari'],
  Faisalabad: ['Madina Town', 'Peoples Colony', 'Gulberg', 'Jinnah Colony', 'Satiana Road', 'Canal Road'],
  Multan: ['Cantt', 'Gulgasht', 'Bosan Road', 'Shah Rukn-e-Alam', 'New Multan', 'DHA'],
  Peshawar: ['Hayatabad', 'University Town', 'Saddar', 'Gulbahar', 'Warsak Road', 'Cantt'],
  Hyderabad: ['Latifabad', 'Qasimabad', 'Saddar', 'Hirabad', 'Citizen Colony', 'Auto Bhan Road']
};
export const cityNames = Object.keys(cities);

export const categories = [
  { name: 'Cameras & photo', icon: 'camera' },
  { name: 'Drones', icon: 'drone' },
  { name: 'Lighting', icon: 'light' },
  { name: 'Events & audio', icon: 'speaker' },
  { name: 'Tools & workshop', icon: 'tools' },
  { name: 'Construction machinery', icon: 'machine' },
  { name: 'Power & generators', icon: 'power' },
  { name: 'Kitchen & catering', icon: 'kitchen' },
  { name: 'Printing', icon: 'print' },
  { name: 'Cleaning', icon: 'clean' },
  { name: 'Outdoor & camping', icon: 'tent' },
  { name: 'Other', icon: 'box' }
];
export const categoryNames = categories.map((category) => category.name);
export const categoryIcon = (name) => categories.find((category) => category.name === name)?.icon || 'box';

export const conditions = { new: 'New', like_new: 'Like new', good: 'Good', fair: 'Fair' };
export const units = { hour: { label: 'hour', hours: 1, max: 720 }, day: { label: 'day', hours: 24, max: 60 }, week: { label: 'week', hours: 168, max: 12 } };

export const cancellationPolicies = {
  flexible: { label: 'Flexible', fullRefundHours: 24, lateRefundBps: 5000,
    summary: 'Full refund up to 24 hours before pickup. After that, 50% of the rental is refunded.' },
  moderate: { label: 'Moderate', fullRefundHours: 120, lateRefundBps: 5000,
    summary: 'Full refund up to 5 days before pickup. After that, 50% of the rental is refunded.' },
  strict: { label: 'Strict', fullRefundHours: null, earlyRefundHours: 168, lateRefundBps: 5000,
    summary: '50% of the rental is refunded up to 7 days before pickup. No rental refund after that.' }
};

export const defaultSettings = {
  owner_commission_bps: 1000,
  renter_service_fee_bps: 500,
  tax_on_fees_bps: 0,
  protection_plans: {
    basic: { label: 'Basic', premium_bps: 500, coverage_bps: 5000, deductible_bps: 1500 },
    standard: { label: 'Standard', premium_bps: 800, coverage_bps: 8000, deductible_bps: 1000 },
    premium: { label: 'Premium', premium_bps: 1200, coverage_bps: 10000, deductible_bps: 500 }
  },
  bank_details: {
    account_title: 'Lendly Technologies (Pvt) Ltd — DEMO',
    bank_name: 'Demo Bank Limited',
    iban: 'PK00DEMO0000001234567890',
    raast_id: '0300-0000000 (demo)'
  }
};

export const bookingStatuses = {
  requested: 'Awaiting owner', accepted: 'Awaiting payment', payment_pending: 'Payment under review',
  confirmed: 'Confirmed', active: 'In use', returned: 'Returned', in_dispute: 'Under review',
  completed: 'Completed', declined: 'Declined', expired: 'Expired', cancelled: 'Cancelled'
};
export const holdingStatuses = ['requested', 'accepted', 'payment_pending', 'confirmed', 'active'];

// ---------- formatting ----------
const rupeeFormat = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
const dateTimeFormat = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
});
const dateFormat = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', month: 'short', day: 'numeric', year: 'numeric' });

export const money = (paisa) => `PKR ${rupeeFormat.format(Math.round(paisa / 100))}`;
export const toPaisa = (rupees) => Math.round(Number(rupees) * 100);
export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const displayDateTime = (ms) => `${dateTimeFormat.format(ms)}`;
export const displayDate = (ms) => dateFormat.format(ms);
export const percent = (bps) => `${bps / 100}%`;
export const localDateTime = (ms) => new Date(ms + KARACHI_OFFSET).toISOString().slice(0, 16);

export function dateNearToday(offset, now = Date.now()) {
  const today = Math.floor((now + KARACHI_OFFSET) / DAY);
  return new Date((today + offset) * DAY).toISOString().slice(0, 10);
}

export function parseKarachi(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(`${value}:00+05:00`);
  return Number.isFinite(timestamp) && localDateTime(timestamp) === value ? timestamp : NaN;
}

// ---------- validation ----------
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizePhone(value) {
  const digits = String(value || '').replace(/[\s-]/g, '');
  const match = digits.match(/^(?:\+92|0092|92|0)(3\d{9})$/);
  return match ? `+92${match[1]}` : null;
}
export const formatPhone = (e164) => e164 ? `+92 ${e164.slice(3, 6)} ${e164.slice(6)}` : '';
export const isCnic = (value) => /^\d{5}-\d{7}-\d$/.test(String(value || ''));
export const isIban = (value) => /^PK\d{2}[A-Z]{4}[0-9A-Z]{16}$/.test(String(value || '').replace(/\s/g, '').toUpperCase());

// Round half up on non-negative integers, using BigInt so large paisa amounts stay exact.
export function applyBps(amount, bps) {
  return Number((BigInt(Math.round(amount)) * BigInt(bps) + 5000n) / 10000n);
}

// ---------- pricing ----------
export function rateFor(listing, unit) {
  const rate = { hour: listing.hourlyRate, day: listing.dailyRate, week: listing.weeklyRate }[unit];
  return Number.isInteger(rate) && rate > 0 ? rate : null;
}

export function bookingWindow(fields) {
  const start = parseKarachi(`${fields.startDate}T${fields.startTime}`);
  const amount = Number(fields.amount);
  const unit = units[fields.unit] ? fields.unit : null;
  if (!Number.isFinite(start)) throw new Error('Enter a valid start date and time.');
  if (!unit) throw new Error('Choose hours, days, or weeks.');
  if (!Number.isInteger(amount) || amount < 1 || amount > units[unit].max) {
    throw new Error(`Enter a duration between 1 and ${units[unit].max} ${units[unit].label}s.`);
  }
  const hours = amount * units[unit].hours;
  return { start, end: start + hours * HOUR, amount, unit, hours };
}

/**
 * The single source of truth for what a booking costs. The server re-runs it for every booking;
 * the browser only displays it.
 */
export function quoteBooking(listing, window, settings, { delivery = false } = {}) {
  const rate = rateFor(listing, window.unit);
  if (!rate) throw new Error(`This listing is not offered by the ${units[window.unit].label}.`);
  if (window.hours < listing.minHours) throw new Error(`The minimum rental is ${plural(listing.minHours, 'hour')}.`);
  if (listing.maxHours && window.hours > listing.maxHours) throw new Error(`The maximum rental is ${plural(listing.maxHours, 'hour')}.`);
  if (delivery && !listing.deliveryAvailable) throw new Error('This owner does not deliver.');

  const subtotal = rate * window.amount;
  const deliveryFee = delivery ? listing.deliveryFee : 0;
  const serviceFee = applyBps(subtotal, settings.renter_service_fee_bps);
  const commission = applyBps(subtotal, settings.owner_commission_bps);
  const tax = applyBps(serviceFee + commission, settings.tax_on_fees_bps);
  const plan = listing.protection ? settings.protection_plans[listing.protection.plan] : null;
  const premium = plan ? applyBps(subtotal, plan.premium_bps) : 0;
  const premiumPayer = plan ? listing.protection.payer : null;
  const renterPremium = premiumPayer === 'renter' ? premium : 0;
  const ownerPremium = premiumPayer === 'owner' ? premium : 0;
  const deposit = listing.deposit;
  // Tax on fees is collected from the renter so the owner's payout stays predictable.
  const renterTotal = subtotal + deliveryFee + serviceFee + tax + renterPremium + deposit;
  const ownerPayout = subtotal + deliveryFee - commission - ownerPremium;
  return {
    unit: window.unit, amount: window.amount, hours: window.hours, start: window.start, end: window.end,
    rate, subtotal, deliveryFee, serviceFee, commission, tax, premium, premiumPayer, plan: listing.protection?.plan || null,
    deposit, renterTotal, ownerPayout, delivery: Boolean(delivery),
    rates: { serviceFeeBps: settings.renter_service_fee_bps, commissionBps: settings.owner_commission_bps,
      taxBps: settings.tax_on_fees_bps, premiumBps: plan?.premium_bps || 0 }
  };
}

/** What the renter gets back when a paid booking is cancelled. */
export function cancellationRefund(booking, cancelledBy, now = Date.now()) {
  const renterPremium = booking.premiumPayer === 'renter' ? booking.premium : 0;
  const always = booking.deposit + booking.deliveryFee + renterPremium;
  const full = { subtotal: booking.subtotal, serviceFee: booking.serviceFee, tax: booking.tax };
  let part;
  if (cancelledBy !== 'renter') {
    part = full;
  } else {
    const policy = cancellationPolicies[booking.cancellationPolicy] || cancellationPolicies.moderate;
    const hoursBefore = (booking.start - now) / HOUR;
    if (policy.fullRefundHours !== null && hoursBefore >= policy.fullRefundHours) part = full;
    else if (policy.fullRefundHours === null && hoursBefore >= policy.earlyRefundHours) {
      part = { subtotal: applyBps(booking.subtotal, policy.lateRefundBps), serviceFee: 0, tax: 0 };
    } else if (policy.fullRefundHours !== null) {
      part = { subtotal: applyBps(booking.subtotal, policy.lateRefundBps), serviceFee: 0, tax: 0 };
    } else part = { subtotal: 0, serviceFee: 0, tax: 0 };
  }
  return { ...part, deposit: booking.deposit, deliveryFee: booking.deliveryFee, premium: renterPremium,
    total: part.subtotal + part.serviceFee + part.tax + always };
}

/** Lendly Protect payout for an approved damage amount: capped by coverage, minus the deductible. */
export function protectionPayout(approvedAmount, plan, replacementValue) {
  const cap = applyBps(replacementValue, plan.coverage_bps);
  const covered = Math.min(approvedAmount, cap);
  return covered - applyBps(covered, plan.deductible_bps);
}

// ---------- messaging safety ----------
const phoneLike = /(?:\+?92|0)?[\s-]?3\d{2}[\s-]?\d{7}|\b\d{4}[\s-]?\d{7}\b/g;
export const maskContactDetails = (text) => text.replace(phoneLike, '[number hidden until booking is confirmed]');

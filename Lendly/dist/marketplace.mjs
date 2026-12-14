export const areas = ['Clifton', 'DHA', 'Gulshan-e-Iqbal', 'Gulistan-e-Johar', 'North Nazimabad', 'PECHS', 'Saddar', 'Korangi'];
export const categories = ['Kitchen & baking', 'Photo & video', 'Tools & workshop', 'Printing', 'Other'];
export const categoryIcons = {
  'Kitchen & baking': 'kitchen', 'Photo & video': 'camera', 'Tools & workshop': 'tools',
  'Printing': 'print', Other: 'box'
};

const HOUR = 3_600_000;
const KARACHI_OFFSET = 5 * HOUR;
const priceFormat = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit'
});

export const money = (value) => `PKR ${priceFormat.format(value)}`;
export const quantity = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`;
export const displayDate = (milliseconds) => dateFormat.format(milliseconds);
export const localDateTime = (milliseconds) => new Date(milliseconds + KARACHI_OFFSET).toISOString().slice(0, 16);

export function dateNearToday(offset, now = Date.now()) {
  const today = Math.floor((now + KARACHI_OFFSET) / (24 * HOUR));
  return new Date((today + offset) * 24 * HOUR).toISOString().slice(0, 10);
}

export function parseKarachi(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(`${value}+05:00`);
  return Number.isFinite(timestamp) && localDateTime(timestamp) === value ? timestamp : NaN;
}

export function buildRequest(fields) {
  const need = fields.need.trim();
  const start = parseKarachi(`${fields.startDate}T${fields.startTime}`);
  const amount = Number(fields.amount);
  const budget = fields.budget === '' ? null : Number(fields.budget);
  if (!need) throw new Error('Enter the equipment you’re looking for.');
  if (!Number.isFinite(start)) throw new Error('Enter a valid start date and time.');
  if (!Number.isInteger(amount) || amount < 1 || amount > (fields.unit === 'day' ? 30 : 720)) {
    throw new Error('Enter a rental duration of up to 30 days or 720 hours.');
  }
  if (budget !== null && (!Number.isInteger(budget) || budget < 1 || budget > 100_000_000)) {
    throw new Error('Enter a valid total budget in PKR.');
  }
  const hours = amount * (fields.unit === 'day' ? 24 : 1);
  return { need, area: fields.area, amount, unit: fields.unit, start, hours, end: start + hours * HOUR, budget };
}

export function listingFromFields(fields, id) {
  const name = fields.name.trim();
  const description = fields.description.trim();
  const from = parseKarachi(fields.from);
  const to = parseKarachi(fields.to);
  const rate = Number(fields.rate);
  if (!name) throw new Error('Enter an equipment name.');
  if (!categories.includes(fields.category) || !areas.includes(fields.area)) {
    throw new Error('Choose a category and a neighborhood.');
  }
  if (!['hour', 'day'].includes(fields.unit) || !Number.isInteger(rate) || rate < 1 || rate > 100_000_000) {
    throw new Error('Enter a valid hourly or daily rate in PKR.');
  }
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from < HOUR) {
    throw new Error('Set an availability window of at least one hour.');
  }
  return { id, name, description, category: fields.category, area: fields.area, rate, unit: fields.unit, from, to };
}

export function seedListings(now = Date.now()) {
  const windowStart = parseKarachi(`${dateNearToday(-1, now)}T08:00`);
  const windowEnd = parseKarachi(`${dateNearToday(30, now)}T20:00`);
  const nextWeek = parseKarachi(`${dateNearToday(7, now)}T09:00`);
  return [
    ['oven-compact', 'Commercial Convection Oven', categories[0], 0, 950, 'hour', 'oven',
      'A 4-tray stainless steel oven with even heat, ideal for cakes, cookies, and other batch baking.', 'oven baking bake convection bakery'],
    ['camera', 'Canon EOS 90D Camera Kit', categories[1], 1, 3400, 'day', 'camera',
      'DSLR body with an 18–135 mm lens, spare battery, and carry bag. Pick up in DHA.', 'dslr camera photography video'],
    ['drill', 'Cordless Drill & Bit Set', categories[2], 4, 550, 'hour', 'drill',
      'Heavy-duty cordless drill with bits for wood and metal, plus a spare charged battery.', 'drill power tools workshop'],
    ['mixer', '7 L Stand Mixer', categories[0], 5, 750, 'hour', 'mixer',
      'A countertop bakery mixer including a steel bowl, whisk, dough hook, and flat beater.', 'mixer baking bakery whisk'],
    ['press', 'Heat Press Machine', categories[3], 6, 2500, 'day', 'press',
      'A flat heat press for T-shirt transfers, tote bags, and small printing runs.', 'heat press printing tshirt'],
    ['light', 'LED Studio Light Kit', categories[1], 3, 800, 'hour', 'light',
      'Daylight-balanced LED panel with adjustable brightness, stand, and power adapter.', 'light lighting studio photography'],
    ['oven-batch', 'Bakery Deck Oven', categories[0], 2, 1150, 'hour', 'deck',
      'A spacious bakery oven for bread and larger batches. Four baking trays included.', 'oven baking bake bakery convection'],
    ['oven-neighborhood', 'Four-Tray Convection Oven', categories[0], 2, 850, 'hour', 'oven',
      'A compact oven for small-batch baking. Four trays included with equipment pickup.', 'oven baking bake bakery convection'],
    ['oven-daily', 'Commercial Oven with Trays', categories[0], 2, 4200, 'day', 'oven',
      'Full-day access to a commercial convection oven with a set of flat baking trays.', 'oven baking bake bakery convection'],
    ['oven-later', 'Countertop Bakery Oven', categories[0], 2, 700, 'hour', 'oven',
      'A countertop oven for pastries and small orders. Availability starts next week.', 'oven baking bake bakery']
  ].map(([id, name, category, areaIndex, rate, unit, image, description, tags]) => ({
    id, name, category, area: areas[areaIndex], rate, unit, image, description, tags,
    from: id === 'oven-later' ? nextWeek : windowStart, to: windowEnd
  }));
}

const stopWords = new Set([
  'a', 'an', 'and', 'at', 'can', 'commercial', 'do', 'equipment', 'find', 'for', 'gear',
  'have', 'i', 'in', 'me', 'my', 'need', 'of', 'on', 'or', 'please', 'rent', 'some',
  'that', 'the', 'to', 'use', 'want', 'we', 'with'
]);
const termsByType = {
  oven: ['oven', 'convection', 'tandoor'], camera: ['camera', 'dslr', 'camcorder', 'mirrorless'],
  mixer: ['mixer'], drill: ['drill'], press: ['press'], printer: ['printer'], screwdriver: ['screwdriver'],
  light: ['light', 'lighting', 'ringlight', 'softbox']
};
const typeByTerm = new Map(Object.entries(termsByType).flatMap(([type, terms]) => terms.map((term) => [term, type])));

function tokenize(value) {
  const words = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(words.map((word) => word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)
    .filter((word) => word.length > 1 && !stopWords.has(word)))];
}

function relevance(listing, queryTokens, queryTypes) {
  const title = tokenize(listing.name);
  const tags = tokenize(listing.tags || '');
  const category = tokenize(listing.category);
  const description = tokenize(listing.description);
  const listingTypes = [...title, ...tags].map((term) => typeByTerm.get(term)).filter(Boolean);
  const typedMatches = queryTypes.filter((type) => listingTypes.includes(type)).length;
  if (queryTypes.length && !typedMatches) return 0;
  return queryTokens.reduce((score, word) => {
    if (typeByTerm.has(word)) return score;
    if (title.includes(word)) return score + 3;
    if (queryTypes.length) return score;
    if (tags.includes(word)) return score + 3;
    if (category.includes(word)) return score + 2;
    return score + (description.includes(word) ? 1 : 0);
  }, typedMatches * 5);
}

export function quote(listing, request) {
  const chargedUnits = listing.unit === 'day' ? Math.ceil(request.hours / 24) : request.hours;
  return {
    total: listing.rate * chargedUnits,
    chargedUnits,
    available: listing.from <= request.start && listing.to >= request.end
  };
}

export function findMatches(listings, request) {
  const terms = tokenize(request.need);
  const types = [...new Set(terms.map((term) => typeByTerm.get(term)).filter(Boolean))];
  const researched = listings
    .map((listing) => ({ listing, score: relevance(listing, terms, types), ...quote(listing, request) }))
    .filter(({ listing, score }) => score > 0 && (!request.area || request.area === listing.area));
  const available = researched.filter((result) => result.available);
  const matches = available.filter(({ total }) => request.budget === null || total <= request.budget)
    .sort((a, b) => b.score - a.score || a.total - b.total || a.listing.name.localeCompare(b.listing.name));
  return { matches, matchingEquipment: researched.length, availableEquipment: available.length };
}

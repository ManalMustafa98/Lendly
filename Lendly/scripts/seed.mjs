// Seeds demo data on a development branch: 8 users, 20 listings, and bookings at every stage.
// Bookings are created through the real API (in-process), so prices, the ledger and the state
// machine are exactly what the app produces; past bookings are then moved back in time.
//
//   npm run seed            seed once (skips if demo listings already exist)
//   npm run seed -- --reset wipe all marketplace data on this branch first
//
// Refuses to run on the production branch.
import { readFile } from 'node:fs/promises';
import { env, warmDns } from '../server/env.mjs';
import { dateNearToday } from '../shared/core.mjs';
import { apiClient, formWith, signInOrUp } from './lib/lendly.mjs';

const branch = process.env.NEON_BRANCH || '';
if (!branch || branch === 'production' || branch === 'main') {
  console.error(`Refusing to seed branch "${branch || 'unknown'}". Seed only a development branch (neon checkout dev).`);
  process.exit(1);
}
await warmDns();
const { app } = await import('../server/app.mjs');
const { pool, query } = await import('../server/db.mjs');
const { sweep } = await import('../server/bookings.mjs');

const api = apiClient('http://seed.local/api', (request) => app.fetch(request));
const PASSWORD = 'LendlyDemo!2026';
const PKR = (rupees) => Math.round(rupees * 100);
const image = async (name) => ({ bytes: await readFile(new URL(`../seed/images/${name}.webp`, import.meta.url)), type: 'image/webp', name: `${name}.webp` });

// ---------- people ----------
function iban(bank, account) { // valid-format demo IBAN with correct check digits
  const bban = `${bank}${account}`;
  const numeric = `${bban}PK00`.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  const check = 98 - Number(BigInt(numeric) % 97n);
  return `PK${String(check).padStart(2, '0')}${bban}`;
}

const people = {
  ayesha: { email: 'ayesha.siddiqui@example.com', name: 'Ayesha Siddiqui', phone: '03001110001', city: 'Karachi', cnic: '4211',
    bio: 'Wedding and product photographer in Karachi. I rent out my studio gear when it is not on a shoot.',
    payout: { method: 'bank', accountTitle: 'Ayesha Siddiqui', bankName: 'Meezan Bank', account: iban('MEZN', '0001010100223344') } },
  bilal: { email: 'bilal.ahmed@example.com', name: 'Bilal Ahmed', phone: '03211110002', city: 'Lahore', cnic: '3520',
    bio: 'Videographer and event sound engineer, Gulberg. Gear is serviced after every rental.',
    payout: { method: 'jazzcash', accountTitle: 'Bilal Ahmed', account: '03211110002' } },
  hamza: { email: 'hamza.qureshi@example.com', name: 'Hamza Qureshi', phone: '03331110003', city: 'Islamabad', cnic: '6110',
    bio: 'Drone pilot and AV contractor in Islamabad and Rawalpindi.',
    payout: { method: 'bank', accountTitle: 'Hamza Qureshi', bankName: 'HBL', account: iban('HABB', '0012345678901234') } },
  tariq: { email: 'tariq.mehmood@example.com', name: 'Tariq Mehmood', phone: '03451110004', city: 'Faisalabad', cnic: '3310',
    bio: 'Small construction equipment fleet serving Faisalabad and Multan. Operators available.',
    payout: { method: 'bank', accountTitle: 'Tariq Mehmood', bankName: 'Allied Bank', account: iban('ABPA', '0010098765432101') } },
  gul: { email: 'gul.afridi@example.com', name: 'Gul Afridi', phone: '03151110005', city: 'Peshawar', cnic: '1730',
    bio: 'Outdoor guide in Peshawar. Camping kits for Swat, Kalam and Naran trips.',
    payout: { method: 'easypaisa', accountTitle: 'Gul Afridi', account: '03151110005' } },
  zara: { email: 'zara.hussain@example.com', name: 'Zara Hussain', phone: '03041110006', city: 'Lahore',
    bio: 'Short-film maker and event organiser.' },
  usman: { email: 'usman.raza@example.com', name: 'Usman Raza', phone: '03121110007', city: 'Karachi',
    bio: 'Contractor and weekend photographer.' },
  admin: { email: 'admin@example.com', name: 'Lendly Admin', phone: '03001110000', city: 'Karachi', bio: '' }
};
const owners = ['ayesha', 'bilal', 'hamza', 'tariq', 'gul'];

// ---------- listings ----------
const base = { condition: 'good', pickupAvailable: true, deliveryAvailable: false, deliveryFee: 0, instantBook: false, cancellationPolicy: 'moderate', minHours: 24 };
const L = (owner, data) => ({ owner, ...base, ...data });
const listingSeeds = [
  L('ayesha', { key: 1, title: 'Canon EOS R6 Mark II + 24-105mm', category: 'Cameras & photo', city: 'Karachi', area: 'DHA', brandModel: 'Canon EOS R6 Mark II',
    daily: 9000, weekly: 54000, deposit: 60000, value: 750000, plan: 'standard', payer: 'renter', condition: 'like_new', photos: ['camera'],
    included: ['RF 24-105mm f/4L lens', '2 batteries + charger', '128GB SD card', 'Camera bag'], tags: 'dslr mirrorless full frame wedding video 4k',
    description: 'Full-frame mirrorless body with the RF 24-105mm f/4L. Shoots 4K 60p and has excellent eye autofocus, ideal for weddings, events and YouTube. Sensor cleaned after every rental.',
    rules: 'No use in rain or at the beach without a rain cover. Return with batteries charged.' }),
  L('bilal', { key: 2, title: 'Sony FX3 Cinema Camera Kit', category: 'Cameras & photo', city: 'Lahore', area: 'Gulberg', brandModel: 'Sony FX3',
    daily: 14000, weekly: 84000, deposit: 100000, value: 1300000, plan: 'premium', payer: 'renter', condition: 'like_new', cancellationPolicy: 'strict',
    included: ['Sony FX3 body', 'XLR handle', '3 batteries', 'V-mount plate', '2 x 160GB CFexpress A'], tags: 'cinema camera sony fx3 film music video',
    description: 'Compact full-frame cinema camera used on music videos and commercials. Comes rigged with the XLR handle, cage and media. S-Log3 LUTs on request.',
    rules: 'Professional use only. Rental agreement and CNIC copy at pickup.' }),
  L('hamza', { key: 3, title: 'DJI Mavic 3 Pro Drone', category: 'Drones', city: 'Islamabad', area: 'F-7', brandModel: 'DJI Mavic 3 Pro',
    daily: 8500, weekly: 51000, deposit: 70000, value: 650000, plan: 'premium', payer: 'owner',
    included: ['3 batteries', 'Charging hub', 'ND filter set', 'RC Pro controller'], tags: 'drone aerial video photography dji mavic',
    description: 'Triple-camera drone with Hasselblad main camera and 43-minute flight time. Great for real estate, weddings and travel films.',
    rules: 'You are responsible for following local flying rules and permissions. No flying near airports or sensitive areas.' }),
  L('ayesha', { key: 4, title: 'Godox 3-Light Studio Kit', category: 'Lighting', city: 'Karachi', area: 'Clifton', brandModel: 'Godox SL60W x3',
    daily: 3500, weekly: 21000, deposit: 15000, value: 120000, plan: 'basic', payer: 'owner', instantBook: true, cancellationPolicy: 'flexible', photos: ['light'],
    included: ['3 x SL60W LED lights', '3 light stands', 'Softbox + umbrella', 'Carry bag'], tags: 'studio lights led softbox photography video',
    description: 'Three continuous LED lights with stands and modifiers. Enough for a product shoot, interview set-up or small studio portrait session.' }),
  L('bilal', { key: 5, title: 'DJI RS 3 Pro Gimbal', category: 'Cameras & photo', city: 'Lahore', area: 'DHA', brandModel: 'DJI RS 3 Pro',
    daily: 3000, weekly: 18000, deposit: 20000, value: 180000, plan: 'basic', payer: 'renter',
    included: ['Gimbal', 'Briefcase handle', 'Quick-release plates', 'Charger'], tags: 'gimbal stabilizer dji ronin',
    description: 'Three-axis stabiliser for cameras up to 4.5 kg. Balanced for Sony and Canon mirrorless bodies; carbon-fibre arms.' }),
  L('hamza', { key: 6, title: 'Sigma 150-600mm Telephoto Lens', category: 'Cameras & photo', city: 'Rawalpindi', area: 'Bahria Town', brandModel: 'Sigma 150-600mm C (Canon EF)',
    daily: 4000, weekly: 24000, deposit: 30000, value: 330000, plan: 'standard', payer: 'owner', cancellationPolicy: 'flexible',
    included: ['Lens hood', 'Front and rear caps', 'Padded case'], tags: 'telephoto lens wildlife birding sports',
    description: 'Super-telephoto zoom for wildlife, birding and sports. Canon EF mount; an RF adapter is available on request.' }),
  L('ayesha', { key: 7, title: 'Honda 5.5 kVA Petrol Generator', category: 'Power & generators', city: 'Karachi', area: 'Gulshan-e-Iqbal', brandModel: 'Honda EG6500',
    daily: 4500, weekly: 27000, deposit: 25000, value: 280000, plan: 'standard', payer: 'owner', deliveryAvailable: true, deliveryFee: 1500,
    deliveryNote: 'Delivered within Karachi by pickup truck.', included: ['Generator', 'Extension board', 'Full tank on handover'], tags: 'generator petrol load shedding event backup power',
    description: 'Reliable petrol generator for events, shoots and load-shedding. Runs ACs, lights and sound for 8+ hours on a full tank.',
    rules: 'Return with a full tank or pay for fuel at pump price.' }),
  L('bilal', { key: 8, title: 'Bosch Rotary Hammer Drill GBH 2-26', category: 'Tools & workshop', city: 'Lahore', area: 'Johar Town', brandModel: 'Bosch GBH 2-26 DRE',
    hourly: 600, daily: 2500, deposit: 8000, value: 55000, minHours: 3, photos: ['drill'],
    included: ['SDS-plus drill', '5 masonry bits', 'Chisel bit', 'Carry case'], tags: 'drill hammer drill concrete masonry bosch',
    description: 'Heavy-duty SDS-plus hammer drill for concrete and brick. Drill, hammer-drill and chisel modes.' }),
  L('ayesha', { key: 9, title: 'Makita Cordless Combo Kit (6 tools)', category: 'Tools & workshop', city: 'Karachi', area: 'North Nazimabad', brandModel: 'Makita 18V LXT',
    daily: 3000, weekly: 18000, deposit: 15000, value: 140000, plan: 'basic', payer: 'renter', photos: ['drill'],
    included: ['Drill driver', 'Impact driver', 'Circular saw', 'Reciprocating saw', 'Angle grinder', 'Work light', '2 batteries + charger'], tags: 'makita cordless tools combo saw grinder',
    description: 'Six 18V cordless tools in one kit: enough for most home renovation and carpentry jobs.' }),
  L('tariq', { key: 10, title: 'Mini Excavator 1.8 ton (with operator)', category: 'Construction machinery', city: 'Faisalabad', area: 'Madina Town', brandModel: 'Kubota U17-3',
    daily: 25000, weekly: 150000, deposit: 150000, value: 6500000, plan: 'premium', payer: 'renter', minHours: 8, pickupAvailable: false,
    deliveryAvailable: true, deliveryFee: 8000, deliveryNote: 'Delivered on a low-loader within 30 km of Faisalabad.', cancellationPolicy: 'strict',
    included: ['Trained operator (8 hrs/day)', 'Bucket 300mm + 600mm'], tags: 'excavator digger construction kubota',
    description: 'Compact excavator for foundations, trenching and site clearing. Price includes a trained operator for 8 hours a day; diesel is charged separately.',
    rules: 'Site must be accessible for a low-loader. Diesel is paid by the renter.' }),
  L('tariq', { key: 11, title: 'Concrete Mixer 1-bag Diesel', category: 'Construction machinery', city: 'Multan', area: 'Cantt', brandModel: '1-bag (10/7) diesel mixer',
    daily: 5000, weekly: 30000, deposit: 30000, value: 450000, plan: 'standard', payer: 'owner', deliveryAvailable: true, deliveryFee: 3000,
    included: ['Mixer', 'Tow hitch'], tags: 'concrete mixer construction diesel',
    description: 'One-bag diesel concrete mixer on wheels. Tow it behind a pickup or we deliver it to site.' }),
  L('hamza', { key: 12, title: 'Aluminium Scaffolding Tower 6m', category: 'Construction machinery', city: 'Islamabad', area: 'G-11', brandModel: '6m mobile tower',
    daily: 2500, weekly: 15000, deposit: 15000, value: 220000, deliveryAvailable: true, deliveryFee: 2000,
    included: ['Frames for 6m working height', 'Platform', 'Guardrails', 'Lockable castors'], tags: 'scaffolding tower ladder painting',
    description: 'Mobile aluminium tower for painting, ceilings, signage and façade work. Assembles in 30 minutes without tools.' }),
  L('ayesha', { key: 13, title: 'Karcher Pressure Washer K5', category: 'Cleaning', city: 'Karachi', area: 'PECHS', brandModel: 'Karcher K5 Power Control',
    daily: 1800, deposit: 8000, value: 85000, instantBook: true, cancellationPolicy: 'flexible',
    included: ['Pressure washer', 'Vario and dirt-blaster lances', '8m hose'], tags: 'pressure washer cleaning car driveway karcher',
    description: 'Cleans cars, driveways, water tanks and solar panels. 145 bar with adjustable pressure.' }),
  L('ayesha', { key: 14, title: 'Commercial Convection Oven (4-tray)', category: 'Kitchen & catering', city: 'Karachi', area: 'Gulshan-e-Iqbal', brandModel: 'Unox 4-tray',
    hourly: 950, deposit: 20000, value: 260000, plan: 'basic', payer: 'owner', minHours: 4, photos: ['oven', 'deck'],
    included: ['4 baking trays', 'Oven gloves'], tags: 'oven convection baking catering bakery',
    description: 'Four-tray convection oven for home bakers scaling up for Eid orders, events or a pop-up. Even bake on all trays.',
    rules: 'Use at our kitchen in Gulshan-e-Iqbal by the hour. Clean trays before you leave.' }),
  L('bilal', { key: 15, title: 'Industrial Stand Mixer 20L', category: 'Kitchen & catering', city: 'Lahore', area: 'Model Town', brandModel: '20L planetary mixer',
    daily: 3500, deposit: 20000, value: 210000, plan: 'basic', payer: 'renter', photos: ['mixer'],
    included: ['20L bowl', 'Hook, beater and whisk'], tags: 'stand mixer dough bakery catering',
    description: 'Planetary mixer for dough, batters and creams. Handles a 20-litre bowl comfortably.' }),
  L('ayesha', { key: 16, title: 'Heat Press Machine 38×38 cm', category: 'Printing', city: 'Karachi', area: 'Saddar', brandModel: 'Swing-away 38x38',
    daily: 2500, weekly: 15000, deposit: 10000, value: 95000, instantBook: true, photos: ['press'],
    included: ['Heat press', 'Teflon sheet'], tags: 'heat press t-shirt printing sublimation',
    description: 'Swing-away heat press for T-shirts, tote bags and sublimation. Digital time and temperature control.' }),
  L('bilal', { key: 17, title: 'JBL PA Sound System 2×1000W', category: 'Events & audio', city: 'Lahore', area: 'Gulberg', brandModel: 'JBL EON',
    daily: 6000, deposit: 30000, value: 420000, plan: 'standard', payer: 'renter', deliveryAvailable: true, deliveryFee: 2000,
    included: ['2 powered speakers', 'Stands', '8-channel mixer', '2 wireless mics', 'Cables'], tags: 'sound system pa speakers mehndi dj event',
    description: 'Complete PA for mehndis, corporate events and small concerts up to 300 guests. Set-up help available.' }),
  L('hamza', { key: 18, title: 'Projector Epson 4K + 120" Screen', category: 'Events & audio', city: 'Islamabad', area: 'Blue Area', brandModel: 'Epson EH-TW7100',
    daily: 4000, deposit: 25000, value: 300000, plan: 'standard', payer: 'owner', deliveryAvailable: true, deliveryFee: 1500,
    included: ['Projector', '120" tripod screen', 'HDMI 15m cable'], tags: 'projector screen movie night presentation cricket',
    description: '4K projector with a 120-inch screen for movie nights, cricket screenings and presentations.' }),
  L('gul', { key: 19, title: 'Camping Kit for 4 (tent, stove, chairs)', category: 'Outdoor & camping', city: 'Peshawar', area: 'Hayatabad', brandModel: '4-person kit',
    daily: 3000, weekly: 15000, deposit: 10000, value: 90000, cancellationPolicy: 'flexible',
    included: ['4-person tent', 'Gas stove + cookware', '4 folding chairs', '4 sleeping mats', 'Lantern'], tags: 'camping tent trip swat naran kalam',
    description: 'Everything four people need for a weekend in Swat, Kalam or Naran. Cleaned and checked after every trip.' }),
  L('ayesha', { key: 20, title: 'Inverter AC 1.5 Ton Portable', category: 'Power & generators', city: 'Hyderabad', area: 'Latifabad', brandModel: '1.5 ton portable inverter AC',
    daily: 3500, weekly: 21000, deposit: 20000, value: 230000, plan: 'basic', payer: 'owner', deliveryAvailable: true, deliveryFee: 1500,
    included: ['Portable AC unit', 'Window exhaust kit'], tags: 'ac air conditioner cooling event summer',
    description: 'Portable inverter AC for events, marquees, server rooms or a heatwave. No installation: vent through a window.' })
];

// ---------- run ----------
const args = new Set(process.argv.slice(2));
const marketplaceTables = ['audit_log', 'notifications', 'messages', 'reviews', 'claim_evidence', 'claims', 'refunds', 'payouts', 'ledger_entries',
  'payments', 'booking_photos', 'booking_checklists', 'booking_events', 'bookings', 'listing_blocks', 'listing_photos', 'reports', 'listings',
  'kyc_submissions', 'platform_settings', 'profiles'];
if (args.has('--reset')) {
  await query(`TRUNCATE ${marketplaceTables.join(', ')} CASCADE`);
  console.log(`Reset: emptied marketplace tables on branch ${branch}.`);
}

console.log(`Seeding branch ${branch}…`);
const users = {};
for (const [key, person] of Object.entries(people)) {
  users[key] = await signInOrUp(env.auth.baseUrl, { email: person.email, password: PASSWORD, name: person.name });
  await api('/me', { method: 'PUT', token: users[key].token, body: { name: person.name, phone: person.phone, city: person.city, bio: person.bio } });
  if (person.payout) await api('/me/payout', { method: 'PUT', token: users[key].token, body: person.payout });
}
for (const key of owners) {
  await query(`UPDATE profiles SET verification_status = 'verified', cnic_last4 = $2 WHERE user_id = $1`, [users[key].id, people[key].cnic]);
}
await query('UPDATE profiles SET is_admin = true WHERE user_id = $1', [users.admin.id]);
console.log(`Users ready: ${Object.keys(users).length}.`);

const { rows: [{ count: existing }] } = await query('SELECT count(*)::int AS count FROM listings WHERE owner_id = ANY($1)', [owners.map((key) => users[key].id)]);
if (existing) {
  console.log(`Demo listings already exist (${existing}). Nothing else to do. Use "npm run seed -- --reset" to start over.`);
  await pool.end();
  process.exit(0);
}

const listings = {};
for (const seed of listingSeeds) {
  const token = users[seed.owner].token;
  const { id } = await api('/listings', { token, body: {
    title: seed.title, category: seed.category, description: seed.description, brandModel: seed.brandModel, condition: seed.condition,
    included: seed.included, tags: seed.tags, city: seed.city, area: seed.area, pickupAddress: `${seed.area}, ${seed.city} (exact address shared after booking)`,
    hourlyRate: seed.hourly ? PKR(seed.hourly) : null, dailyRate: seed.daily ? PKR(seed.daily) : null, weeklyRate: seed.weekly ? PKR(seed.weekly) : null,
    minHours: seed.minHours, deposit: PKR(seed.deposit), replacementValue: PKR(seed.value), pickupAvailable: seed.pickupAvailable,
    deliveryAvailable: seed.deliveryAvailable, deliveryFee: PKR(seed.deliveryFee), deliveryNote: seed.deliveryNote || '', instantBook: seed.instantBook,
    cancellationPolicy: seed.cancellationPolicy, rules: seed.rules || '', protectionPlan: seed.plan || null, protectionPayer: seed.payer || null
  } });
  if (seed.photos) {
    await api(`/listings/${id}/photos`, { token, form: formWith({}, { photos: await Promise.all(seed.photos.map(image)) }) });
    await api(`/listings/${id}/status`, { token, body: { status: 'active' } });
  } else {
    // No suitable photo yet: publish directly; the app shows the category icon instead.
    await query(`UPDATE listings SET status = 'active' WHERE id = $1`, [id]);
  }
  listings[seed.key] = { id, owner: seed.owner, title: seed.title };
}
console.log(`Listings ready: ${Object.keys(listings).length}.`);

// ---------- bookings ----------
const handover = ['Item matches the listing photos', 'All listed accessories are included', 'Item powers on / works', 'Renter shown how to use it safely'];
const giveBack = ['Item returned in the same condition', 'All accessories returned', 'Item cleaned', 'No new damage'];
const allTrue = (labels) => Object.fromEntries(labels.map((label) => [label, true]));
const shiftedTables = [['booking_events', ['created_at']], ['booking_checklists', ['created_at']], ['booking_photos', ['created_at']],
  ['payments', ['created_at', 'updated_at']], ['ledger_entries', ['created_at']], ['messages', ['created_at']], ['payouts', ['created_at']]];

/** Books at 10:00 PKT, `daysAhead` days from today. */
async function book(renter, key, { daysAhead = 1, amount = 2, unit = 'day', note = '' } = {}) {
  const booking = await api('/bookings', { token: users[renter].token,
    body: { listingId: listings[key].id, startDate: dateNearToday(daysAhead), startTime: '10:00', amount, unit, note } });
  return { id: booking.id, renter, owner: listings[key].owner };
}
const as = (who, path, body) => api(path, { token: users[who].token, body });
async function accept(b) {
  const { booking } = await api(`/bookings/${b.id}`, { token: users[b.owner].token });
  if (booking.status === 'requested') await as(b.owner, `/bookings/${b.id}/accept`, {});
}
async function payByCard(b) {
  const { payment } = await as(b.renter, `/bookings/${b.id}/pay`, { method: 'card' });
  const result = await as(b.renter, `/mock-gateway/${payment.id}/charge`, { holder: people[b.renter].name, cardNumber: '4242424242424242', expiry: '12/30', cvc: '123' });
  if (result.status !== 'succeeded') throw new Error(`Card payment failed for ${b.id}`);
}
async function checklist(b, stage) {
  for (const who of [b.owner, b.renter]) {
    await api(`/bookings/${b.id}/checklist/${stage}`, { token: users[who].token,
      form: formWith({ items: allTrue(stage === 'handover' ? handover : giveBack), notes: stage === 'handover' ? 'All good at pickup.' : 'Returned on time.' }) });
  }
}
/** Moves a booking and everything recorded about it `hours` into the past. */
async function backdate(b, hours, { alignHandover = false } = {}) {
  const shift = `${hours} hours`;
  await query(`UPDATE bookings SET starts_at = starts_at - $2::interval, ends_at = ends_at - $2::interval, created_at = created_at - $2::interval,
    accepted_at = accepted_at - $2::interval, paid_at = paid_at - $2::interval, picked_up_at = picked_up_at - $2::interval,
    returned_at = returned_at - $2::interval, updated_at = updated_at - $2::interval WHERE id = $1`, [b.id, shift]);
  for (const [table, columns] of shiftedTables) {
    await query(`UPDATE ${table} SET ${columns.map((column) => `${column} = ${column} - $2::interval`).join(', ')} WHERE booking_id = $1`, [b.id, shift]);
  }
  if (!alignHandover) return;
  // Pickup happens at the start; a finished rental comes back at the end.
  await query(`UPDATE bookings SET picked_up_at = starts_at, returned_at = CASE WHEN returned_at IS NULL THEN NULL ELSE ends_at END WHERE id = $1`, [b.id]);
  await query(`UPDATE booking_checklists c SET created_at = CASE c.stage WHEN 'handover' THEN b.starts_at ELSE b.ends_at END
    FROM bookings b WHERE b.id = c.booking_id AND b.id = $1`, [b.id]);
  await query(`UPDATE booking_events e SET created_at = CASE e.to_status WHEN 'active' THEN b.starts_at ELSE b.ends_at END
    FROM bookings b WHERE b.id = e.booking_id AND b.id = $1 AND e.to_status IN ('active', 'returned')`, [b.id]);
}
/** Dates what happened after the return (completion, payout, refunds, reviews) two days after it. */
async function settle(b) {
  await query(`UPDATE bookings SET completed_at = returned_at + interval '2 days', updated_at = returned_at + interval '2 days' WHERE id = $1`, [b.id]);
  const when = `(SELECT completed_at FROM bookings WHERE id = $1)`;
  for (const table of ['booking_events', 'ledger_entries', 'payouts', 'refunds']) {
    await query(`UPDATE ${table} SET created_at = ${when} WHERE booking_id = $1 AND created_at > now() - interval '1 hour'`, [b.id]);
  }
  await query(`UPDATE reviews SET created_at = ${when} + interval '1 day' WHERE booking_id = $1`, [b.id]);
  await query(`UPDATE payouts SET paid_at = ${when} + interval '1 day' WHERE booking_id = $1 AND paid_at IS NOT NULL`, [b.id]);
}
const message = (b, who, body) => as(who, `/bookings/${b.id}/messages`, { body });
const review = (b, who, rating, body) => as(who, `/bookings/${b.id}/reviews`, { rating, body });

async function finishedRental(renter, key, daysAgo, reviews) {
  const b = await book(renter, key, { amount: 2 });
  await accept(b);
  await payByCard(b);
  await message(b, renter, 'Assalam o Alaikum! I will pick up at 10 am, is that fine?');
  await message(b, b.owner, 'Walaikum Assalam, yes 10 am works. See you then.');
  await checklist(b, 'handover');
  await checklist(b, 'return');
  await backdate(b, (daysAgo + 1) * 24, { alignHandover: true }); // starts `daysAgo` days ago
  b.reviews = reviews;
  return b;
}

const completed = [
  await finishedRental('usman', 1, 21, [[5, 'Camera was spotless and Ayesha explained all the settings. Will rent again.'], [5, 'Usman returned everything on time and in perfect condition.']]),
  await finishedRental('zara', 2, 15, [[5, 'Bilal had the FX3 fully rigged and ready. Great for our music video.'], [4, 'Careful renter, returned a few hours late but communicated well.']]),
  await finishedRental('usman', 7, 10, [[4, 'Generator ran our whole event without a problem. Delivery was on time.'], [5, 'Smooth rental, tank returned full.']]),
  await finishedRental('zara', 17, 7, [[5, 'Sound was excellent for our mehndi. Bilal helped with set-up.'], [5, 'Lovely client, everything returned safely.']])
];
await sweep({ force: true }); // completes the rentals returned more than 48 hours ago
for (const b of completed) {
  await review(b, b.renter, ...b.reviews[0]);
  await review(b, b.owner, ...b.reviews[1]);
}
// Lendly has already paid out the two oldest rentals.
for (const [index, b] of completed.slice(0, 2).entries()) {
  const { items } = await as('admin', '/admin/payouts');
  const payout = items.find((item) => item.bookingId === b.id);
  await as('admin', `/admin/payouts/${payout.id}/paid`, { reference: `IBFT-DEMO-${1001 + index}` });
}
for (const b of completed) await settle(b);

// Picked up 2 days ago, returned yesterday: still inside the 48-hour damage window.
const returned = await book('zara', 5, { amount: 1 });
await accept(returned); await payByCard(returned); await checklist(returned, 'handover'); await checklist(returned, 'return');
await backdate(returned, 72, { alignHandover: true });

// Returned with damage: the owner filed a claim, waiting for an admin decision.
const disputed = await book('usman', 9, { amount: 1 });
await accept(disputed); await payByCard(disputed); await checklist(disputed, 'handover'); await checklist(disputed, 'return');
await backdate(disputed, 72, { alignHandover: true });
await api(`/bookings/${disputed.id}/claims`, { token: users.ayesha.token, form: formWith(
  { description: 'The circular saw blade guard is cracked and the impact driver chuck wobbles. Repair quote attached as photo.', amount: String(PKR(12000)) },
  { evidence: [await image('drill')] }) });

// Picked up yesterday, in use now.
const active = await book('zara', 15, { amount: 3 });
await accept(active); await payByCard(active); await checklist(active, 'handover');
await backdate(active, 48, { alignHandover: true });

// Paid and confirmed, pickup in 3 days.
const confirmed = await book('usman', 3, { daysAhead: 3, amount: 2 });
await accept(confirmed); await payByCard(confirmed);
await message(confirmed, 'usman', 'Can you also bring the spare propellers?');
await message(confirmed, 'hamza', 'Yes, spare propellers are in the case.');

// Paid by bank transfer, receipt uploaded, waiting for Lendly to verify.
const transfer = await book('zara', 18, { daysAhead: 4, amount: 1 });
await accept(transfer);
const { payment } = await as('zara', `/bookings/${transfer.id}/pay`, { method: 'bank_transfer' });
const receiptPdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 60>>stream\nBT /F1 12 Tf 20 60 Td (DEMO transfer receipt - not real) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
await api(`/payments/${payment.id}/receipt`, { token: users.zara.token, form: formWith(
  { senderName: 'Zara Hussain', transferTxnId: 'RAAST-DEMO-58213' }, { receipt: [{ bytes: receiptPdf, type: 'application/pdf', name: 'receipt.pdf' }] }) });

// Accepted (instant book), waiting for the renter to pay.
await book('usman', 13, { daysAhead: 2, amount: 1 });
// Requested, waiting for the owner.
await book('zara', 10, { daysAhead: 5, amount: 2, note: 'Need it for a boundary wall foundation in Jhang Road area.' });
// Declined by the owner, and cancelled by the renter.
const declined = await book('usman', 11, { daysAhead: 1, amount: 1 });
await as('tariq', `/bookings/${declined.id}/decline`, { reason: 'The mixer is booked on another site that week, sorry.' });
const cancelled = await book('zara', 6, { daysAhead: 2, amount: 1 });
await as('zara', `/bookings/${cancelled.id}/cancel`, { reason: 'Plans changed.' });

// One open report for the moderation queue.
await as('usman', '/reports', { listingId: listings[12].id, reason: 'Photos are missing; please ask the owner to add real photos of the tower.' });

const { rows: summary } = await query('SELECT status, count(*)::int AS count FROM bookings GROUP BY status ORDER BY status');
const { rows: [ledger] } = await query('SELECT count(*)::int AS unbalanced FROM (SELECT txn_id FROM ledger_entries GROUP BY txn_id HAVING sum(amount) <> 0) t');
console.log('Bookings:', Object.fromEntries(summary.map((row) => [row.status, row.count])));
console.log(`Ledger: ${ledger.unbalanced ? `${ledger.unbalanced} UNBALANCED transactions` : 'balanced'}.`);
console.log(`Done. Demo password for every account: ${PASSWORD} (development only).`);
await pool.end();

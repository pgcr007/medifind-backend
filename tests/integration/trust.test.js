const request = require('supertest');
const app = require('../../app');
const Pharmacy = require('../../src/models/Pharmacy');
const Medicine = require('../../src/models/Medicine');
const Inventory = require('../../src/models/Inventory');
const Reservation = require('../../src/models/Reservation');
const StockReport = require('../../src/models/StockReport');
const User = require('../../src/models/User');

const HOUR = 60 * 60 * 1000;

async function register(email, role = 'user') {
  await request(app).post('/api/auth/register').send({ name: email, email, password: 'pass123', role });
  const login = await request(app).post('/api/auth/login').send({ email, password: 'pass123' });
  const user = await User.findOne({ email });
  return { token: login.body.token, id: user._id };
}

async function seed() {
  const owner = await register('owner@test.com', 'pharmacy');
  const mk = (name, lat, lng, is24Hours) => Pharmacy.create({
    ownerUserId: owner.id, name, address: 'x', latitude: lat, longitude: lng, verified: true, is24Hours
  });
  const near = await mk('Near', 19.2403, 73.1305, true);   // ~0 km
  const mid = await mk('Mid', 19.30, 73.13, true);          // ~6.6 km
  const medicine = await Medicine.create({ name: 'Dolo 650', genericName: 'Paracetamol' });
  return { owner, near, mid, medicine };
}

const nearbyUrl = (medicineId, extra = '') =>
  `/api/pharmacies/nearby?lat=19.2403&lng=73.1305&medicineId=${medicineId}${extra}`;

describe('freshness fields on nearby search', () => {
  it('adds freshness, age and confidence to each stocked pharmacy', async () => {
    const { near, medicine } = await seed();
    await Inventory.create({ pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30 });

    const res = await request(app).get(nearbyUrl(medicine._id));
    expect(res.status).toBe(200);
    expect(res.body[0].freshness).toBe('fresh');
    expect(res.body[0].stockConfidence).toBeGreaterThan(70);
    expect(res.body[0].callAhead).toBe(false);
    expect(res.body[0].lastVerifiedAt).toBeDefined();
  });

  it('marks old entries stale/outdated and advises calling ahead', async () => {
    const { near, medicine } = await seed();
    await Inventory.create({
      pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30,
      lastVerifiedAt: new Date(Date.now() - 100 * HOUR)
    });

    const res = await request(app).get(nearbyUrl(medicine._id));
    expect(res.body[0].freshness).toBe('outdated');
    expect(res.body[0].callAhead).toBe(true);
  });
});

describe('pharmacy confirmation refreshes freshness', () => {
  it('POST /inventory/:id/verify updates lastVerifiedAt only', async () => {
    const { owner, near, medicine } = await seed();
    const old = new Date(Date.now() - 100 * HOUR);
    await Inventory.create({
      pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30, lastVerifiedAt: old
    });

    const res = await request(app)
      .post(`/api/inventory/${near._id}/verify`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);

    const entry = await Inventory.findOne({ pharmacyId: near._id });
    expect(entry.lastVerifiedAt.getTime()).toBeGreaterThan(old.getTime());
    expect(entry.stockQty).toBe(5);
    expect(entry.price).toBe(30);
  });

  it('rejects a pharmacy owner who does not own the pharmacy', async () => {
    const { near } = await seed();
    const other = await register('other@test.com', 'pharmacy');
    const res = await request(app)
      .post(`/api/inventory/${near._id}/verify`)
      .set('Authorization', `Bearer ${other.token}`)
      .send({});
    expect(res.status).toBe(403);
  });

  it('a normal stock update sets lastVerifiedAt', async () => {
    const { owner, near, medicine } = await seed();
    const old = new Date(Date.now() - 100 * HOUR);
    await Inventory.create({
      pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30, lastVerifiedAt: old
    });
    await request(app)
      .put(`/api/inventory/${near._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ medicineId: medicine._id, stockQty: 8, price: 31 });
    const entry = await Inventory.findOne({ pharmacyId: near._id });
    expect(entry.lastVerifiedAt.getTime()).toBeGreaterThan(old.getTime());
  });

  it('confirming a reservation refreshes lastVerifiedAt, creating one does not', async () => {
    const { owner, near, medicine } = await seed();
    const patient = await register('patient@test.com');
    const old = new Date(Date.now() - 100 * HOUR);
    await Inventory.create({
      pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30, lastVerifiedAt: old
    });

    const created = await request(app)
      .post('/api/reservations')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ pharmacyId: near._id, medicineId: medicine._id });
    expect(created.status).toBe(201);
    let entry = await Inventory.findOne({ pharmacyId: near._id });
    expect(entry.lastVerifiedAt.getTime()).toBe(old.getTime());

    await request(app)
      .put(`/api/reservations/${created.body._id}/status`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ status: 'confirmed' });
    entry = await Inventory.findOne({ pharmacyId: near._id });
    expect(entry.lastVerifiedAt.getTime()).toBeGreaterThan(old.getTime());
  });
});

describe('POST /api/stock-reports', () => {
  it('requires a reservation for that pharmacy and medicine', async () => {
    const { near, medicine } = await seed();
    const patient = await register('patient@test.com');
    const res = await request(app)
      .post('/api/stock-reports')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ pharmacyId: near._id, medicineId: medicine._id, inStock: false });
    expect(res.status).toBe(403);
  });

  it('accepts a report from a patient with a reservation and replaces a repeat answer', async () => {
    const { near, medicine } = await seed();
    const patient = await register('patient@test.com');
    await Reservation.create({ userId: patient.id, pharmacyId: near._id, medicineId: medicine._id });

    const send = inStock => request(app)
      .post('/api/stock-reports')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ pharmacyId: near._id, medicineId: medicine._id, inStock });

    expect((await send(false)).status).toBe(201);
    expect((await send(true)).status).toBe(201);
    const reports = await StockReport.find({ userId: patient.id });
    expect(reports).toHaveLength(1);
    expect(reports[0].inStock).toBe(true);
  });

  it('validates the body and blocks owners reporting on themselves', async () => {
    const { owner, near, medicine } = await seed();
    const bad = await request(app)
      .post('/api/stock-reports')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ pharmacyId: near._id, medicineId: medicine._id, inStock: 'yes' });
    expect(bad.status).toBe(400);

    const self = await request(app)
      .post('/api/stock-reports')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ pharmacyId: near._id, medicineId: medicine._id, inStock: true });
    expect(self.status).toBe(403);
  });

  it('requires authentication', async () => {
    const res = await request(app).post('/api/stock-reports').send({});
    expect(res.status).toBe(401);
  });
});

describe('community validation affects confidence', () => {
  it('lowers a pharmacy reliabilityScore after "not in stock" reports', async () => {
    const { near, medicine } = await seed();
    await Inventory.create({ pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30 });
    for (const email of ['a@test.com', 'b@test.com', 'c@test.com']) {
      const u = await register(email);
      await StockReport.create({ userId: u.id, pharmacyId: near._id, medicineId: medicine._id, inStock: false });
    }
    const res = await request(app).get(nearbyUrl(medicine._id));
    expect(res.body[0].reliabilityScore).toBeLessThan(0.5);
    expect(res.body[0].reliabilityReports).toBe(3);
  });

  it('marks an entry disputed once two patients report it missing after the last confirmation', async () => {
    const { near, medicine } = await seed();
    await Inventory.create({
      pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30,
      lastVerifiedAt: new Date(Date.now() - 2 * HOUR)
    });
    const one = await register('a@test.com');
    await StockReport.create({ userId: one.id, pharmacyId: near._id, medicineId: medicine._id, inStock: false });
    let res = await request(app).get(nearbyUrl(medicine._id));
    expect(res.body[0].disputed).toBe(false);

    const two = await register('b@test.com');
    await StockReport.create({ userId: two.id, pharmacyId: near._id, medicineId: medicine._id, inStock: false });
    res = await request(app).get(nearbyUrl(medicine._id));
    expect(res.body[0].disputed).toBe(true);
    expect(res.body[0].callAhead).toBe(true);
  });

  it('ignores out-of-stock reports older than the pharmacy\'s latest confirmation', async () => {
    const { near, medicine } = await seed();
    const a = await register('a@test.com');
    const b = await register('b@test.com');
    await StockReport.create({ userId: a.id, pharmacyId: near._id, medicineId: medicine._id, inStock: false });
    await StockReport.create({ userId: b.id, pharmacyId: near._id, medicineId: medicine._id, inStock: false });
    await new Promise(r => setTimeout(r, 20));
    await Inventory.create({ pharmacyId: near._id, medicineId: medicine._id, stockQty: 5, price: 30 });

    const res = await request(app).get(nearbyUrl(medicine._id));
    expect(res.body[0].disputed).toBe(false);
  });
});

describe('emergency workflow (Gap 6) and combined search (Gap 8)', () => {
  async function seedTwoStocked() {
    const ctx = await seed();
    await Inventory.create({ pharmacyId: ctx.near._id, medicineId: ctx.medicine._id, stockQty: 5, price: 40 });
    await Inventory.create({ pharmacyId: ctx.mid._id, medicineId: ctx.medicine._id, stockQty: 5, price: 25 });
    return ctx;
  }

  it('ranks emergency results and numbers them', async () => {
    const { medicine } = await seedTwoStocked();
    const res = await request(app).get(nearbyUrl(medicine._id, '&emergencyOnly=true'));
    expect(res.body.map(p => p.name)).toEqual(['Near', 'Mid']);
    expect(res.body.map(p => p.emergencyRank)).toEqual([1, 2]);
    expect(res.body[0].score).toBeGreaterThan(res.body[1].score);
  });

  it('lets a much more trustworthy pharmacy outrank a slightly closer stale one', async () => {
    const { near, mid, medicine } = await seedTwoStocked();
    await Inventory.updateOne(
      { pharmacyId: near._id, medicineId: medicine._id },
      { $set: { lastVerifiedAt: new Date(Date.now() - 200 * HOUR) } }
    );
    const res = await request(app).get(nearbyUrl(medicine._id, '&emergencyOnly=true'));
    expect(res.body[0].name).toBe('Mid');
    expect(res.body.find(p => p.name === 'Near').callAhead).toBe(true);
  });

  it('only includes 24-hour pharmacies in emergency mode', async () => {
    const { owner, medicine } = await seedTwoStocked();
    const day = await Pharmacy.create({
      ownerUserId: owner.id, name: 'Daytime', address: 'x', latitude: 19.2403, longitude: 73.1305,
      verified: true, is24Hours: false
    });
    await Inventory.create({ pharmacyId: day._id, medicineId: medicine._id, stockQty: 5, price: 10 });
    const res = await request(app).get(nearbyUrl(medicine._id, '&emergencyOnly=true'));
    expect(res.body.map(p => p.name)).not.toContain('Daytime');
  });

  it('adds price rank and lowest-price flag, and supports sort=price', async () => {
    const { medicine } = await seedTwoStocked();
    const res = await request(app).get(nearbyUrl(medicine._id, '&sort=price'));
    expect(res.body.map(p => p.name)).toEqual(['Mid', 'Near']);
    expect(res.body[0].isLowestPrice).toBe(true);
    expect(res.body[0].priceRank).toBe(1);
    expect(res.body[1].isLowestPrice).toBe(false);
    expect(res.body[1].priceRank).toBe(2);
  });

  it('supports sort=confidence and rejects unknown sort values', async () => {
    const { near, medicine } = await seedTwoStocked();
    await Inventory.updateOne(
      { pharmacyId: near._id, medicineId: medicine._id },
      { $set: { lastVerifiedAt: new Date(Date.now() - 100 * HOUR) } }
    );
    const res = await request(app).get(nearbyUrl(medicine._id, '&sort=confidence'));
    expect(res.body[0].name).toBe('Mid');

    const bad = await request(app).get(nearbyUrl(medicine._id, '&sort=banana'));
    expect(bad.status).toBe(400);
  });

  it('keeps the plain distance-sorted list when no medicineId is given', async () => {
    await seedTwoStocked();
    const res = await request(app).get('/api/pharmacies/nearby?lat=19.2403&lng=73.1305');
    expect(res.body.map(p => p.name)).toEqual(['Near', 'Mid']);
    expect(res.body[0].stockConfidence).toBeUndefined();
    expect(res.body[0].reliabilityScore).toBeDefined();
  });
});

describe('pharmacy phone number (tap-to-call)', () => {
  it('stores a phone on create, returns it in emergency search, and allows updating it', async () => {
    const owner = await register('phoneowner@test.com', 'pharmacy');
    const created = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Night Chemist', address: 'x', phone: '+91 22 5555 0100', latitude: 19.2403, longitude: 73.1305, is24Hours: true });
    expect(created.status).toBe(201);
    expect(created.body.phone).toBe('+91 22 5555 0100');

    await Pharmacy.updateOne({ _id: created.body._id }, { verified: true });
    const medicine = await Medicine.create({ name: 'Dolo 650', genericName: 'Paracetamol' });
    await Inventory.create({ pharmacyId: created.body._id, medicineId: medicine._id, stockQty: 3, price: 30 });

    const search = await request(app).get(nearbyUrl(medicine._id, '&emergencyOnly=true'));
    expect(search.body[0].phone).toBe('+91 22 5555 0100');

    const updated = await request(app)
      .put(`/api/pharmacies/${created.body._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ phone: '+91 22 5555 0199' });
    expect(updated.body.phone).toBe('+91 22 5555 0199');
  });

  it('defaults phone to null when not provided', async () => {
    const owner = await register('nophone@test.com', 'pharmacy');
    const created = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'No Phone', address: 'x', latitude: 1, longitude: 1 });
    expect(created.body.phone).toBeNull();
  });
});
const Pharmacy = require('../models/Pharmacy');
const Inventory = require('../models/Inventory');
const StockReport = require('../models/StockReport');
const trust = require('../utils/trust');

// Register a new pharmacy (by a pharmacy-role user)
async function createPharmacy(req, res) {
  try {
    const { name, address, phone, latitude, longitude, is24Hours } = req.body;
    const pharmacy = await Pharmacy.create({
      ownerUserId: req.user.id,
      name,
      address,
      phone: phone || null,
      latitude,
      longitude,
      is24Hours: is24Hours ?? false
    });
    res.status(201).json(pharmacy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /pharmacies/:id
async function getPharmacyById(req, res) {
  try {
    const pharmacy = await Pharmacy.findById(req.params.id);
    if (!pharmacy) return res.status(404).json({ error: 'Pharmacy not found' });
    res.json(pharmacy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// PUT /pharmacies/:id
async function updatePharmacy(req, res) {
  try {
    const pharmacy = await Pharmacy.findById(req.params.id);
    if (!pharmacy) return res.status(404).json({ error: 'Pharmacy not found' });

    if (pharmacy.ownerUserId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to update this pharmacy' });
    }

    const { name, address, phone, latitude, longitude, is24Hours } = req.body;
    if (name !== undefined) pharmacy.name = name;
    if (address !== undefined) pharmacy.address = address;
    if (phone !== undefined) pharmacy.phone = phone || null;
    if (latitude !== undefined) pharmacy.latitude = latitude;
    if (longitude !== undefined) pharmacy.longitude = longitude;
    if (is24Hours !== undefined) pharmacy.is24Hours = is24Hours;

    await pharmacy.save();
    res.json(pharmacy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /pharmacies/nearby?lat=&lng=&medicineId=&emergencyOnly=&sort=
//
// Single search endpoint combining verified stock, price comparison, trust/freshness
// and emergency filtering (Gaps 1, 6 and 8).
//   sort = distance (default) | price | confidence | best
//   emergencyOnly=true  -> 24-hour pharmacies only, ranked by "best" unless sort is given
// Without medicineId the response is the plain pharmacy list (distance-sorted, backward
// compatible); with medicineId each result also carries stock, price and trust fields.
async function getNearbyPharmacies(req, res) {
  try {
    const { lat, lng, medicineId, emergencyOnly, sort } = req.query;
    if (!lat || !lng) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const validSorts = ['distance', 'price', 'confidence', 'best'];
    if (sort !== undefined && !validSorts.includes(sort)) {
      return res.status(400).json({ error: `sort must be one of: ${validSorts.join(', ')}` });
    }
    const isEmergency = emergencyOnly === 'true';
    const sortMode = sort || (isEmergency ? 'best' : 'distance');

    const pharmacies = await Pharmacy.find({ verified: true });

    function distanceKm(lat1, lon1, lat2, lon2) {
      const R = 6371;
      const dLat = (lat2 - lat1) * Math.PI / 180;
      const dLon = (lon2 - lon1) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    let results = pharmacies.map(p => ({
      ...p.toObject(),
      distanceKm: distanceKm(parseFloat(lat), parseFloat(lng), p.latitude, p.longitude)
    }));

    if (isEmergency) {
      results = results.filter(p => p.is24Hours === true);
    }

    // Patient-reported reliability per pharmacy (last 30 days)
    const now = Date.now();
    const reliabilitySince = new Date(now - trust.RELIABILITY_WINDOW_DAYS * 24 * trust.HOUR_MS);
    const reportStats = await StockReport.aggregate([
      { $match: { pharmacyId: { $in: results.map(p => p._id) }, updatedAt: { $gte: reliabilitySince } } },
      { $group: { _id: '$pharmacyId', total: { $sum: 1 }, positive: { $sum: { $cond: ['$inStock', 1, 0] } } } }
    ]);
    const statsByPharmacy = new Map(reportStats.map(r => [r._id.toString(), r]));

    results = results.map(p => {
      const stats = statsByPharmacy.get(p._id.toString()) || { total: 0, positive: 0 };
      return {
        ...p,
        reliabilityScore: Math.round(trust.reliabilityScore(stats.positive, stats.total) * 100) / 100,
        reliabilityReports: stats.total
      };
    });

    if (medicineId) {
      const stocked = await Inventory.find({ medicineId, stockQty: { $gt: 0 } })
        .select('pharmacyId stockQty price lastVerifiedAt updatedAt');
      const stockMap = new Map(stocked.map(s => [s.pharmacyId.toString(), s]));

      // Out-of-stock reports from distinct patients since the pharmacy last confirmed the item
      const disputeSince = new Date(now - trust.DISPUTE_WINDOW_HOURS * trust.HOUR_MS);
      const negatives = await StockReport.find({
        medicineId, inStock: false, updatedAt: { $gte: disputeSince }
      }).select('pharmacyId updatedAt');

      results = results
        .filter(p => stockMap.has(p._id.toString()))
        .map(p => {
          const entry = stockMap.get(p._id.toString());
          const verifiedAt = entry.lastVerifiedAt || entry.updatedAt;
          const { freshness, ageHours, factor } = trust.freshnessInfo(entry.lastVerifiedAt, entry.updatedAt, now);

          const disputeCount = negatives.filter(n =>
            n.pharmacyId.toString() === p._id.toString() && n.updatedAt > verifiedAt
          ).length;
          const disputed = disputeCount >= trust.DISPUTE_MIN_REPORTS;

          const confidence = trust.stockConfidence({ factor, reliability: p.reliabilityScore, disputed });

          return {
            ...p,
            stockQty: entry.stockQty,
            price: entry.price,
            lastVerifiedAt: verifiedAt,
            freshness,            // fresh | recent | stale | outdated
            ageHours,
            disputed,
            stockConfidence: confidence, // 0-100
            callAhead: freshness === 'stale' || freshness === 'outdated' || disputed ||
              confidence < trust.LOW_CONFIDENCE_CUTOFF
          };
        });

      // Price comparison across the pharmacies that remain
      const sortedPrices = [...new Set(results.map(r => r.price))].sort((a, b) => a - b);
      results = results.map(r => ({
        ...r,
        priceRank: sortedPrices.indexOf(r.price) + 1,
        isLowestPrice: r.price === sortedPrices[0]
      }));
    }

    // "best" trades distance against trust: each km costs 6 points of confidence.
    // Without a medicineId there is no stock confidence, so reliability stands in for it.
    const bestScore = r =>
      (r.stockConfidence !== undefined ? r.stockConfidence : r.reliabilityScore * 100) - 6 * r.distanceKm;

    if (sortMode === 'best') {
      results.forEach(r => { r.score = Math.round(bestScore(r) * 10) / 10; });
      results.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm);
    } else if (sortMode === 'price' && medicineId) {
      results.sort((a, b) => a.price - b.price || a.distanceKm - b.distanceKm);
    } else if (sortMode === 'confidence' && medicineId) {
      results.sort((a, b) => b.stockConfidence - a.stockConfidence || a.distanceKm - b.distanceKm);
    } else {
      results.sort((a, b) => a.distanceKm - b.distanceKm);
    }

    if (isEmergency) {
      results.forEach((r, i) => { r.emergencyRank = i + 1; });
    }

    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function getMyPharmacy(req, res) {
  try {
    const pharmacy = await Pharmacy.findOne({ ownerUserId: req.user.id });
    if (!pharmacy) return res.status(404).json({ error: 'No pharmacy found for this account' });
    res.json(pharmacy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}


module.exports = { createPharmacy, getPharmacyById, updatePharmacy, getNearbyPharmacies, getMyPharmacy };
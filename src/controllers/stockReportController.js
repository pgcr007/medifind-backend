const StockReport = require('../models/StockReport');
const Reservation = require('../models/Reservation');
const Pharmacy = require('../models/Pharmacy');
const Medicine = require('../models/Medicine');

// Only patients who actually reserved this medicine at this pharmacy may report on it.
// This keeps community validation tied to real visits instead of anonymous votes.
const REQUIRE_RESERVATION = true;

// POST /stock-reports  { pharmacyId, medicineId, inStock }
async function submitStockReport(req, res) {
  try {
    const { pharmacyId, medicineId, inStock } = req.body;

    if (!pharmacyId || !medicineId || typeof inStock !== 'boolean') {
      return res.status(400).json({ error: 'pharmacyId, medicineId and a boolean inStock are required' });
    }

    const [pharmacy, medicine] = await Promise.all([
      Pharmacy.findById(pharmacyId),
      Medicine.findById(medicineId)
    ]);
    if (!pharmacy) return res.status(404).json({ error: 'Pharmacy not found' });
    if (!medicine) return res.status(404).json({ error: 'Medicine not found' });

    if (pharmacy.ownerUserId.toString() === req.user.id) {
      return res.status(403).json({ error: 'You cannot report on your own pharmacy' });
    }

    if (REQUIRE_RESERVATION) {
      const hasReservation = await Reservation.exists({ userId: req.user.id, pharmacyId, medicineId });
      if (!hasReservation) {
        return res.status(403).json({ error: 'You can only report stock for medicines you reserved at this pharmacy' });
      }
    }

    const report = await StockReport.findOneAndUpdate(
      { userId: req.user.id, pharmacyId, medicineId },
      { $set: { inStock } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(201).json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = { submitStockReport };
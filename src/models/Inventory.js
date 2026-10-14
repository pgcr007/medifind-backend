const mongoose = require('mongoose');

const inventorySchema = new mongoose.Schema({
  pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', required: true },
  medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
  stockQty: { type: Number, required: true, default: 0 },
  price: { type: Number, required: true },
  // When the pharmacy last confirmed this entry (edit, bulk upload, "confirm all"
  // or a confirmed reservation). Reservation stock decrements do NOT touch it,
  // so it reflects pharmacy-verified freshness rather than mere activity.
  lastVerifiedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('Inventory', inventorySchema);
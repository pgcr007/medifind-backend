const mongoose = require('mongoose');

// A patient's answer to "Was it in stock?" after a reservation. One report per
// patient per pharmacy+medicine; re-reporting replaces the earlier answer.
const stockReportSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', required: true },
  medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
  inStock: { type: Boolean, required: true }
}, { timestamps: true });

stockReportSchema.index({ userId: 1, pharmacyId: 1, medicineId: 1 }, { unique: true });
stockReportSchema.index({ pharmacyId: 1, updatedAt: -1 });
stockReportSchema.index({ medicineId: 1, inStock: 1, updatedAt: -1 });

module.exports = mongoose.model('StockReport', stockReportSchema);
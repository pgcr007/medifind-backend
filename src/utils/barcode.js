const Medicine = require("../models/Medicine");

// Retail product barcodes (EAN-8, EAN-13, UPC-A, UPC-E, GTIN-14) are 8-14 digits.
const BARCODE_PATTERN = /^\d{8,14}$/;

// Validates a barcode coming from an admin request.
// Returns { value } when it can be saved (value is undefined when the field is
// being cleared), or { status, error } when it must be rejected.
async function checkBarcode(input, medicineId) {
  const value = String(input ?? "").replace(/[\s-]/g, "");
  if (!value) return { value: undefined };

  if (!BARCODE_PATTERN.test(value)) {
    return { status: 400, error: "Barcode must be 8 to 14 digits" };
  }

  const filter = { barcode: value };
  if (medicineId) filter._id = { $ne: medicineId };
  const clash = await Medicine.findOne(filter);
  if (clash) {
    return {
      status: 409,
      error: `This barcode is already used by ${clash.name}`,
    };
  }

  return { value };
}

module.exports = { checkBarcode };

const Medicine = require("../models/Medicine");

// Digits-only codes: retail EAN-8, EAN-13, UPC-A, UPC-E, GTIN-14 (8-14 digits).
const NUMERIC_PATTERN = /^\d{8,14}$/;
// Code 128 labels (common on Indian chemist/distributor stock labels) can hold
// letters and digits, e.g. "MED-00123". Case matters, so it is never changed.
const CODE128_PATTERN = /^[A-Za-z0-9._-]{4,48}$/;

// Validates a barcode coming from an admin request.
// Returns { value } when it can be saved (value is undefined when the field is
// being cleared), or { status, error } when it must be rejected.
async function checkBarcode(input, medicineId) {
  let value = String(input ?? "").replace(/\s/g, "");
  if (!value) return { value: undefined };

  // If it is all digits once dashes are removed, treat it as a retail barcode
  // ("8901-2345-67890" -> "8901234567890"), the way a scanner would read it.
  const digitsOnly = value.replace(/-/g, "");
  if (/^\d+$/.test(digitsOnly)) {
    if (!NUMERIC_PATTERN.test(digitsOnly)) {
      return { status: 400, error: "A numeric barcode must be 8 to 14 digits" };
    }
    value = digitsOnly;
  } else if (!CODE128_PATTERN.test(value)) {
    return {
      status: 400,
      error:
        "Barcode must be 8-14 digits, or 4-48 letters/digits (dashes, dots and underscores allowed)",
    };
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

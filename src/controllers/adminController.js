const User = require("../models/User");
const Pharmacy = require("../models/Pharmacy");
const Medicine = require("../models/Medicine");
const Reservation = require("../models/Reservation");
const Inventory = require("../models/Inventory");
const { checkBarcode } = require("../utils/barcode");

// --- Users ---
async function listUsers(req, res) {
  try {
    const { role } = req.query;
    const filter = role ? { role } : {};
    const users = await User.find(filter)
      .select("-passwordHash")
      .sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function updateUserStatus(req, res) {
  try {
    const { isActive } = req.body;
    if (typeof isActive !== "boolean") {
      return res.status(400).json({ error: "isActive must be a boolean" });
    }
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { isActive },
      { new: true },
    ).select("-passwordHash");
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// SECURITY: this is the ONLY way a user should ever be able to become an
// admin or pharmacy owner after signup — gated by authorize('admin') in
// adminRoutes.js. Pairs with the register() fix in authController.js, which
// no longer trusts a client-supplied 'admin' role at signup time.
async function updateUserRole(req, res) {
  try {
    const { role } = req.body;
    const allowedRoles = ["user", "pharmacy", "admin"];
    if (!allowedRoles.includes(role)) {
      return res
        .status(400)
        .json({ error: `role must be one of: ${allowedRoles.join(", ")}` });
    }

    // Prevent an admin from accidentally locking themselves out by
    // demoting the only remaining admin account.
    if (role !== "admin") {
      const target = await User.findById(req.params.id);
      if (target && target.role === "admin") {
        const adminCount = await User.countDocuments({ role: "admin" });
        if (adminCount <= 1) {
          return res
            .status(409)
            .json({ error: "Cannot demote the last remaining admin account" });
        }
      }
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role },
      { new: true },
    ).select("-passwordHash");
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// --- Pharmacies ---
async function listPharmacies(req, res) {
  try {
    const { verified } = req.query;
    const filter =
      verified !== undefined ? { verified: verified === "true" } : {};
    const pharmacies = await Pharmacy.find(filter)
      .populate("ownerUserId", "name email")
      .sort({ createdAt: -1 });
    res.json(pharmacies);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function verifyPharmacy(req, res) {
  try {
    const { verified } = req.body;
    if (typeof verified !== "boolean") {
      return res.status(400).json({ error: "verified must be a boolean" });
    }
    const pharmacy = await Pharmacy.findByIdAndUpdate(
      req.params.id,
      { verified },
      { new: true },
    ).populate("ownerUserId", "name email");
    if (!pharmacy) return res.status(404).json({ error: "Pharmacy not found" });
    res.json(pharmacy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// --- Medicines ---
async function listMedicines(req, res) {
  try {
    const { name, page = 1, limit = 50 } = req.query;
    const filter = name ? { name: { $regex: name, $options: "i" } } : {};
    const medicines = await Medicine.find(filter)
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));
    const total = await Medicine.countDocuments(filter);
    res.json({ medicines, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function updateMedicine(req, res) {
  try {
    const { name, genericName, category, alternatives, barcode } = req.body;
    const medicine = await Medicine.findById(req.params.id);
    if (!medicine) return res.status(404).json({ error: "Medicine not found" });

    if (name !== undefined) medicine.name = name;
    if (genericName !== undefined) medicine.genericName = genericName;
    if (category !== undefined) medicine.category = category;
    if (alternatives !== undefined) medicine.alternatives = alternatives;
    if (barcode !== undefined) {
      const check = await checkBarcode(barcode, medicine._id);
      if (check.error)
        return res.status(check.status).json({ error: check.error });
      medicine.barcode = check.value;
    }

    await medicine.save();
    res.json(medicine);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// --- Stats ---
async function getStats(req, res) {
  try {
    const [
      totalUsers,
      totalPharmacyOwners,
      totalAdmins,
      totalPharmacies,
      verifiedPharmacies,
      totalMedicines,
      totalInventoryItems,
      pendingReservations,
      confirmedReservations,
      rejectedReservations,
      cancelledReservations,
    ] = await Promise.all([
      User.countDocuments({ role: "user" }),
      User.countDocuments({ role: "pharmacy" }),
      User.countDocuments({ role: "admin" }),
      Pharmacy.countDocuments(),
      Pharmacy.countDocuments({ verified: true }),
      Medicine.countDocuments(),
      Inventory.countDocuments(),
      Reservation.countDocuments({ status: "pending" }),
      Reservation.countDocuments({ status: "confirmed" }),
      Reservation.countDocuments({ status: "rejected" }),
      Reservation.countDocuments({ status: "cancelled" }),
    ]);

    res.json({
      users: {
        patients: totalUsers,
        pharmacyOwners: totalPharmacyOwners,
        admins: totalAdmins,
      },
      pharmacies: {
        total: totalPharmacies,
        verified: verifiedPharmacies,
        pending: totalPharmacies - verifiedPharmacies,
      },
      medicines: { total: totalMedicines },
      inventory: { totalItems: totalInventoryItems },
      reservations: {
        pending: pendingReservations,
        confirmed: confirmedReservations,
        rejected: rejectedReservations,
        cancelled: cancelledReservations,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = {
  listUsers,
  updateUserStatus,
  updateUserRole,
  listPharmacies,
  verifyPharmacy,
  listMedicines,
  updateMedicine,
  getStats,
};

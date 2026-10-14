// Trust & freshness helpers for pharmacy stock data (Gap 1).
// All thresholds live here so they are easy to tune and to cite in the report.

const HOUR_MS = 60 * 60 * 1000;

const FRESHNESS_THRESHOLDS_HOURS = { fresh: 6, recent: 24, stale: 72 }; // beyond stale => 'outdated'
const FRESHNESS_DECAY_HOURS = 168;          // freshness factor reaches 0 after 7 days
const RELIABILITY_WINDOW_DAYS = 30;         // patient reports older than this are ignored
const DISPUTE_WINDOW_HOURS = 72;            // out-of-stock reports older than this are ignored
const DISPUTE_MIN_REPORTS = 2;              // distinct patients needed to mark an entry disputed
const DISPUTE_PENALTY = 25;                 // confidence points removed for a disputed entry
const LOW_CONFIDENCE_CUTOFF = 50;           // below this, emergency results advise calling ahead

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

// lastVerifiedAt is the pharmacy's own confirmation time. Entries created before
// this field existed fall back to their last-modified time.
function freshnessInfo(lastVerifiedAt, fallbackDate, now = Date.now()) {
  const ref = lastVerifiedAt || fallbackDate;
  if (!ref) return { freshness: 'outdated', ageHours: null, factor: 0 };

  const ageHours = Math.max(0, (now - new Date(ref).getTime()) / HOUR_MS);
  let freshness = 'outdated';
  if (ageHours <= FRESHNESS_THRESHOLDS_HOURS.fresh) freshness = 'fresh';
  else if (ageHours <= FRESHNESS_THRESHOLDS_HOURS.recent) freshness = 'recent';
  else if (ageHours <= FRESHNESS_THRESHOLDS_HOURS.stale) freshness = 'stale';

  return {
    freshness,
    ageHours: Math.round(ageHours * 10) / 10,
    factor: clamp(1 - ageHours / FRESHNESS_DECAY_HOURS, 0, 1)
  };
}

// Smoothed share of "yes, it was in stock" patient reports (Laplace smoothing,
// so a pharmacy with no reports sits at a neutral 0.5 instead of 0 or 1).
function reliabilityScore(positive, total) {
  return (positive + 1) / (total + 2);
}

// 0-100 blend of how recent the pharmacy's confirmation is (60%) and how often
// patients found the stock they were promised (40%), minus a penalty if several
// patients have recently reported the item as missing.
function stockConfidence({ factor, reliability, disputed }) {
  const raw = 60 * factor + 40 * reliability - (disputed ? DISPUTE_PENALTY : 0);
  return Math.round(clamp(raw, 0, 100));
}

module.exports = {
  HOUR_MS,
  RELIABILITY_WINDOW_DAYS,
  DISPUTE_WINDOW_HOURS,
  DISPUTE_MIN_REPORTS,
  LOW_CONFIDENCE_CUTOFF,
  freshnessInfo,
  reliabilityScore,
  stockConfidence
};
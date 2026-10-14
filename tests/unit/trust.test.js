const trust = require('../../src/utils/trust');

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 14, 12, 0, 0);

describe('freshnessInfo', () => {
  it.each([
    [1, 'fresh'],
    [12, 'recent'],
    [48, 'stale'],
    [100, 'outdated']
  ])('labels data %i hours old as %s', (hours, label) => {
    const info = trust.freshnessInfo(new Date(NOW - hours * HOUR), null, NOW);
    expect(info.freshness).toBe(label);
  });

  it('falls back to the last-modified date when lastVerifiedAt is missing', () => {
    const info = trust.freshnessInfo(undefined, new Date(NOW - 2 * HOUR), NOW);
    expect(info.freshness).toBe('fresh');
  });

  it('treats a missing date entirely as outdated', () => {
    expect(trust.freshnessInfo(undefined, undefined, NOW).freshness).toBe('outdated');
  });
});

describe('reliabilityScore', () => {
  it('is neutral with no reports and moves with evidence', () => {
    expect(trust.reliabilityScore(0, 0)).toBe(0.5);
    expect(trust.reliabilityScore(9, 10)).toBeGreaterThan(0.8);
    expect(trust.reliabilityScore(0, 10)).toBeLessThan(0.2);
  });
});

describe('stockConfidence', () => {
  it('is high for fresh, reliable data', () => {
    expect(trust.stockConfidence({ factor: 1, reliability: 1, disputed: false })).toBe(100);
  });

  it('drops when the entry is disputed and never goes below 0', () => {
    const clean = trust.stockConfidence({ factor: 0.5, reliability: 0.5, disputed: false });
    const disputed = trust.stockConfidence({ factor: 0.5, reliability: 0.5, disputed: true });
    expect(disputed).toBe(clean - 25);
    expect(trust.stockConfidence({ factor: 0, reliability: 0, disputed: true })).toBe(0);
  });
});
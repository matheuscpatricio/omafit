import assert from 'node:assert/strict';
import { calculateUsagePercentage } from '../app/usage-percentage.js';

// Zero usage
assert.deepEqual(calculateUsagePercentage(0, 1000, false), {
  percentage: 0,
  percentageLabel: '0%',
  effectiveIncluded: 1000,
});

// Sub-1% non-zero usage (should not round down to 0%)
assert.deepEqual(calculateUsagePercentage(3, 1000, false), {
  percentage: 0.3,
  percentageLabel: '0.3%',
  effectiveIncluded: 1000,
});

// Typical Growth plan usage (MARONI: 11 / 1000 -> 1%)
assert.deepEqual(calculateUsagePercentage(11, 1000, false), {
  percentage: 1.1,
  percentageLabel: '1%',
  effectiveIncluded: 1000,
});

// On-demand plan uses 50 free quota baseline when imagesIncluded is 0
assert.deepEqual(calculateUsagePercentage(25, 0, true), {
  percentage: 50,
  percentageLabel: '50%',
  effectiveIncluded: 50,
});

// Overage caps cleanly at 100%
assert.deepEqual(calculateUsagePercentage(1250, 1000, false), {
  percentage: 100,
  percentageLabel: '100%',
  effectiveIncluded: 1000,
});

// No active quota
assert.deepEqual(calculateUsagePercentage(5, 0, false), {
  percentage: 0,
  percentageLabel: '0%',
  effectiveIncluded: 0,
});

console.log('All 6 usage percentage tests passed.');

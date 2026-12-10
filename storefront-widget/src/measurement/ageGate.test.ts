import { describe, expect, it } from 'vitest';
import { assessAgeGate } from './ageGate';

describe('assessAgeGate', () => {
  it('accepts an adult who confirms age or checks 18+', () => {
    expect(assessAgeGate({ heightCm: 170, weightKg: 70, ageYears: 28 }).ok).toBe(true);
    expect(assessAgeGate({ heightCm: 170, weightKg: 70, confirmedAdult: true }).ok).toBe(true);
  });

  it('refuses a minor and child-like measurements', () => {
    expect(assessAgeGate({ heightCm: 170, weightKg: 60, ageYears: 15 })).toEqual({ ok: false, reason: 'underage' });
    expect(assessAgeGate({ heightCm: 100, weightKg: 30, confirmedAdult: true })).toEqual({ ok: false, reason: 'child_like' });
    expect(assessAgeGate({ heightCm: 150, weightKg: 32, ageYears: 25 })).toEqual({ ok: false, reason: 'child_like' });
  });

  it('asks for confirmation when age is missing', () => {
    expect(assessAgeGate({ heightCm: 170, weightKg: 70 })).toEqual({ ok: false, reason: 'confirm_adult' });
  });
});

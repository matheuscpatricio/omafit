import { describe, expect, it } from 'vitest';
import {
  TRYON_INITIAL_POLL_DELAY_MS,
  getTryonPollingDelayMs,
} from './tryonPollingBackoff';

describe('tryonPollingBackoff', () => {
  it('uses a 2s initial delay and backs off 2s -> 3s -> 5s', () => {
    expect(TRYON_INITIAL_POLL_DELAY_MS).toBe(2000);
    expect(getTryonPollingDelayMs(1, 'queued', 'queue')).toBe(2000);
    expect(getTryonPollingDelayMs(3, 'processing', 'infer')).toBe(2000);
    expect(getTryonPollingDelayMs(4, 'processing', 'infer')).toBe(3000);
    expect(getTryonPollingDelayMs(8, 'processing', 'infer')).toBe(3000);
    expect(getTryonPollingDelayMs(9, 'processing', 'infer')).toBe(5000);
  });

  it('polls at 1s when job is finalizing or persisting', () => {
    expect(getTryonPollingDelayMs(5, 'processing', 'persisting_output')).toBe(1000);
    expect(getTryonPollingDelayMs(5, 'completed', 'done')).toBe(1000);
  });
});

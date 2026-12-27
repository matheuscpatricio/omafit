export const TRYON_INITIAL_POLL_DELAY_MS = 2000;

/**
 * Progressive backoff for `tryon-status` polling (2s -> 3s -> 5s),
 * reducing Edge Function invocations while keeping perceived latency low.
 */
export function getTryonPollingDelayMs(
  attempt: number,
  status?: string,
  stage?: string,
): number {
  const normalizedStatus = String(status || '').trim().toLowerCase();
  const normalizedStage = String(stage || '').trim().toLowerCase();

  if (
    normalizedStatus === 'completed' ||
    normalizedStage.includes('complete') ||
    normalizedStage.includes('final') ||
    normalizedStage.includes('persist')
  ) {
    return 1000;
  }

  if (attempt <= 3) return 2000;
  if (attempt <= 8) return 3000;
  return 5000;
}

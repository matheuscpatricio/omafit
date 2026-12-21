export function calculateUsagePercentage(imagesUsed, imagesIncluded, isOnDemand = false) {
  const used = Math.max(0, Number(imagesUsed) || 0);
  const included = Math.max(0, Number(imagesIncluded) || 0);
  const effectiveIncluded = included > 0 ? included : (isOnDemand ? 50 : 0);

  if (effectiveIncluded <= 0 || used <= 0) {
    return { percentage: 0, percentageLabel: '0%', effectiveIncluded };
  }

  const rawPercentage = Math.min(100, (used / effectiveIncluded) * 100);
  const percentage = Number(rawPercentage.toFixed(1));
  const percentageLabel = rawPercentage < 1
    ? `${rawPercentage.toFixed(1)}%`
    : `${Math.round(rawPercentage)}%`;

  return { percentage, percentageLabel, effectiveIncluded };
}

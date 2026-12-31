type SlottedCandidate = {
  handle: string;
  garment_slot?: string;
};

/**
 * Preserve the number and order of displayed cards while replacing repeated or
 * unclassified slots with unused known complementary slots.
 */
export function diversifyStylistCards<T extends { handle: string }>(
  cards: T[],
  candidates: SlottedCandidate[],
  createCard: (handle: string) => T | null,
  alternatives: T[] = [],
): T[] {
  if (!candidates.some((c) => c.garment_slot)) return cards;

  const key = (handle: string) => String(handle || '').toLowerCase();
  const slots = new Map(candidates.map((c) => [key(c.handle), c.garment_slot || 'unknown']));
  const slotOf = (handle: string) => slots.get(key(handle)) || 'unknown';
  const result = [...cards];

  function findReplacement(accept: (slot: string) => boolean): T | null {
    const used = new Set(result.map((card) => key(card.handle)));
    for (const alternative of alternatives) {
      if (!used.has(key(alternative.handle)) && accept(slotOf(alternative.handle))) {
        return alternative;
      }
    }
    for (const candidate of candidates) {
      if (!used.has(key(candidate.handle)) && accept(slotOf(candidate.handle))) {
        const card = createCard(candidate.handle);
        if (card) return card;
      }
    }
    return null;
  }

  for (let i = 0; i < result.length; i++) {
    if (slotOf(result[i].handle) !== 'unknown') continue;
    const otherSlots = new Set(
      result.filter((_, index) => index !== i).map((card) => slotOf(card.handle)),
    );
    const replacement =
      findReplacement((slot) => slot !== 'unknown' && !otherSlots.has(slot)) ||
      findReplacement((slot) => slot !== 'unknown');
    if (replacement) result[i] = replacement;
  }

  for (let i = 0; i < result.length; i++) {
    const current = slotOf(result[i].handle);
    const repeated = result.slice(0, i).some((card) => slotOf(card.handle) === current);
    if (!repeated) continue;

    const present = new Set(result.map((card) => slotOf(card.handle)));
    const replacement = findReplacement((slot) => slot !== 'unknown' && !present.has(slot));
    if (replacement) result[i] = replacement;
  }

  return result;
}

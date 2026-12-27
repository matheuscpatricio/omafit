import type { BusinessHours } from "../types.js";

export interface Interval { start: string; end: string }
export interface Slot { start: string; end: string }

interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short",
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) parts[p.type] = p.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: WEEKDAYS[parts.weekday ?? "Sun"] ?? 0,
  };
}

/** Converts a wall-clock time in a timezone to a UTC instant. */
export function zonedTimeToUtc(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ts = guess;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(ts), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    ts -= asUtc - guess;
  }
  return new Date(ts);
}

function parseHm(hm: string): [number, number] {
  const [h, m] = hm.split(":").map(Number);
  return [h ?? 0, m ?? 0];
}

/** Generates free slots inside business hours, excluding busy intervals and past times. */
export function computeAvailableSlots(
  hours: BusinessHours,
  busy: Interval[],
  from: Date,
  to: Date,
  now: Date = new Date(),
): Slot[] {
  const slots: Slot[] = [];
  const tz = hours.timezone || "America/Sao_Paulo";
  const slotMs = Math.max(5, hours.slotMinutes || 30) * 60_000;
  const [sh, sm] = parseHm(hours.start);
  const [eh, em] = parseHm(hours.end);
  const busyRanges = busy.map((b) => [new Date(b.start).getTime(), new Date(b.end).getTime()] as const);
  const startDay = zonedParts(from, tz);
  // Iterate calendar days in the target timezone (up to 62 days).
  for (let i = 0; i < 62; i++) {
    const dayAnchor = new Date(Date.UTC(startDay.year, startDay.month - 1, startDay.day + i, 12));
    const y = dayAnchor.getUTCFullYear();
    const m = dayAnchor.getUTCMonth() + 1;
    const d = dayAnchor.getUTCDate();
    const weekday = dayAnchor.getUTCDay();
    const dayStart = zonedTimeToUtc(y, m, d, 0, 0, tz).getTime();
    if (dayStart > to.getTime()) break;
    if (!hours.days.includes(weekday)) continue;
    const open = zonedTimeToUtc(y, m, d, sh, sm, tz).getTime();
    const close = zonedTimeToUtc(y, m, d, eh, em, tz).getTime();
    for (let s = open; s + slotMs <= close; s += slotMs) {
      const e = s + slotMs;
      if (s < from.getTime() || e > to.getTime() || s < now.getTime()) continue;
      const overlaps = busyRanges.some(([bs, be]) => s < be && e > bs);
      if (!overlaps) slots.push({ start: new Date(s).toISOString(), end: new Date(e).toISOString() });
    }
  }
  return slots;
}

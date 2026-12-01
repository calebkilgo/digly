import { hash, mulberry32 } from "../../scene/rng";
import { SEEDS } from "./seeds";

// Which category is dug on which day, worked out automatically. Server only
// (slugs give away the category).
//
// Days 1-29 keep the original fixed walk. From day 30 every level shuffles its
// whole pool, digs each category once, then reshuffles. A category added to
// SEEDS joins at the first cycle that starts on or after its `since` day, so
// adding one never changes a day that's already been played.

const LEGACY_LAST_DAY = 29;
const AUTO_FROM = 30; // 2026-11-18

// Days on which every level starts a fresh cycle, so prompts added (since) or
// taken out (retiredFrom) on that day show up right away instead of waiting
// for the running cycle to end. Must be a day nobody has played yet when it ships.
export const RESETS = [34, 45]; // 2026-11-22: pro teams and gods merged. 2026-12-03: three new prompts, horse breeds out

const LEGACY: Record<1 | 2 | 3, string[]> = {
  1: ["dog-breeds", "fruits", "us-states", "birds"],
  2: ["african-countries", "instruments", "cheeses", "european-countries", "dances"],
  3: ["elements", "languages", "bones", "greek-myth"],
};
const STRIDE = { 1: [1, 0], 2: [3, 1], 3: [5, 2] } as const;

function pool(level: 1 | 2 | 3, cycleStart: number) {
  return SEEDS.filter(
    (s) => s.level === level && !s.retired && (s.since ?? 0) <= cycleStart && (s.retiredFrom === undefined || cycleStart < s.retiredFrom),
  ).map((s) => s.slug);
}

// Days whose category changed after people had started playing them.
const PINNED: Record<number, Partial<Record<1 | 2 | 3, string>>> = {
  30: { 1: "jobs" },
};

function order(slugs: string[], level: number, cycleStart: number) {
  const r = mulberry32(hash(AUTO_FROM, level, cycleStart));
  const a = [...slugs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const memo = new Map<string, string>();

export function slugFor(day: number, level: 1 | 2 | 3): string {
  const k = `${day}:${level}`;
  let v = memo.get(k);
  if (!v) {
    v = compute(day, level);
    if (memo.size > 5000) memo.clear();
    memo.set(k, v);
  }
  return v;
}

function compute(day: number, level: 1 | 2 | 3): string {
  const pin = PINNED[day]?.[level];
  if (pin) return pin;
  if (day <= LEGACY_LAST_DAY) {
    const p = LEGACY[level];
    const [m, c] = STRIDE[level];
    return p[((((day - 1) * m + c) % p.length) + p.length) % p.length];
  }
  let start = AUTO_FROM;
  let prevLast: string | null = null;
  for (;;) {
    const cyc = order(pool(level, start), level, start);
    // don't repeat a category across a cycle boundary
    if (prevLast && cyc[0] === prevLast && cyc.length > 1) [cyc[0], cyc[1]] = [cyc[1], cyc[0]];
    // a reset day cuts this cycle short
    const end = Math.min(start + cyc.length, ...RESETS.filter((r) => r > start));
    if (day < end) return cyc[day - start];
    prevLast = cyc[end - start - 1];
    start = end;
  }
}

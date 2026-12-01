import { hash, mulberry32 } from "../../scene/rng";
import { SEEDS, levelOn } from "./seeds";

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
    (s) => levelOn(s, cycleStart) === level && !s.retired && (s.since ?? 0) <= cycleStart && (s.retiredFrom === undefined || cycleStart < s.retiredFrom),
  ).map((s) => s.slug);
}

// Every prompt that can be dug at a level on a day.
export function poolOn(level: 1 | 2 | 3, day: number) {
  return pool(level, day);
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

// Each prompt's group. From GROUPED_FROM, a day's three prompts always come from
// three different groups, so close relatives (US states and US presidents) never
// share a dig. Every prompt in the rotation needs one.
export const GROUP: Record<string, string> = {
  "us-states": "usa",
  "state-capitals": "usa",
  "us-presidents": "usa",
  "african-countries": "world",
  "european-countries": "world",
  "world-capitals": "world",
  rivers: "world",
  languages: "world",
  "dog-breeds": "animals",
  birds: "animals",
  "sea-creatures": "animals",
  "short-animals": "animals",
  snakes: "animals",
  "poisonous-animals": "animals",
  flowers: "plants",
  fruits: "food",
  vegetables: "food",
  "herbs-spices": "food",
  candy: "food",
  cheeses: "food",
  "breads-pastries": "food",
  "olympic-sports": "sports",
  "board-games": "sports",
  "pro-teams": "sports",
  "car-brands": "things",
  "kitchen-tools": "things",
  clothing: "things",
  "office-objects": "things",
  "body-parts": "science",
  elements: "science",
  constellations: "science",
  scientists: "science",
  "programming-languages": "science",
  instruments: "arts",
  dances: "arts",
  "music-genres": "arts",
  "greek-myth": "myth",
  "norse-myth": "myth",
  gods: "myth",
  "gods-and-goddesses": "myth",
};

const GROUPED_FROM = 45; // 2026-12-03

type Plan = [string, string, string];
const plan: Plan[] = []; // plan[i] is day GROUPED_FROM + i
const bags: Record<1 | 2 | 3, string[]> = { 1: [], 2: [], 3: [] };
const lastDug = new Map<string, number>();

// A fresh shuffled cycle of a level's pool. Prompts dug in the last half cycle go
// to the back, so a prompt can't come straight back across a cycle boundary.
function refill(level: 1 | 2 | 3, day: number) {
  const a = order(pool(level, day), level, day);
  const recent = (s: string) => (lastDug.get(s) ?? -Infinity) >= day - Math.floor(a.length / 2);
  bags[level] = [...a.filter((s) => !recent(s)), ...a.filter(recent)];
}

// Works day by day from GROUPED_FROM. Level 3 picks first (smallest pool), then 2, then 1.
// Each level still digs its whole pool once per cycle; when everything left in a
// cycle clashes with the day's other groups, it borrows the least recently dug
// prompt that doesn't, and that prompt keeps its place in the cycle.
function grouped(day: number): Plan {
  // the days just before count as recent too
  if (!plan.length) for (let d = GROUPED_FROM - 20; d < GROUPED_FROM; d++) for (const l of [1, 2, 3] as const) lastDug.set(slugFor(d, l), d);
  while (plan.length <= day - GROUPED_FROM) {
    const d = GROUPED_FROM + plan.length;
    if (d === GROUPED_FROM || RESETS.includes(d)) bags[1] = bags[2] = bags[3] = [];
    const used = new Set<string>();
    const pick = ["", "", ""] as Plan;
    for (const level of [3, 2, 1] as const) {
      if (!bags[level].length) refill(level, d);
      const bag = bags[level];
      const fits = (s: string) => !used.has(GROUP[s]);
      let i = bag.findIndex((s) => fits(s) && lastDug.get(s) !== d - 1);
      if (i < 0) i = bag.findIndex(fits);
      let slug: string;
      if (i >= 0) slug = bag.splice(i, 1)[0];
      else {
        const spare = pool(level, d)
          .filter((s) => fits(s) && lastDug.get(s) !== d - 1)
          .sort((a, b) => (lastDug.get(a) ?? 0) - (lastDug.get(b) ?? 0));
        slug = spare[0] ?? bag.shift()!;
      }
      used.add(GROUP[slug]);
      lastDug.set(slug, d);
      pick[level - 1] = slug;
    }
    plan.push(pick);
  }
  return plan[day - GROUPED_FROM];
}

function compute(day: number, level: 1 | 2 | 3): string {
  const pin = PINNED[day]?.[level];
  if (pin) return pin;
  if (day >= GROUPED_FROM) return grouped(day)[level - 1];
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

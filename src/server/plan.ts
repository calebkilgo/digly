import "server-only";
import type { DigEngine } from "@/game/engine/engine";
import { GROUP, poolOn } from "@/game/data/rotation";
import { SEEDS } from "@/game/data/seeds";
import { parseAnswerBlock } from "@/game/rules/answerIndex";
import { dayStart } from "@/game/rules/schedule";
import { GameError } from "@/game/service/types";

// Picking the next few days' prompts, from the Discord post or the admin
// Schedule tab. A pick replaces the rotation for that one day only.

export const PLAN_DAYS = 3; // how many days ahead can be changed
export const LOCK_MS = 15 * 60_000; // picks close this long before a day opens
const SPACING = 5; // a pick can't be a prompt dug within this many days at that level

type Level = 1 | 2 | 3;

export interface PlanSlot {
  level: Level;
  slug: string;
  title: string;
  group: string;
  samples: string[]; // a few of the easiest answers, to judge the prompt by
  picked: boolean; // differs from the rotation
  options: { slug: string; title: string; group: string }[]; // what it can be changed to, the current pick first
}

export interface PlanDay {
  day: number;
  opensAt: number;
  locked: boolean;
  slots: PlanSlot[];
}

const seedOf = (slug: string) => SEEDS.find((s) => s.slug === slug);

function samples(slug: string) {
  const seed = seedOf(slug);
  if (!seed) return [];
  return parseAnswerBlock(seed.answers, slug)
    .filter((a) => !a.deep)
    .sort((a, b) => a.curated - b.curated)
    .slice(0, 3)
    .map((a) => a.canonical);
}

export function locked(engine: DigEngine, day: number) {
  return engine.clock() >= dayStart(day) - LOCK_MS;
}

// Prompts that can take a slot: right level that day, a different group from the
// day's other two, and not dug at that level within SPACING days either side.
function options(engine: DigEngine, day: number, level: Level) {
  const others = new Set(([1, 2, 3] as Level[]).filter((l) => l !== level).map((l) => GROUP[engine.slugOn(day, l)]));
  const near = new Set<string>();
  for (let d = day - SPACING; d <= day + SPACING; d++) if (d !== day && d >= 1) near.add(engine.slugOn(d, level));
  const current = engine.slugOn(day, level);
  const ok = poolOn(level, day).filter((s) => s === current || (!others.has(GROUP[s]) && !near.has(s)));
  return [current, ...ok.filter((s) => s !== current).sort((a, b) => seedOf(a)!.title.localeCompare(seedOf(b)!.title))]
    .slice(0, 25)
    .map((s) => ({ slug: s, title: seedOf(s)?.title ?? s, group: GROUP[s] ?? "" }));
}

export async function planDay(engine: DigEngine, day: number): Promise<PlanDay> {
  await engine.loadPlan();
  return {
    day,
    opensAt: dayStart(day),
    locked: locked(engine, day),
    slots: ([1, 2, 3] as Level[]).map((level) => {
      const slug = engine.slugOn(day, level);
      return {
        level,
        slug,
        title: seedOf(slug)?.title ?? slug,
        group: GROUP[slug] ?? "",
        samples: samples(slug),
        picked: engine.rotationSlug(day, level) !== slug,
        options: options(engine, day, level),
      };
    }),
  };
}

export async function upcoming(engine: DigEngine): Promise<PlanDay[]> {
  const today = engine.today();
  return Promise.all(Array.from({ length: PLAN_DAYS }, (_, i) => planDay(engine, today + 1 + i)));
}

export async function pick(engine: DigEngine, actor: string, day: number, level: number, slug: string): Promise<PlanDay> {
  const today = engine.today();
  if (!Number.isInteger(day) || day <= today || day > today + PLAN_DAYS) throw new GameError("bad_request", `Only the next ${PLAN_DAYS} days can be changed.`);
  if (level !== 1 && level !== 2 && level !== 3) throw new GameError("bad_request", "Bad level");
  await engine.loadPlan(true);
  if (locked(engine, day)) throw new GameError("locked", "That dig opens in under 15 minutes, so it's locked.");
  if (!options(engine, day, level).some((o) => o.slug === slug)) throw new GameError("bad_request", "That prompt can't go there (same group as another that day, or dug too close to it).");
  await engine.storeRef().putPlanOverride({ day, level, slug, actor, at: engine.clock() });
  await engine.loadPlan(true);
  return planDay(engine, day);
}

import "server-only";
import type { DigEngine } from "@/game/engine/engine";
import { GROUP, poolOn } from "@/game/data/rotation";
import { SEEDS, topicOfSeed } from "@/game/data/seeds";
import { VAULT_CHALLENGES, vaultGameOf } from "@/game/data/vault";
import { VAULT_GAMES } from "@/game/data/vault.generated";
import { parseAnswerBlock } from "@/game/rules/answerIndex";
import { dayStart } from "@/game/rules/schedule";
import { GameError } from "@/game/service/types";

// Picking the next few days' prompts, from the Discord post or the admin
// Schedule tab. A pick replaces the rotation for that one day only.

export const PLAN_DAYS = 3; // how many days ahead can be changed
export const LOCK_MS = 15 * 60_000; // picks close this long before a day opens
const SPACING = 3; // a pick can't be a prompt dug within this many days, at any level

type Level = 1 | 2 | 3;

export interface PlanOption {
  slug: string;
  title: string;
  group: string;
  from: string; // "Level 2" for a daily prompt, "Bonus game 4" for a Vault one
  answers: number;
}

export interface PlanSlot {
  level: Level;
  slug: string;
  title: string;
  group: string;
  from: string;
  answers: number;
  samples: string[]; // a few of the easiest answers, to judge the prompt by
  picked: boolean; // differs from the rotation
  options: PlanOption[]; // what it can be changed to, the current pick first
}

export interface PlanDay {
  day: number;
  opensAt: number;
  locked: boolean;
  slots: PlanSlot[];
}

const seedOf = (slug: string) => SEEDS.find((s) => s.slug === slug) ?? VAULT_CHALLENGES.find((s) => s.slug === slug);

// Groups for the bonus game prompts, so they can stand in for a daily one.
const BONUS_GROUP: Record<string, string> = {
  trees: "plants",
  "freshwater-fish": "animals",
  "farm-animals": "animals",
  "mythical-creatures": "myth",
  empires: "history",
  "world-war-battles": "history",
  "lost-countries": "history",
  "roman-countries": "history",
  "canadian-places": "world",
  "caribbean-islands": "world",
  "units-of-measurement": "science",
  spacecraft: "science",
  surgeries: "science",
  "weather-events": "science",
  "potato-dishes": "food",
  "burger-chains": "food",
  "breakfast-cereals": "food",
  "chess-terms": "sports",
  "casino-games": "sports",
  "sports-fouls": "sports",
  superheroes: "pop",
  "harry-potter": "pop",
  "classic-cartoons": "pop",
  "games-2010s": "pop",
  "nintendo-games": "pop",
  "tech-companies": "business",
  "sp500-companies": "business",
  "luxury-brands": "things",
  "camping-gear": "things",
  "courtroom-terms": "words",
};
export function groupOf(slug: string) {
  const seed = seedOf(slug);
  return GROUP[slug] ?? BONUS_GROUP[slug] ?? (seed ? topicOfSeed(seed) : "");
}

function describe(slug: string, day: number): PlanOption {
  const seed = seedOf(slug);
  const game = vaultGameOf(slug);
  const lvl = ([1, 2, 3] as Level[]).find((l) => poolOn(l, day).includes(slug)) ?? seed?.level;
  return {
    slug,
    title: seed?.title ?? slug,
    group: groupOf(slug),
    from: game !== null ? `Bonus game ${game}` : `Level ${lvl}`,
    answers: seed ? parseAnswerBlock(seed.answers, slug).length : 0,
  };
}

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

// Prompts that can take a slot: any daily prompt (its own level first, then the
// others), then the bonus game prompts. Each must be in a different group from
// the day's other two and not dug within SPACING days at any level.
function options(engine: DigEngine, day: number, level: Level) {
  const current = engine.slugOn(day, level);
  const others = ([1, 2, 3] as Level[]).filter((l) => l !== level).map((l) => engine.slugOn(day, l));
  const taken = new Set(others.map(groupOf));
  const near = new Set<string>(others);
  for (let d = day - SPACING; d <= day + SPACING; d++) if (d !== day && d >= 1) for (const l of [1, 2, 3] as Level[]) near.add(engine.slugOn(d, l));
  const fits = (s: string) => s !== current && !taken.has(groupOf(s)) && !near.has(s);
  const byTitle = (a: string, b: string) => (seedOf(a)?.title ?? a).localeCompare(seedOf(b)?.title ?? b);
  const own = poolOn(level, day).filter(fits).sort(byTitle);
  const rest = ([1, 2, 3] as Level[]).filter((l) => l !== level).flatMap((l) => poolOn(l, day)).filter(fits).sort(byTitle);
  // bonus prompts start at a different game each day, so all of them get a turn in the list
  const all = VAULT_GAMES.flatMap((g) => g.slugs).filter(fits);
  const bonus = [...all.slice((day * 7) % Math.max(1, all.length)), ...all.slice(0, (day * 7) % Math.max(1, all.length))];
  // daily prompts take up to 16 places, bonus prompts fill the rest of Discord's 25
  const daily = [...own, ...rest].slice(0, 16);
  return [current, ...daily, ...bonus].slice(0, 25).map((s) => describe(s, day));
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
        ...describe(slug, day),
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

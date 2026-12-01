// Vault games: fixed games of three prompts each, built from data/vault by
// scripts/build_vault.py. Server only (answers live in the generated file).

import type { ChallengeSeed, Theme } from "./seeds";
import { isTopic } from "./topics";
import { VAULT_GAMES, VAULT_SEEDS } from "./vault.generated";

export interface VaultGame {
  n: number;
  slugs: string[]; // level 1, 2, 3
  retired?: string[]; // prompts this game used to have, so old results still load
}

export interface VaultSeed {
  slug: string;
  title: string; // the prompt players see
  prompt: string; // the full sentence shown while digging
  level: 1 | 2 | 3;
  domain: string;
  noun: string;
  rules: string[];
  answers: string;
}

const THEME: Record<string, Theme> = {
  geography: "geography",
  nature: "biology",
  science: "science",
  food: "food",
  "sports and games": "sports",
};

export const VAULT_CHALLENGES: ChallengeSeed[] = VAULT_SEEDS.map((v) => ({
  slug: v.slug,
  title: v.title,
  level: v.level,
  theme: THEME[v.domain] ?? "culture",
  topic: isTopic(v.domain) ? v.domain : undefined,
  prompt: v.prompt,
  noun: v.noun,
  rules: v.rules,
  scoringVersion: 1,
  answers: v.answers,
}));

// Which Vault game a prompt belongs to, or null for a daily prompt.
const GAME_OF = new Map(VAULT_GAMES.flatMap((g) => [...g.slugs, ...(g.retired ?? [])].map((s) => [s, g.n] as const)));
export function vaultGameOf(slug: string): number | null {
  return GAME_OF.get(slug) ?? null;
}

export function vaultSlug(game: number, level: 1 | 2 | 3): string | null {
  return VAULT_GAMES.find((g) => g.n === game)?.slugs[level - 1] ?? null;
}

import { it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { SEEDS, topicOfSeed } from "../src/game/data/seeds";
import { VAULT_CHALLENGES, vaultGameOf } from "../src/game/data/vault";
import { parseAnswerBlock } from "../src/game/rules/answerIndex";
import { liveRarity } from "../src/game/rules/rarity";

// DIGLY_EXPORT=1 npx vitest run tests/export-prompts.test.ts
// Writes every prompt, its rules and its answers with tiers to data/audit/prompts.json
// for scripts/audit. Does nothing in a normal test run.
it.skipIf(!process.env.DIGLY_EXPORT)("exports prompts for the audit", () => {
  const all = [...SEEDS.map((s) => ({ s, where: s.retired || s.retiredFrom ? "retired" : "daily" })), ...VAULT_CHALLENGES.map((s) => ({ s, where: `vault ${vaultGameOf(s.slug)}` }))];
  const out = all.map(({ s, where }) => {
    const recs = parseAnswerBlock(s.answers, s.slug);
    const live = liveRarity(recs, null);
    return {
      slug: s.slug,
      title: s.title,
      prompt: s.prompt,
      level: s.level,
      where,
      topic: topicOfSeed(s),
      rules: s.rules ?? [],
      answers: recs.map((r) => ({ name: r.canonical, aliases: r.aliases, curated: r.curated, rarity: live.get(r.id)!.rarity, tier: live.get(r.id)!.tier, deep: !!r.deep })),
    };
  });
  mkdirSync("data/audit", { recursive: true });
  writeFileSync("data/audit/prompts.json", JSON.stringify(out));
});

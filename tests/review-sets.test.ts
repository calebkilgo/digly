import { describe, expect, test } from "vitest";
import { REVIEW } from "@/game/data/review";
import { SEEDS } from "@/game/data/seeds";
import { VAULT_CHALLENGES } from "@/game/data/vault";
import { AnswerIndex, answerKey, applyAnswerEdits, parseAnswerBlock } from "@/game/rules/answerIndex";
import { retierBlock, toOps } from "@/server/review";

// Every audit proposal has to apply cleanly to the list it was written for.
const seedOf = (slug: string) => SEEDS.find((s) => s.slug === slug) ?? VAULT_CHALLENGES.find((s) => s.slug === slug);
const keysOf = (block: string) =>
  new Set(
    block
      .split("\n")
      .map((l) => l.trim().match(/^([^#|=][^|=]*?)\s*(?:\||=)/)?.[1])
      .filter((n): n is string => !!n)
      .map(answerKey),
  );

describe.each(Object.values(REVIEW))("review set $slug", (set) => {
  const seed = seedOf(set.slug)!;

  test("applies cleanly with every change approved", () => {
    expect(seed).toBeTruthy();
    let block = seed.answers;
    for (const c of set.changes) {
      const have = keysOf(block);
      for (const e of c.edits) if (e.action === "remove") expect(have.has(answerKey(e.name)), `${c.id} removes ${e.name}`).toBe(true);
      if (c.edits.length) block = applyAnswerEdits(block, toOps(c.edits));
      if (c.retier) {
        const after = keysOf(block);
        for (const n of [...c.retier.core, c.retier.platinum]) expect(after.has(answerKey(n)), `${c.id} core ${n}`).toBe(true);
        block = retierBlock(block, c.retier.core, c.retier.platinum);
      }
    }
    // throws on a duplicate answer or an alias that points at two answers
    const never = set.changes.flatMap((c) => c.reject ?? []);
    const recs = parseAnswerBlock(block, set.slug);
    const index = new AnswerIndex(recs, never);
    // a never word can't be a real answer
    const plain = new AnswerIndex(recs);
    expect(never.filter((w) => plain.lookup(w)?.kind === "exact" || plain.lookup(w)?.kind === "alias")).toEqual([]);
    const missed = set.tests.accept.filter((t) => !index.lookup(t));
    const wrong = set.tests.reject.filter((t) => index.lookup(t)).map((t) => `${t} -> ${index.lookup(t)!.answer.canonical}`);
    expect(missed).toEqual([]);
    expect(wrong).toEqual([]);
  });

  test("each change applies on its own", () => {
    for (const c of set.changes) {
      if (!c.edits.length) continue;
      const block = applyAnswerEdits(seed.answers, toOps(c.edits));
      expect(() => new AnswerIndex(parseAnswerBlock(block, set.slug)), c.id).not.toThrow();
    }
  });
});

test("never words block corrections but not real answers", () => {
  const recs = parseAnswerBlock("Dragon Fruit | pitaya = 40\nPotato Bread = 30\nApple = 1", "t");
  expect(new AnswerIndex(recs).lookup("potato")?.answer.canonical).toBeDefined();
  const index = new AnswerIndex(recs, ["potato", "apple"]);
  expect(index.lookup("potato")).toBeNull();
  expect(index.lookup("the potato")).toBeNull();
  expect(index.lookup("apple")?.answer.canonical).toBe("Apple");
  expect(index.lookup("pitaya")?.answer.canonical).toBe("Dragon Fruit");
});

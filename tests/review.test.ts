import { beforeEach, describe, expect, it } from "vitest";
import { DigEngine } from "../src/game/engine/engine";
import { MemoryStore } from "../src/game/engine/memoryStore";
import { REVIEW } from "../src/game/data/review";
import { dayStart } from "../src/game/rules/schedule";
import { decide, installPreview, previewSlug, publish, reviewOverview, reviewSet, tryAnswers } from "../src/server/review";

const DAY = 40;
let clock = dayStart(DAY) + 3_600_000;
let store: MemoryStore;
let eng: DigEngine;
let ids = 0;

beforeEach(() => {
  clock = dayStart(DAY) + 3_600_000;
  store = new MemoryStore();
  eng = new DigEngine(store, { now: () => clock, newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}` });
  installPreview(eng);
  REVIEW.fruits = {
    slug: "fruits",
    title: "Fruits",
    audited: "2026-11-19",
    summary: "test",
    findings: [],
    tests: { accept: ["apple"], reject: ["tomato"] },
    changes: [
      { id: "fruits-1", kind: "remove", title: "Tomato out", why: "vegetable here", check: "rules", sources: [], edits: [{ action: "remove", name: "Tomato" }] },
      { id: "fruits-2", kind: "rename", title: "Mandarine to Mandarin", why: "typo", check: "spelling", sources: [], safe: true, edits: [{ action: "add", name: "Mandarin", aliases: ["mandarine"], rating: 30, replaces: "mandarine" }] },
      { id: "fruits-3", kind: "deep", title: "Salak to the tail", why: "obscure", check: "tiers", sources: [], edits: [{ action: "add", name: "Salak", aliases: ["snake fruit"], deep: true }] },
      { id: "fruits-4", kind: "rule", title: "Say tomatoes don't count", why: "clarity", check: "rules", sources: [], edits: [], rule: { before: [], after: ["Tomatoes count as vegetables here."] } },
    ],
  };
});

const has = async (name: string) => (await eng.liveBlock("fruits")).split("\n").some((l) => l.startsWith(`${name} `) || l.startsWith(`${name}=`));

describe("scheduled answer edits", () => {
  it("an edit with a start day waits for that day", async () => {
    await eng.editAnswer("boss", "fruits", { action: "remove", name: "Tomato", from: DAY + 1 });
    expect(await has("Tomato")).toBe(true);
    clock = dayStart(DAY + 1) + 60_000;
    expect(await has("Tomato")).toBe(false);
  });

  it("a deep-tail answer stays deep when edited", async () => {
    await eng.editAnswer("boss", "fruits", { action: "add", name: "Salak", aliases: ["snake fruit"], deep: true });
    expect((await eng.liveBlock("fruits")).includes("Salak | snake fruit = deep")).toBe(true);
    await eng.editAnswer("boss", "fruits", { action: "add", name: "Salak", aliases: ["snake fruit", "salacca"], rating: 90 });
    expect((await eng.liveBlock("fruits")).includes("Salak | snake fruit, salacca = deep")).toBe(true);
  });
});

describe("review", () => {
  it("tries answers against today's list and the proposed one", async () => {
    const r = await tryAnswers(eng, "fruits", ["tomato", "mandarin", "mandarine", "salak", "apple"]);
    const by = Object.fromEntries(r.map((x) => [x.text, x]));
    expect(by.tomato.now?.name).toBe("Tomato");
    expect(by.tomato.next).toBeNull();
    expect(by.mandarin.next?.name).toBe("Mandarin");
    expect(by.mandarine.next?.name).toBe("Mandarin");
    expect(by.salak.next?.deep).toBe(true);
    expect(by.apple.now?.name).toBe("Apple");
    expect(by.apple.next?.name).toBe("Apple");
  });

  it("a denied change drops out of the proposed list", async () => {
    await decide(eng, "boss", "fruits", ["fruits-1"], "denied");
    const [t] = await tryAnswers(eng, "fruits", ["tomato"]);
    expect(t.next?.name).toBe("Tomato");
    const set = await reviewSet(eng, "fruits");
    expect(set.changes.find((c) => c.id === "fruits-1")!.status).toBe("denied");
    expect((await reviewOverview(eng)).find((s) => s.slug === "fruits")).toMatchObject({ denied: 1, pending: 3 });
  });

  it("publishing starts approved changes tomorrow and leaves rules for the next update", async () => {
    await decide(eng, "boss", "fruits", ["fruits-1", "fruits-2", "fruits-4"], "approved");
    const out = await publish(eng, "boss", "fruits");
    expect(out.published).toEqual(["fruits-1", "fruits-2"]);
    expect(out.skipped.map((s) => s.id)).toEqual(["fruits-4"]);
    expect(out.from).toBe(DAY + 1);
    // today is untouched
    expect(await has("Tomato")).toBe(true);
    expect(await has("Mandarine")).toBe(true);
    clock = dayStart(DAY + 1) + 60_000;
    expect(await has("Tomato")).toBe(false);
    expect(await has("Mandarine")).toBe(false);
    expect(await has("Mandarin")).toBe(true);
    const set = await reviewSet(eng, "fruits");
    expect(set.changes.find((c) => c.id === "fruits-2")!.status).toBe("published");
    await expect(decide(eng, "boss", "fruits", ["fruits-2"], "denied")).rejects.toThrow(/already published/);
  });

  it("skips a change to an answer an admin edited live today", async () => {
    await eng.editAnswer("boss", "fruits", { action: "add", name: "Tomato", rating: 50 });
    await decide(eng, "boss", "fruits", ["fruits-1"], "approved");
    const out = await publish(eng, "boss", "fruits");
    expect(out.published).toEqual([]);
    expect(out.skipped[0].id).toBe("fruits-1");
  });

  it("plays a preview dig on the proposed list with the real prompt's stats", async () => {
    const st = await eng.start("boss", DAY, 1, "practice", { slug: previewSlug("fruits") });
    expect(st.challenge.title).toBe("Fruits");
    expect((await eng.submit("boss", st.attemptId, "tomato")).status).not.toBe("accepted");
    const hit = await eng.submit("boss", st.attemptId, "mandarine");
    expect(hit).toMatchObject({ status: "accepted", canonical: "Mandarin" });
    const r = await eng.finish("boss", st.attemptId);
    expect(r.accepted.map((a) => a.name)).toEqual(["Mandarin"]);
    // not a real game: stays out of history
    expect((await eng.history("boss")).practice).toEqual([]);
  });

  it("the preview follows decisions", async () => {
    await decide(eng, "boss", "fruits", ["fruits-1"], "denied");
    const st = await eng.start("boss", DAY, 1, "practice", { slug: previewSlug("fruits") });
    expect(await eng.submit("boss", st.attemptId, "tomato")).toMatchObject({ status: "accepted", canonical: "Tomato" });
  });

  it("close misses in a rule change stop counting in the preview and in Try it", async () => {
    REVIEW.fruits.changes.push({ id: "fruits-5", kind: "rule", title: "Close misses", why: "pitaya", check: "close misses", sources: [], edits: [], reject: ["pitayo"], rule: { before: ["Nuts and vegetables don't count."], after: ["Nuts don't count."] } });
    // previews are cached per server; a decision clears that cache
    await decide(eng, "boss", "fruits", ["fruits-5"], "pending");
    // without the never list "pitayo" reads as a typo for pitaya
    const before = await tryAnswers(eng, "fruits", ["pitayo"]);
    expect(before[0].now?.name).toBe("Dragon Fruit");
    expect(before[0].next).toBeNull();
    const st = await eng.start("boss", DAY, 1, "practice", { slug: previewSlug("fruits") });
    expect(st.challenge.rules).toContain("Nuts don't count.");
    expect(st.challenge.rules).not.toContain("Nuts and vegetables don't count.");
    expect((await eng.submit("boss", st.attemptId, "pitayo")).status).not.toBe("accepted");
    expect(await eng.submit("boss", st.attemptId, "pitaya")).toMatchObject({ status: "accepted", canonical: "Dragon Fruit" });
    await decide(eng, "boss", "fruits", ["fruits-5"], "denied");
    expect((await tryAnswers(eng, "fruits", ["pitayo"]))[0].next?.name).toBe("Dragon Fruit");
  });
});

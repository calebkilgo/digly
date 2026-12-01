import "server-only";
import { REVIEW, type ReviewChange, type ReviewEdit } from "@/game/data/review";
import { SEEDS, type ChallengeSeed } from "@/game/data/seeds";
import { VAULT_CHALLENGES } from "@/game/data/vault";
import type { DigEngine } from "@/game/engine/engine";
import type { ReviewDecision } from "@/game/engine/store";
import { AnswerIndex, answerKey, applyAnswerEdits, parseAnswerBlock } from "@/game/rules/answerIndex";
import { COMMON_WORDS } from "@/game/data/commonWords.generated";
import { liveRarity } from "@/game/rules/rarity";
import { pointsOf } from "@/game/rules/scoring";
import { GameError } from "@/game/service/types";

// The admin Review tab: proposed answer-list changes from the audit, approved
// or denied one by one, tried out against the current list, and published as
// answer edits that start on the next game day.

const PREVIEW = "preview:";
export const previewSlug = (slug: string) => `${PREVIEW}${slug}`;

const seedOf = (slug: string) => SEEDS.find((s) => s.slug === slug) ?? VAULT_CHALLENGES.find((s) => s.slug === slug);

export type ChangeStatus = "pending" | "approved" | "denied" | "published";

const statusOf = (d: ReviewDecision | undefined): ChangeStatus => (!d ? "pending" : d.publishedAt ? "published" : d.status);

// review edits in the shape applyAnswerEdits takes
export function toOps(edits: ReviewEdit[]) {
  const ops: { key: string; action: "add" | "remove"; name: string; aliases: string[]; rating: number; deep?: boolean }[] = [];
  for (const e of edits) {
    if (e.action === "add" && e.replaces && e.replaces !== answerKey(e.name)) ops.push({ key: e.replaces, action: "remove", name: e.replaces, aliases: [], rating: 50 });
    ops.push({ key: answerKey(e.name), action: e.action, name: e.name, aliases: e.aliases ?? [], rating: e.rating ?? 75, ...(e.deep ? { deep: true } : {}) });
  }
  return ops;
}

// Rewrites a list so only `core` sets the tiers (rated by its order, the
// Platinum at 100) and everything else is the deep tail.
export function retierBlock(block: string, core: string[], platinum: string) {
  const rank = new Map(core.map((n, i) => [answerKey(n), i]));
  const plat = answerKey(platinum);
  const n = Math.max(1, core.length);
  return block
    .split("\n")
    .map((line) => {
      const m = line.trim().match(/^([^#|=][^|=]*?)\s*(\|[^=]*)?=\s*(\S+)\s*$/);
      if (!m) return line;
      const k = answerKey(m[1]);
      const head = `${m[1].trim()}${m[2] ? ` ${m[2].trim()} ` : " "}`;
      if (k === plat) return `${head}= 100`;
      const r = rank.get(k);
      return r === undefined ? `${head}= deep` : `${head}= ${Math.max(1, Math.min(99, Math.round(1 + (r / n) * 97)))}`;
    })
    .join("\n");
}

// The list as it would be with every change that isn't denied: scheduled edits
// plus approved and waiting changes, in order.
async function proposedBlock(engine: DigEngine, slug: string, decisions: Map<string, ReviewDecision>) {
  const seed = seedOf(slug);
  const set = REVIEW[slug];
  if (!seed || !set) throw new GameError("not_found", "Nothing to review for that prompt");
  let block = applyAnswerEdits(seed.answers, await engine.allEdits(slug));
  for (const c of set.changes) {
    const st = statusOf(decisions.get(c.id));
    if (st === "denied" || st === "published") continue;
    // applied one change at a time so a later change can build on an earlier one
    if (c.edits.length) block = applyAnswerEdits(block, toOps(c.edits));
    if (c.retier) block = retierBlock(block, c.retier.core, c.retier.platinum);
  }
  return block;
}

// The prompt's rules and never-count words with every rule change that isn't denied.
function proposedRules(slug: string, decisions: Map<string, ReviewDecision>) {
  const seed = seedOf(slug)!;
  let rules = [...seed.rules];
  const reject = new Set(seed.reject ?? []);
  for (const c of REVIEW[slug]?.changes ?? []) {
    if (statusOf(decisions.get(c.id)) === "denied") continue;
    if (c.rule) {
      const at = rules.findIndex((r) => c.rule!.before.includes(r));
      const kept = rules.filter((r) => !c.rule!.before.includes(r));
      rules = at < 0 ? [...kept, ...c.rule.after] : [...kept.slice(0, at), ...c.rule.after, ...kept.slice(at)];
    }
    for (const w of c.reject ?? []) reject.add(w);
  }
  return { rules, reject: [...reject] };
}

async function decisionsFor(engine: DigEngine, slug: string) {
  return new Map((await engine.storeRef().listReviewDecisions(slug)).map((d) => [d.changeId, d]));
}

export async function reviewOverview(engine: DigEngine) {
  const all = await engine.storeRef().listReviewDecisions();
  const by = new Map(all.map((d) => [d.changeId, d]));
  return Object.values(REVIEW).map((set) => {
    const counts = { pending: 0, approved: 0, denied: 0, published: 0 };
    for (const c of set.changes) counts[statusOf(by.get(c.id))]++;
    return { slug: set.slug, title: set.title, audited: set.audited, level: seedOf(set.slug)?.level ?? null, total: set.changes.length, ...counts };
  });
}

export async function reviewSet(engine: DigEngine, slug: string) {
  const set = REVIEW[slug];
  if (!set) throw new GameError("not_found", "Nothing to review for that prompt");
  const decisions = await decisionsFor(engine, slug);
  const today = engine.today();
  // tier counts now and with the changes, so the ladder can be compared
  const stats = await engine.storeRef().answerStats(slug, today);
  const ladder = (block: string) => {
    const recs = parseAnswerBlock(block, slug);
    const live = liveRarity(recs, stats);
    const count: Record<string, number> = { copper: 0, gold: 0, diamond: 0, ruby: 0, deep: 0, platinum: 0 };
    let plat = "";
    const bronze: string[] = [];
    for (const r of recs) {
      const l = live.get(r.id)!;
      count[l.deep ? "deep" : l.tier]++;
      if (l.tier === "platinum") plat = r.canonical;
    }
    for (const r of [...recs].filter((r) => !r.deep).sort((a, b) => live.get(a.id)!.z - live.get(b.id)!.z).slice(0, 12)) bronze.push(r.canonical);
    return { total: recs.length, count, platinum: plat, easiest: bronze };
  };
  let after: ReturnType<typeof ladder> | null = null;
  let afterError: string | null = null;
  try {
    after = ladder(await proposedBlock(engine, slug, decisions));
  } catch (e) {
    afterError = e instanceof Error ? e.message : String(e);
  }
  return {
    ...set,
    level: seedOf(slug)?.level ?? null,
    changes: set.changes.map((c) => {
      const d = decisions.get(c.id);
      return { ...c, status: statusOf(d), note: d?.note ?? null, by: d?.actor ?? null };
    }),
    before: ladder(await engine.liveBlock(slug)),
    after,
    afterError,
  };
}

export async function decide(engine: DigEngine, actor: string, slug: string, changeIds: string[], status: "approved" | "denied" | "pending", note?: string) {
  const set = REVIEW[slug];
  if (!set) throw new GameError("not_found", "Nothing to review for that prompt");
  const store = engine.storeRef();
  const decisions = await decisionsFor(engine, slug);
  for (const id of changeIds) {
    if (!set.changes.some((c) => c.id === id)) throw new GameError("bad_request", `Unknown change ${id}`);
    const d = decisions.get(id);
    if (d?.publishedAt) throw new GameError("bad_request", "That change is already published. Undo it in Answers instead.");
    if (status === "pending") await store.deleteReviewDecision(id);
    else await store.putReviewDecision({ changeId: id, slug, status, note: note?.slice(0, 500) || null, actor, at: Date.now(), publishedAt: null });
  }
  previews.delete(slug);
  engine.forget(previewSlug(slug));
}

type Hit = { name: string; tier: string; deep: boolean; points: number; how: string } | null;

// Each typed answer against today's list and the proposed one.
export async function tryAnswers(engine: DigEngine, slug: string, texts: string[]) {
  const decisions = await decisionsFor(engine, slug);
  const stats = await engine.storeRef().answerStats(slug, engine.today());
  const build = (block: string, never?: string[]) => {
    const recs = parseAnswerBlock(block, slug);
    return { index: new AnswerIndex(recs, never, COMMON_WORDS), live: liveRarity(recs, stats) };
  };
  const now = build(await engine.liveBlock(slug), seedOf(slug)?.reject);
  const next = build(await proposedBlock(engine, slug, decisions), proposedRules(slug, decisions).reject);
  const look = (b: ReturnType<typeof build>, text: string): Hit => {
    const m = b.index.lookup(text);
    if (!m) return null;
    const l = b.live.get(m.answer.id)!;
    return { name: m.answer.canonical, tier: l.tier, deep: !!l.deep, points: pointsOf({ name: m.answer.canonical, rarity: l.rarity, tier: l.tier, deep: l.deep }), how: m.kind };
  };
  return texts.slice(0, 60).map((text) => ({ text, now: look(now, text), next: look(next, text) }));
}

// Approved changes become answer edits that start tomorrow. Rule changes wait
// for the next code update. A change touching an answer an admin already
// edited live is skipped, so today's list can't shift under players.
export async function publish(engine: DigEngine, actor: string, slug: string) {
  const set = REVIEW[slug];
  if (!set) throw new GameError("not_found", "Nothing to review for that prompt");
  const store = engine.storeRef();
  const decisions = await decisionsFor(engine, slug);
  const from = engine.today() + 1;
  const liveKeys = new Set((await engine.allEdits(slug)).filter((e) => (e.from ?? 0) <= engine.today()).map((e) => e.key));
  const done: string[] = [];
  const skipped: { id: string; why: string }[] = [];
  for (const c of set.changes) {
    const d = decisions.get(c.id);
    if (statusOf(d) !== "approved") continue;
    if (!c.edits.length) {
      skipped.push({ id: c.id, why: c.retier ? "A new core ships with the next update." : "Rule changes ship with the next update." });
      continue;
    }
    const keys = toOps(c.edits).map((o) => o.key);
    if (keys.some((k) => liveKeys.has(k))) {
      skipped.push({ id: c.id, why: "An admin already changed this answer today. Make the change in Answers instead." });
      continue;
    }
    try {
      // check the whole change against the list first, so it never half-applies
      const seed = seedOf(slug)!;
      new AnswerIndex(parseAnswerBlock(applyAnswerEdits(applyAnswerEdits(seed.answers, await engine.allEdits(slug)), toOps(c.edits)), slug));
      for (const e of c.edits) await engine.editAnswer(actor, slug, { ...e, from });
    } catch (e) {
      // stop here: later changes may depend on this one
      skipped.push({ id: c.id, why: e instanceof Error ? e.message : String(e) });
      break;
    }
    await store.putReviewDecision({ ...d!, publishedAt: Date.now() });
    done.push(c.id);
  }
  previews.delete(slug);
  engine.forget(previewSlug(slug));
  return { published: done, skipped, from };
}

// ---- preview digs ----------------------------------------------------------

const previews = new Map<string, { at: number; seed: ChallengeSeed }>();
const PREVIEW_TTL = 30_000;

export function installPreview(engine: DigEngine) {
  engine.resolveSeed = (slug) => (slug.startsWith(PREVIEW) ? previews.get(slug.slice(PREVIEW.length))?.seed : undefined);
  engine.prepareSeed = async (slug) => {
    if (!slug.startsWith(PREVIEW)) return;
    const base = slug.slice(PREVIEW.length);
    const hit = previews.get(base);
    if (hit && Date.now() - hit.at < PREVIEW_TTL) return;
    const seed = seedOf(base);
    if (!seed || !REVIEW[base]) return;
    const decisions = await decisionsFor(engine, base);
    const answers = await proposedBlock(engine, base, decisions);
    const { rules, reject } = proposedRules(base, decisions);
    const sig = (x?: ChallengeSeed) => x && JSON.stringify([x.answers, x.reject ?? []]);
    const next: ChallengeSeed = { ...seed, slug, idPrefix: base, answers, rules, reject, since: undefined, retired: undefined, retiredFrom: undefined };
    if (sig(hit?.seed) !== sig(next)) engine.forget(slug);
    previews.set(base, { at: Date.now(), seed: next });
  };
}

export type ReviewChangeView = ReviewChange & { status: ChangeStatus; note: string | null; by: string | null };

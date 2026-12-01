import { AnswerIndex, CORRECTED, answerKey, applyAnswerEdits, parseAnswerBlock, type AnswerRecord } from "../rules/answerIndex";
import { bestN, levelScore, type Scored } from "../rules/scoring";
import { liveRarity, type LiveRarity } from "../rules/rarity";
import { TYPO_MIN, buildQuickCheck, plainQuickMatch, type QuickCheck } from "../rules/quickCheck";
import { compact, normalize } from "../rules/normalize";
import { COMMON_WORDS } from "../data/commonWords.generated";
import { dayNumber, dayStart, formatChallengeNumber } from "../rules/schedule";
import { LEVELS } from "../rules/levels";
import { SEEDS, topicOfSeed, type ChallengeSeed } from "../data/seeds";
import { slugFor } from "../data/rotation";
import { vaultGameOpen, vaultOpen } from "../rules/plans";
import { VAULT_CHALLENGES, vaultGameOf, vaultSlug } from "../data/vault";
import { digTotal } from "../rules/levels";
import {
  GameError,
  type AttemptMode,
  type AttemptResult,
  type AttemptStart,
  type DayStatus,
  type LevelNo,
  type PublicChallenge,
  type SubmitResult,
  type FullAnswer,
  type BoardRow,
  type PlayerHistory,
  type PlayerTopic,
} from "../service/types";
import { digSlots } from "../service/slots";
import { StoreConflict, type AnswerEdit, type AttemptRow, type BoardTotal, type PromptBaseline, type Store } from "./store";

const MAX_SUBMISSIONS = 400; // anti-abuse cap per attempt
const MAX_LEN = 60;
// how long a server keeps its copy of the admin answer edits before checking again
const EDITS_TTL_MS = 30_000;
// Submissions travel over the network, so the server accepts a little past
// the clock. The client stops sending at zero on its own.
export const SERVER_GRACE_MS = 1500;

export function seedFor(day: number, level: LevelNo, seeds: ChallengeSeed[] = SEEDS): ChallengeSeed {
  const slug = slugFor(day, level);
  const seed = seeds.find((s) => s.slug === slug);
  if (seed) return seed;
  // custom seed sets in tests: fall back to walking their own pool
  const pool = seeds.filter((s) => s.level === level);
  return pool[(day - 1) % pool.length];
}

interface Indexed {
  eff: number; // how many edits were in effect when built (future-dated ones join day by day)
  index: AnswerIndex;
  byId: Map<string, AnswerRecord>;
  num: Map<string, number>; // answer id -> position, as used by QuickCheck
  nope?: string[]; // everyday words the browser's typo check would wrongly take (built on first use)
}

// Other spellings as the admin editor shows them, shared names marked "~".
const withShared = (a: AnswerRecord) => [...a.aliases, ...(a.shared ?? []).map((x) => `~${x}`)];

// Rarest first: the Platinum, then by z. Sorting by rating alone left lists
// with tied ratings in list order, so the obvious answers came up first.
function rarer(live: Map<string, LiveRarity>, a: AnswerRecord, b: AnswerRecord) {
  const x = live.get(a.id)!;
  const y = live.get(b.id)!;
  return Number(y.tier === "platinum") - Number(x.tier === "platinum") || y.z - x.z;
}

export class DigEngine {
  // prompt picks from the Discord post or the Schedule tab: "day:level" -> slug
  private planned: { at: number; map: Map<string, string> } | null = null;
  private indexes = new Map<string, Indexed>();
  private rarities = new Map<string, Map<string, LiveRarity>>();
  private edits = new Map<string, { at: number; sig: string; list: AnswerEdit[]; blocked: string[] }>();
  private editsLoading = new Map<string, Promise<void>>();
  // Attempts this server has seen. Everything but the finish fields is fixed
  // once a level starts, so a guess can skip reading the row again.
  private rows = new Map<string, AttemptRow>();
  // a finished day's board never changes
  private boards = new Map<number, BoardTotal[]>();
  private seq = 0;

  constructor(
    private store: Store,
    private opts: { now?: () => number; seeds?: ChallengeSeed[]; newId?: () => string } = {},
  ) {}

  private now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private newId() {
    if (this.opts.newId) return this.opts.newId();
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
    return `a${this.now().toString(36)}-${++this.seq}`;
  }

  private seeds() {
    return this.opts.seeds ?? SEEDS;
  }

  // Extra prompts the server knows about (the admin Review tab's preview lists).
  // prepareSeed loads one before it's needed; resolveSeed then returns it.
  resolveSeed?: (slug: string) => ChallengeSeed | undefined;
  prepareSeed?: (slug: string) => Promise<void>;

  // daily categories plus the Vault's own prompts
  private findSeed(slug: string) {
    return this.seeds().find((s) => s.slug === slug) ?? VAULT_CHALLENGES.find((s) => s.slug === slug) ?? this.resolveSeed?.(slug);
  }

  // drops what's cached for a prompt whose list changed outside the edits table
  forget(slug: string) {
    this.indexes.delete(slug);
    for (const k of [...this.rarities.keys()]) if (k.startsWith(`${slug}:`)) this.rarities.delete(k);
  }

  // every saved edit for a prompt, scheduled ones included
  async allEdits(slug: string) {
    await this.fresh(slug, true);
    return [...(this.edits.get(slug)?.list ?? [])];
  }

  // the prompt's list as players get it today, as text
  async liveBlock(slug: string) {
    const seed = this.findSeed(slug);
    if (!seed) throw new GameError("not_found", "Unknown category");
    await this.fresh(slug, true);
    return applyAnswerEdits(seed.answers, this.liveEdits(slug));
  }

  // edits in effect today; an approved review change waits for the next game day
  private liveEdits(slug: string) {
    const today = this.today();
    return (this.edits.get(slug)?.list ?? []).filter((e) => (e.from ?? 0) <= today);
  }

  private indexed(slug: string): Indexed {
    let x = this.indexes.get(slug);
    const edits = this.liveEdits(slug);
    if (x && x.eff !== edits.length) {
      // a scheduled edit took effect at midnight
      x = undefined;
      for (const k of [...this.rarities.keys()]) if (k.startsWith(`${slug}:`)) this.rarities.delete(k);
    }
    if (!x) {
      const seed = this.findSeed(slug);
      if (!seed) throw new GameError("not_found", `Unknown challenge ${slug}`);
      // close misses from the code plus spellings blocked in the admin panel
      const never = [...(seed.reject ?? []), ...(this.edits.get(slug)?.blocked ?? [])];
      let index: AnswerIndex;
      try {
        index = new AnswerIndex(parseAnswerBlock(applyAnswerEdits(seed.answers, edits), seed.idPrefix ?? slug), never, COMMON_WORDS);
      } catch (e) {
        // a bad edit shouldn't take the category down
        console.error("digly: answer edits failed, using the list in the code", e);
        index = new AnswerIndex(parseAnswerBlock(seed.answers, seed.idPrefix ?? slug), never, COMMON_WORDS);
      }
      x = { eff: edits.length, index, byId: new Map(index.answers.map((a) => [a.id, a])), num: new Map(index.answers.map((a, i) => [a.id, i])) };
      this.indexes.set(slug, x);
    }
    return x;
  }

  // Picks up answer list changes from the admin panel. Once a category is
  // loaded, a stale copy is used while the new one loads in the background, so
  // players never wait on it.
  private async fresh(slug: string, force = false) {
    if (this.prepareSeed) await this.prepareSeed(slug);
    const hit = this.edits.get(slug);
    if (!force && hit) {
      if (this.now() - hit.at >= EDITS_TTL_MS && !this.editsLoading.has(slug)) {
        const job = this.loadEdits(slug).finally(() => this.editsLoading.delete(slug));
        this.editsLoading.set(slug, job);
      }
      return;
    }
    await this.loadEdits(slug);
  }

  private async loadEdits(slug: string) {
    const hit = this.edits.get(slug);
    let list: AnswerEdit[];
    let blocked: string[];
    try {
      [list, blocked] = await Promise.all([this.store.listAnswerEdits(slug), this.store.listBlocked(slug)]);
    } catch (e) {
      console.error("digly: answer edits unavailable", e);
      list = hit?.list ?? [];
      blocked = hit?.blocked ?? [];
    }
    list.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
    blocked.sort();
    const sig = JSON.stringify([list.map((e) => [e.key, e.action, e.name, e.aliases, e.rating, e.from ?? 0, !!e.deep]), blocked]);
    if ((hit?.sig ?? "[[],[]]") !== sig) {
      this.indexes.delete(slug);
      for (const k of [...this.rarities.keys()]) if (k.startsWith(`${slug}:`)) this.rarities.delete(k);
    }
    this.edits.set(slug, { at: this.now(), sig, list, blocked });
  }

  // Rarity for a category as scored on a given day: built from ranked play on
  // earlier days only, so it never changes while that day is being played.
  async rarity(slug: string, day: number): Promise<Map<string, LiveRarity>> {
    await this.fresh(slug);
    const key = `${slug}:${day}`;
    const hit = this.rarities.get(key);
    if (hit) return hit;
    const { index } = this.indexed(slug);
    let map: Map<string, LiveRarity>;
    try {
      map = liveRarity(index.answers, await this.store.answerStats(this.findSeed(slug)?.idPrefix ?? slug, day));
    } catch (e) {
      console.error("digly: answer stats failed, using estimates", e);
      return liveRarity(index.answers, null);
    }
    // the day before can still be finishing its last attempts just after midnight
    if (this.now() > dayStart(day) + 3 * 60_000) {
      if (this.rarities.size > 500) this.rarities.clear();
      this.rarities.set(key, map);
    }
    return map;
  }

  storeRef() {
    return this.store;
  }

  today() {
    return dayNumber(this.now());
  }

  // Picks change only for days that haven't opened (they lock 15 minutes early),
  // so a minute-old copy is never out of date for a day being played.
  async loadPlan(force = false) {
    if (!force && this.planned && this.now() - this.planned.at < 60_000) return;
    const list = await this.store.listPlanOverrides();
    this.planned = { at: this.now(), map: new Map(list.map((o) => [`${o.day}:${o.level}`, o.slug])) };
  }

  clock() {
    return this.now();
  }

  // What the rotation alone would dig, ignoring picks.
  rotationSlug(day: number, level: LevelNo) {
    return seedFor(day, level, this.seeds()).slug;
  }

  // The prompt dug on a day at a level: a pick if one was made, else the rotation.
  // Call loadPlan() first.
  slugOn(day: number, level: LevelNo): string {
    const pick = this.planned?.map.get(`${day}:${level}`);
    return pick && this.findSeed(pick) ? pick : seedFor(day, level, this.seeds()).slug;
  }

  challenge(day: number, level: LevelNo, slug?: string): PublicChallenge {
    const seed = (slug && this.findSeed(slug)) || this.findSeed(this.slugOn(day, level))!;
    const info = LEVELS[level - 1];
    return {
      id: `${day}:${level}:${seed.slug}`,
      day,
      level,
      multiplier: info.mult,
      levelName: info.name,
      scored: info.scored,
      seconds: info.seconds,
      theme: seed.theme,
      number: formatChallengeNumber(day),
      title: seed.title,
      prompt: seed.prompt,
      noun: seed.noun,
      rules: seed.rules,
      opensAt: dayStart(day),
      closesAt: dayStart(day + 1),
      scoringVersion: seed.scoringVersion,
    };
  }

  private checkDay(day: number) {
    if (!Number.isInteger(day) || day < 1) throw new GameError("bad_request", "Bad day");
    if (day > this.today()) throw new GameError("not_open", "That dig hasn't opened yet");
  }

  private expired(row: AttemptRow, now = this.now()) {
    return now > row.expiresAt + SERVER_GRACE_MS;
  }

  private remember(row: AttemptRow) {
    if (this.rows.size >= 20_000) {
      const old = this.now() - 10 * 60_000;
      for (const [id, r] of this.rows) if (r.expiresAt < old) this.rows.delete(id);
      if (this.rows.size >= 20_000) this.rows.clear();
    }
    this.rows.set(row.id, row);
    return row;
  }

  // Ranked attempts for a day, with any that ran out of time closed off.
  private async rankedRows(playerId: string, day: number) {
    const rows = await this.store.listAttempts(playerId, day, "ranked");
    const out = await Promise.all(rows.map(async (r) => (r.finishedAt === null && this.expired(r) ? (await this.close(r)).row : r)));
    return out.sort((a, b) => a.level - b.level);
  }

  async status(playerId: string, day: number): Promise<DayStatus> {
    this.checkDay(day);
    const rows = await this.rankedRows(playerId, day);
    const done = rows.filter((r) => r.finishedAt !== null);
    // every finished level's answers and misses in two trips, not two each
    const ids = done.map((r) => r.id);
    const [answers, rejects] = done.length ? await Promise.all([this.store.listAnswersMany(ids), this.store.listRejectsMany(ids)]) : [new Map(), new Map()];
    const ranked = await Promise.all(done.map((r) => this.result(r, { ids: answers.get(r.id) ?? [], rejects: rejects.get(r.id) ?? [] })));
    const finished = new Set(done.map((r) => r.level));
    const next = ([1, 2, 3] as LevelNo[]).find((l) => !finished.has(l)) ?? null;
    return {
      dig: digSlots(day),
      serverNow: this.now(),
      ranked,
      // a dig only takes new ranked levels on its own day
      next: day === this.today() ? next : null,
      total: ranked.reduce((s, r) => s + r.points, 0),
    };
  }

  // `slug` picks a specific category (the admin demo dig). The caller checks
  // the player is allowed; here it's only ever an unranked practice run.
  // `vault`: a Vault game number; its prompts replace the day's categories.
  // `unlimited`: the player owns Digly Unlimited (the route looks it up).
  async start(
    playerId: string,
    day: number,
    level: LevelNo,
    mode: AttemptMode,
    opts: { slug?: string; vault?: number; unlimited?: boolean } = {},
  ): Promise<AttemptStart> {
    const { vault, unlimited = false } = opts;
    let { slug } = opts;
    if (![1, 2, 3].includes(level)) throw new GameError("bad_request", "Bad level");
    if (mode !== "ranked" && mode !== "practice") throw new GameError("bad_request", "Bad mode");
    this.checkDay(day);
    await this.store.ensurePlayer(playerId);
    const now = this.now();
    if (vault !== undefined) {
      const vs = Number.isInteger(vault) && [1, 2, 3].includes(level) ? vaultSlug(vault, level) : null;
      if (mode !== "practice" || !vs || slug !== undefined) throw new GameError("bad_request", "Bad Vault game");
      if (day !== this.today()) throw new GameError("bad_request", "Vault games are played on today's date");
      if (!vaultGameOpen(vault, unlimited)) throw new GameError("locked", "Digly Unlimited opens every Vault game.");
      slug = vs;
    } else if (slug !== undefined) {
      if (this.prepareSeed) await this.prepareSeed(slug);
      const seed = this.findSeed(slug);
      // a preview list can be dug at any level, so the admin doesn't have to dig down to it
      if (mode !== "practice" || !seed || (seed.level !== level && seed.moveTo?.level !== level && !slug.startsWith("preview:"))) throw new GameError("bad_request", "Bad demo category");
    }
    if (slug === undefined) await this.loadPlan();
    const ch = this.challenge(day, level, slug);
    const seconds = LEVELS[level - 1].seconds;

    if (mode === "ranked") {
      if (day !== this.today()) throw new GameError("locked", "Ranked digs are for today only");
      const rows = await this.rankedRows(playerId, day);
      const mine = rows.find((r) => r.level === level);
      if (mine) {
        if (mine.finishedAt !== null) throw new GameError("already_played", "You already dug this level today");
        // closed the tab mid-level: pick up where the clock is
        return this.startPayload(mine, this.challenge(day, level, mine.slug), now);
      }
      for (let l = 1; l < level; l++) {
        if (!rows.some((r) => r.level === l && r.finishedAt !== null)) throw new GameError("locked", `Finish level ${l} first`);
      }
    } else if (slug === undefined) {
      // replaying a past day's categories (the old Vault)
      if (!vaultOpen(day, this.today(), unlimited)) throw new GameError("locked", "Digly Unlimited opens every past dig.");
      const ranked = day === this.today() ? await this.rankedRows(playerId, day) : [];
      const doneToday = ranked.filter((r) => r.finishedAt !== null).length === 3;
      if (day === this.today() && !doneToday) throw new GameError("locked", "Practice opens after the day's ranked dig");
    }

    const row: AttemptRow = {
      id: this.newId(),
      playerId,
      day,
      level,
      mode,
      slug: slug ?? this.slugOn(day, level),
      startedAt: now,
      expiresAt: now + seconds * 1000,
      finishedAt: null,
      score: null,
      points: null,
      uniqueCount: 0,
      submissions: 0,
    };
    try {
      await this.store.insertAttempt(row);
    } catch (e) {
      if (e instanceof StoreConflict) {
        // two tabs raced to start; hand back whichever got in
        const again = (await this.store.listAttempts(playerId, day, "ranked")).find((r) => r.level === level);
        if (again && again.finishedAt === null && !this.expired(again)) return this.startPayload(again, ch, now);
        throw new GameError("already_played", "You already dug this level today");
      }
      throw e;
    }
    // brand new, so nothing found yet
    return this.startPayload(row, ch, now, []);
  }

  private quickCheck(row: AttemptRow): QuickCheck {
    const x = this.indexed(row.slug);
    const forms = x.index.answers.map((a) => [a.normalized, ...a.aliases]);
    // Everyday words the browser's one-letter typo check would count but the
    // server won't ("driver" for Drever), so they don't flash as a find.
    // Worked out once per list by running the browser's own check.
    if (!x.nope) {
      const browser = plainQuickMatch(forms);
      x.nope = [];
      for (const w of COMMON_WORDS) {
        if (w.length < TYPO_MIN) continue;
        const hit = browser(w);
        if (!hit?.corrected) continue;
        const m = x.index.lookup(w);
        if (!m || m.alternatives || x.num.get(m.answer.id) !== hit.num) x.nope.push(compact(normalize(w)));
      }
    }
    return buildQuickCheck(row.id, forms, x.nope);
  }

  private async startPayload(row: AttemptRow, ch: PublicChallenge, now: number, known?: string[]): Promise<AttemptStart> {
    this.remember(row);
    await this.fresh(row.slug);
    const { byId, num } = this.indexed(row.slug);
    const ids = known ?? (await this.store.listAnswers(row.id));
    return {
      check: this.quickCheck(row),
      found: ids.map((id) => num.get(id) ?? -1),
      attemptId: row.id,
      challenge: ch,
      mode: row.mode,
      startedAt: row.startedAt,
      expiresAt: row.expiresAt,
      serverNow: now,
      accepted: ids.map((id) => byId.get(id)?.canonical ?? id),
    };
  }

  // Always reads the row, for anything that depends on whether it's finished.
  private async own(playerId: string, attemptId: string) {
    const row = typeof attemptId === "string" && attemptId ? await this.store.getAttempt(attemptId) : null;
    if (!row) throw new GameError("not_found", "Unknown attempt");
    if (row.playerId !== playerId) throw new GameError("forbidden", "Not your attempt");
    return this.remember(row);
  }

  async submit(playerId: string, attemptId: string, text: string): Promise<SubmitResult> {
    // Runs in the background behind the browser's instant check: one trip when
    // this server already knows the attempt. The database re-checks that it's
    // still open and theirs, so a stale copy can't let a late guess in.
    const known = typeof attemptId === "string" ? this.rows.get(attemptId) : undefined;
    if (known && known.playerId !== playerId) throw new GameError("forbidden", "Not your attempt");
    const row = known ?? (await this.own(playerId, attemptId));
    if (row.finishedAt !== null || this.expired(row)) return { status: "expired" };
    const trimmed = String(text ?? "").trim().slice(0, MAX_LEN);
    if (!trimmed) return { status: "empty" };

    await this.fresh(row.slug);
    const { index, num } = this.indexed(row.slug);
    let match = index.lookup(trimmed);
    // a name two answers share ("adams"): credit the one not found yet
    if (match?.alternatives) {
      const have = new Set(await this.store.listAnswers(row.id));
      match = { ...match, answer: match.alternatives.find((a) => !have.has(a.id)) ?? match.alternatives[0] };
    }
    const out = await this.store.submitGuess({
      attemptId: row.id,
      playerId,
      now: this.now(),
      graceMs: SERVER_GRACE_MS,
      max: MAX_SUBMISSIONS,
      answerId: match?.answer.id ?? null,
      text: trimmed,
    });
    if (out === "closed") {
      this.rows.delete(row.id);
      return { status: "expired" };
    }
    if (!match || out === "capped" || out === "rejected") return { status: "rejected" };
    const corrected = CORRECTED.includes(match.kind);
    if (corrected && out === "accepted") {
      // for the admin corrections list; a failure here never costs the player the find
      try {
        await this.store.logCorrection(row.slug, normalize(trimmed), match.answer.id, match.kind);
      } catch (e) {
        console.error("digly: couldn't log a correction", e);
      }
    }
    const n = num.get(match.answer.id);
    if (out === "duplicate") return { status: "duplicate", canonical: match.answer.canonical, num: n };
    return { status: "accepted", canonical: match.answer.canonical, num: n, corrected };
  }

  async finish(playerId: string, attemptId: string): Promise<AttemptResult> {
    // the row and both lists at once; the lists are only used once the row checks out
    const [row, ids, rejects] = await Promise.all([this.own(playerId, attemptId), this.store.listAnswers(attemptId), this.store.listRejects(attemptId)]);
    if (row.finishedAt !== null) return this.result(row, { ids, rejects });
    const closed = await this.close(row, ids);
    return this.result(closed.row, { ids: closed.ids, rejects });
  }

  // Scores and locks an attempt. Hands back the finished row and the answers it
  // was scored on, so callers don't read them again.
  private async close(row: AttemptRow, known?: string[]): Promise<{ row: AttemptRow; ids: string[] }> {
    await this.fresh(row.slug);
    const { byId } = this.indexed(row.slug);
    const [live, ids] = await Promise.all([this.rarity(row.slug, row.day), known ?? this.store.listAnswers(row.id)]);
    const accepted = ids.map((id) => byId.get(id)).filter((a): a is AnswerRecord => !!a);
    const s = levelScore(bestN(accepted.map((a) => this.scored(a, live))), row.level);
    const f = { finishedAt: Math.min(this.now(), row.expiresAt), score: s.raw, points: s.points, uniqueCount: accepted.length };
    if (await this.store.finishAttempt(row.id, f)) return { row: this.remember({ ...row, ...f }), ids };
    // another request finished it first: use what it saved
    const [done, saved] = await Promise.all([this.store.getAttempt(row.id), this.store.listAnswers(row.id)]);
    return { row: this.remember(done!), ids: saved };
  }

  private scored(a: AnswerRecord, live: Map<string, LiveRarity>): Scored {
    const l = live.get(a.id)!;
    return { name: a.canonical, rarity: l.rarity, tier: l.tier, z: Math.round(l.z * 1000) / 1000, ...(l.deep ? { deep: true } : {}) };
  }

  // Rebuilt from the stored answers every time, so finish() is idempotent.
  // `pre` is the answers and misses when the caller already has them.
  private async result(row: AttemptRow, pre?: { ids: string[]; rejects: string[] }): Promise<AttemptResult> {
    await this.fresh(row.slug);
    const { index, byId } = this.indexed(row.slug);
    const [live, ids, rejected] = await Promise.all([
      this.rarity(row.slug, row.day),
      pre ? pre.ids : this.store.listAnswers(row.id),
      pre ? pre.rejects : this.store.listRejects(row.id),
    ]);
    const reveal = (a: AnswerRecord) => {
      const l = live.get(a.id)!;
      return { ...this.scored(a, live), pct: l.pct, ...(l.estimated ? { est: true } : {}) };
    };
    const got = new Set(ids);
    const accepted = ids
      .map((id) => byId.get(id))
      .filter((a): a is AnswerRecord => !!a)
      .map(reveal);
    const info = LEVELS[row.level - 1];
    // the rarest list and the near misses come from the core; the deep tail is a bonus, not a target
    const all = index.answers.filter((a) => !a.deep).sort((a, b) => rarer(live, a, b));
    const niche = new Set(["diamond", "ruby", "platinum"]);
    const missed = all.filter((a) => !got.has(a.id) && niche.has(live.get(a.id)!.tier)).slice(0, 12);
    // rotate through the rare pool so it isn't always the same few
    const offset = accepted.length % Math.max(1, missed.length);
    const pick = [...missed.slice(offset), ...missed.slice(0, offset)].slice(0, 4);
    const top = bestN(accepted);
    const s = levelScore(top, row.level);
    return {
      attemptId: row.id,
      challengeId: `${row.day}:${row.level}:${row.slug}`,
      challenge: this.challenge(row.day, row.level, row.slug),
      mode: row.mode,
      level: row.level,
      multiplier: info.mult,
      score: row.score ?? s.raw,
      points: row.points ?? s.points,
      top,
      accepted,
      rejected,
      missed: pick.map(reveal),
      rarest: all.slice(0, 20).map((a) => ({ ...reveal(a), found: got.has(a.id) })),
      finishedAt: row.finishedAt ?? Math.min(this.now(), row.expiresAt),
    };
  }

  // Every answer in a finished level's list, Bronze up to Platinum then the deep tail, marking the ones
  // this attempt found. Only after the level ends, so it can't be used to cheat.
  async allAnswers(playerId: string, attemptId: string): Promise<FullAnswer[]> {
    const [first, list] = await Promise.all([this.own(playerId, attemptId), this.store.listAnswers(attemptId)]);
    let row = first;
    let ids = list;
    if (row.finishedAt === null) {
      if (!this.expired(row)) throw new GameError("locked", "Finish the level first");
      ({ row, ids } = await this.close(row, ids));
    }
    await this.fresh(row.slug);
    const { index } = this.indexed(row.slug);
    const live = await this.rarity(row.slug, row.day);
    const got = new Set(ids);
    // Bronze up to Ruby, then the Platinum, then the deep tail A to Z
    return [...index.answers]
      .sort((a, b) => Number(!!a.deep) - Number(!!b.deep) || (a.deep ? a.canonical.localeCompare(b.canonical) : rarer(live, b, a)))
      .map((a) => {
        const l = live.get(a.id)!;
        return { ...this.scored(a, live), pct: l.pct, ...(l.estimated ? { est: true } : {}), found: got.has(a.id) };
      });
  }

  // A prompt idea from a player. Kept short and plain; links aren't allowed.
  async suggest(playerId: string | null, raw: string) {
    const text = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 120) throw new GameError("bad_request", "Keep it between 2 and 120 characters.");
    if (/https?:|www\.|<|>/i.test(text)) throw new GameError("bad_request", "Just the prompt, no links.");
    if (playerId) await this.store.ensurePlayer(playerId);
    await this.store.addSuggestion({ playerId, text, day: this.today(), createdAt: this.now() });
  }

  async topRejects(slug: string, limit = 100) {
    return this.store.topRejects(slug, limit);
  }

  // Everything a player has finished, in one read, shaped like the device's own
  // progress cache. Only whole digs count, the same as on the device: three
  // ranked levels for a day, or a practice or Vault run of levels 1, 2 and 3.
  // slug -> topic for every prompt, daily and Vault
  topicMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const s of [...this.seeds(), ...VAULT_CHALLENGES]) out[s.slug] = topicOfSeed(s);
    return out;
  }

  private baselines: { at: number; map: Map<string, PromptBaseline> } | null = null;

  // Which topics this player beats the average in. Needs a few plays per topic,
  // and enough plays from everyone on a prompt for its average to mean something.
  async topics(playerId: string, minPlays = 3): Promise<PlayerTopic[]> {
    const mine = (await this.store.listFinishedAttempts(playerId)).filter((a) => a.points !== null && !a.slug.startsWith("preview:"));
    if (mine.length < minPlays) return [];
    if (!this.baselines || this.now() - this.baselines.at > 10 * 60_000) {
      const rows = await this.store.promptBaselines();
      this.baselines = { at: this.now(), map: new Map(rows.map((b) => [`${b.slug}|${b.level}`, b])) };
    }
    const topicOf = this.topicMap();
    const per = new Map<string, { n: number; sum: number }>();
    for (const a of mine) {
      const b = this.baselines.map.get(`${a.slug}|${a.level}`);
      if (!b || b.plays < 5 || b.avgPoints <= 0) continue;
      const t = topicOf[a.slug] ?? "other";
      const x = per.get(t) ?? { n: 0, sum: 0 };
      x.n++;
      x.sum += a.points! / b.avgPoints;
      per.set(t, x);
    }
    return [...per]
      .filter(([, x]) => x.n >= minPlays)
      .map(([topic, x]) => ({ topic, plays: x.n, strength: Math.round((x.sum / x.n) * 100) }))
      .sort((a, b) => b.strength - a.strength || b.plays - a.plays);
  }

  async history(playerId: string): Promise<PlayerHistory> {
    // admin preview digs of proposed lists aren't real games
    const rows = (await this.store.listFinishedAttempts(playerId)).filter((r) => !r.slug.startsWith("preview:"));
    const ranked = new Map<number, AttemptRow[]>();
    const practice = new Map<number, { best: number; titles: string[] }>();
    const vault = new Map<number, { best: number; titles: string[] }>();
    let run: AttemptRow[] = [];
    let runKey = "";
    const title = (slug: string) => this.findSeed(slug)?.title ?? slug;
    const closeRun = () => {
      if (run.length !== 3) return;
      const best = digTotal(run.map((r) => r.points ?? 0));
      const titles = run.map((r) => title(r.slug));
      const game = vaultGameOf(run[0].slug);
      const into = game !== null ? vault : practice;
      const key = game ?? run[0].day;
      const prev = into.get(key);
      if (!prev || best > prev.best) into.set(key, { best, titles });
    };
    for (const r of rows) {
      if (r.mode === "ranked") {
        const list = ranked.get(r.day) ?? [];
        if (!list.some((x) => x.level === r.level)) list.push(r);
        ranked.set(r.day, list);
        continue;
      }
      const game = vaultGameOf(r.slug);
      const key = game !== null ? `v${game}` : `d${r.day}`;
      if (r.level === 1) {
        run = [r];
        runKey = key;
      } else if (key === runKey && run.length === r.level - 1) {
        run.push(r);
        if (run.length === 3) closeRun();
      } else run = [];
    }
    return {
      ranked: [...ranked.entries()]
        .filter(([, l]) => l.length === 3)
        .map(([day, l]) => ({
          day,
          score: digTotal(l.map((r) => r.points ?? 0)),
          unique: l.reduce((s, r) => s + r.uniqueCount, 0),
          finishedAt: Math.max(...l.map((r) => r.finishedAt ?? 0)),
        }))
        .sort((a, b) => a.day - b.day),
      practice: [...practice.entries()].map(([day, v]) => ({ day, ...v })),
      vault: [...vault.entries()].map(([game, v]) => ({ game, ...v })),
    };
  }

  async board(playerId: string | null, day: number, limit = 100): Promise<BoardRow[]> {
    this.checkDay(day);
    const rows = await this.dayBoard(day, limit);
    // never send player ids: a guest id is also that guest's login cookie
    const out: BoardRow[] = rows.map((r, i) => ({ id: `r${i}`, name: r.name, score: r.points, unique: r.unique, isYou: r.playerId === playerId, posted: true }));
    // a guest sees their own score in place, marked as not posted
    if (playerId && !out.some((r) => r.isYou)) {
      const me = await this.store.getPlayer(playerId);
      const done = (await this.rankedRows(playerId, day)).filter((r) => r.finishedAt !== null);
      if (me && !me.username && done.length) {
        out.push({
          id: "guest",
          name: "Guest",
          score: done.reduce((s, r) => s + (r.points ?? 0), 0),
          unique: done.reduce((s, r) => s + r.uniqueCount, 0),
          isYou: true,
          posted: false,
        });
      }
    }
    return out;
  }

  // Today's board is read fresh. Once a day is over (and its last levels have
  // had time to finish) its board is fixed, so it's read once per server.
  private async dayBoard(day: number, limit: number) {
    const settled = this.now() > dayStart(day + 1) + 10 * 60_000;
    const hit = settled ? this.boards.get(day) : undefined;
    if (hit && limit <= 100) return hit.slice(0, limit);
    const rows = await this.store.dayBoard(day, limit);
    if (settled && limit === 100) {
      if (this.boards.size > 60) this.boards.clear();
      this.boards.set(day, rows);
    }
    return rows;
  }

  answerCount(slug: string) {
    return this.indexed(slug).index.answers.length;
  }

  // ---- admin: autocorrect ----

  // What autocorrect turned into answers here, most common first.
  async corrections(slug: string) {
    if (!this.findSeed(slug)) throw new GameError("not_found", "Unknown category");
    await this.fresh(slug);
    const { byId } = this.indexed(slug);
    const rows = await this.store.topCorrections(slug, 150);
    return rows.map((r) => ({ text: r.text, answer: byId.get(r.answerId)?.canonical ?? (r.answerId.split(":")[1] || ""), kind: r.kind, n: r.n, blocked: r.blocked }));
  }

  // A blocked spelling never counts and is never corrected again. Takes effect at once.
  async blockCorrection(slug: string, text: string, blocked: boolean) {
    if (!this.findSeed(slug)) throw new GameError("not_found", "Unknown category");
    const t = normalize(String(text ?? "")).slice(0, 60);
    if (!t) throw new GameError("bad_request", "Nothing to block");
    if (blocked && this.indexed(slug).index.lookup(t)?.kind === "exact") throw new GameError("bad_request", "That's an answer's own name. Remove the answer in Answers instead.");
    await this.store.setCorrectionBlocked(slug, t, blocked);
    await this.fresh(slug, true);
    return t;
  }

  // ---- admin: answer lists ----

  // The list as players get it, plus answers an admin removed (so they can be put back).
  async answerList(slug: string) {
    const seed = this.findSeed(slug);
    if (!seed) throw new GameError("not_found", "Unknown category");
    await this.fresh(slug, true);
    // scheduled (next-day) review changes show in the Review tab, not here
    const edits = new Map(this.liveEdits(slug).map((e) => [e.key, e]));
    const base = new Set(parseAnswerBlock(seed.answers, slug).map((a) => answerKey(a.canonical)));
    const { index } = this.indexed(slug);
    const live = await this.rarity(slug, this.today());
    const rows = index.answers.map((a) => {
      const key = answerKey(a.canonical);
      const e = edits.get(key);
      return {
        key,
        name: a.canonical,
        aliases: withShared(a),
        rating: Math.round(a.curated),
        tier: live.get(a.id)?.tier ?? "copper",
        status: !e ? "list" : base.has(key) ? "changed" : "added",
        by: e?.actor ?? null,
      };
    });
    for (const e of edits.values()) {
      if (e.action !== "remove") continue;
      rows.push({ key: e.key, name: e.name, aliases: e.aliases, rating: e.rating, tier: "copper", status: "removed", by: e.actor });
    }
    return { slug, title: seed.title, level: seed.level, count: index.answers.length, answers: rows };
  }

  // Adds an answer, changes one, or removes one. Checked against the whole list first.
  async editAnswer(actor: string, slug: string, input: { action: string; name: string; aliases?: string[]; rating?: number; replaces?: string; deep?: boolean; from?: number }) {
    const seed = this.findSeed(slug);
    if (!seed) throw new GameError("not_found", "Unknown category");
    const action = input.action === "remove" ? "remove" : input.action === "add" ? "add" : null;
    if (!action) throw new GameError("bad_request", "Unknown action");
    const name = String(input.name ?? "").replace(/\s+/g, " ").trim();
    if (name.length < 1 || name.length > 60 || /[|=#\n,]/.test(name)) throw new GameError("bad_request", "Names are 1 to 60 characters, without | = # or commas.");
    const key = answerKey(name);
    if (!key) throw new GameError("bad_request", "That name has no letters or numbers.");
    const aliases = (input.aliases ?? [])
      .map((a) => String(a).replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 20);
    if (aliases.some((a) => a.length > 60 || /[|=#\n,]/.test(a))) throw new GameError("bad_request", "Other spellings are up to 60 characters, without | = # or commas.");
    const rating = Math.round(Number(input.rating ?? 75));
    if (!(rating >= 1 && rating <= 100)) throw new GameError("bad_request", "Rarity is 1 (common) to 100 (rare).");

    await this.fresh(slug, true);
    let list = (this.edits.get(slug)?.list ?? []).filter((e) => e.key !== key);
    // a deep-tail answer stays in the tail when it's edited, unless told otherwise
    const before = this.indexed(slug).index.answers.find((a) => {
      const k = answerKey(a.canonical);
      return k === key || (!!input.replaces && k === String(input.replaces));
    });
    const deep = input.deep ?? !!before?.deep;
    const edit: AnswerEdit = { slug, key, action, name, aliases, rating, actor, at: this.now(), ...(deep && action === "add" ? { deep: true } : {}), ...(input.from ? { from: input.from } : {}) };
    // renamed in the editor: the old spelling goes away
    let old: AnswerEdit | "undo" | null = null;
    const was = action === "add" && input.replaces ? String(input.replaces) : "";
    if (was && was !== key) {
      const base = parseAnswerBlock(seed.answers, slug).find((a) => answerKey(a.canonical) === was);
      if (base) base.curated = Math.max(1, Math.min(100, Math.round(base.curated)));
      list = list.filter((e) => e.key !== was);
      old = base ? { slug, key: was, action: "remove", name: base.canonical, aliases: base.aliases, rating: base.curated, actor, at: this.now(), ...(input.from ? { from: input.from } : {}) } : "undo";
      if (old !== "undo") list.push(old);
    }
    if (action === "remove") {
      const hit = this.indexed(slug).index.answers.find((a) => answerKey(a.canonical) === key);
      if (!hit) throw new GameError("not_found", "That answer isn't in the list.");
      edit.name = hit.canonical;
      edit.aliases = withShared(hit);
      edit.rating = Math.max(1, Math.min(100, Math.round(hit.curated)));
    }
    try {
      new AnswerIndex(parseAnswerBlock(applyAnswerEdits(seed.answers, [...list, edit]), slug));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const clash = msg.match(/^Alias collision: "(.+)" maps to (.+) and (.+)$/);
      if (clash) throw new GameError("bad_request", `"${clash[1]}" already counts for ${clash[2] === name ? clash[3] : clash[2]}.`);
      throw new GameError("bad_request", msg.startsWith("Duplicate") ? "That answer is already in the list." : msg);
    }
    await this.store.putAnswerEdit(edit);
    if (old === "undo") await this.store.deleteAnswerEdit(slug, was);
    else if (old) await this.store.putAnswerEdit(old);
    await this.fresh(slug, true);
    return edit;
  }

  // Undoes an admin edit: the answer goes back to how the code has it.
  async undoAnswerEdit(slug: string, key: string) {
    if (!this.findSeed(slug)) throw new GameError("not_found", "Unknown category");
    await this.store.deleteAnswerEdit(slug, String(key));
    await this.fresh(slug, true);
  }
}

import { compact, editDistance, normalize } from "./normalize";

export interface AnswerRecord {
  id: string;
  canonical: string;
  normalized: string;
  aliases: string[]; // normalized
  curated: number; // hand-estimated rarity from the seed file (100 for the deep tail)
  rarity: number; // calibrated score 1..100; exactly one answer per category is 100
  deep?: boolean; // deep tail ("= deep"): always accepted, always Ruby, plus the Deep cut bonus
  plat?: boolean; // the hand-picked Platinum (the one core line rated 99.99 or more)
  shared?: string[]; // normalized names other answers also go by ("adams"); see AnswerIndex
}

export type MatchKind = "exact" | "alias" | "plural" | "filler" | "reordered" | "typo" | "sounds-like" | "first-word" | "shared";

export interface Match {
  answer: AnswerRecord;
  kind: MatchKind;
  // a name more than one answer goes by: every answer it could be, most common
  // first. The caller credits the first one the player hasn't found yet.
  alternatives?: AnswerRecord[];
}

// One spelling the typo search can land on: a single answer, or a shared name.
interface Target {
  key: string;
  id: string;
  answers: AnswerRecord[];
}

// Rare answers need more than a near-miss of an everyday word.
const isRare = (a: AnswerRecord) => !!a.deep || a.curated >= 70;

// Kinds that changed what the player typed. The UI shows these as corrected.
export const CORRECTED: MatchKind[] = ["typo", "sounds-like", "first-word", "reordered"];

// Generic words people tack on ("beagle dog", "the country of chad").
const FILLER = new Set([
  "a", "an", "the", "of", "dog", "dogs", "breed", "bird", "birds", "country", "state", "cheese", "fruit",
  "language", "dance", "bone", "instrument", "god", "goddess", "element", "republic of", "bread", "pastry",
]);

// How many edits a typo may contain, by length. Short words must be exact.
function typoBudget(len: number) {
  if (len <= 4) return 0;
  if (len <= 11) return 1;
  return 2;
}

// Rough sound-alike key: chiwawa and chihuahua both become "kw".
// "ch" is ambiguous (k in chihuahua, sh in dachshund), so both readings are keyed.
export function soundKeys(s: string): string[] {
  const t = s.replace(/[^a-z]/g, "");
  if (!t) return [];
  const a = soundKey(t);
  const b = t.includes("ch") ? soundKey(t.replace(/ch/g, "sh")) : a;
  return a === b ? [a] : [a, b];
}

export function soundKey(s: string): string {
  let t = s.replace(/[^a-z]/g, "");
  if (!t) return "";
  t = t
    .replace(/sch/g, "sk")
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/q/g, "k")
    .replace(/x/g, "ks")
    .replace(/z/g, "s")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c/g, "k")
    .replace(/hu(?=[aeiou])/g, "w")
    .replace(/wh/g, "w")
    .replace(/gh/g, "g")
    .replace(/dg/g, "j")
    .replace(/y/g, "i");
  const first = t[0];
  const rest = t.slice(1).replace(/[aeiouh]/g, "");
  return (first + rest).replace(/(.)\1+/g, "$1");
}

// Turns the curated estimates into scores on a convex curve: most answers
// score low, rare ones climb fast, and the single rarest answer is 100.
// Ties in the curated value share a score. If two answers tie for rarest,
// the one listed last in the seed file is the Platinum.
// Only the core sets the tiers; the deep tail sits just under the Platinum.
export function calibrate(all: AnswerRecord[]) {
  for (const r of all) if (r.deep) r.rarity = 99;
  const records = all.filter((r) => !r.deep);
  const n = records.length;
  if (!n) return;
  const sorted = records.map((r, i) => ({ r, i })).sort((a, b) => a.r.curated - b.r.curated || a.i - b.i);
  let k = 0;
  while (k < n) {
    let j = k;
    while (j + 1 < n && sorted[j + 1].r.curated === sorted[k].r.curated) j++;
    const p = n === 1 ? 1 : (k + j) / 2 / (n - 1);
    const score = Math.max(1, Math.min(99, Math.round(1 + 98 * p * p)));
    for (let m = k; m <= j; m++) sorted[m].r.rarity = score;
    k = j + 1;
  }
  sorted[n - 1].r.rarity = 100;
}

export class AnswerIndex {
  private byKey = new Map<string, { answer: AnswerRecord; kind: MatchKind }>();
  private sortedTokens = new Map<string, AnswerRecord | null>();
  private sounds = new Map<string, AnswerRecord[]>();
  private firstWords = new Map<string, AnswerRecord | null>();
  private shared = new Map<string, AnswerRecord[]>();
  private targets: Target[] = [];
  private never: Set<string>;

  // never: close misses that don't count and must not be corrected into an
  // answer ("potato" is not a typo for pitaya). A real answer always wins.
  // words: everyday English words. One of these that isn't an answer is never
  // stretched into one ("giant" is not Giant Schnauzer, "driver" is not Drever).
  constructor(
    readonly answers: AnswerRecord[],
    never: string[] = [],
    private words: ReadonlySet<string> = new Set(),
  ) {
    this.never = new Set(never.map((w) => compact(normalize(w))).filter(Boolean));
    const ids = new Set<string>();
    for (const a of answers) {
      if (ids.has(a.id)) throw new Error(`Duplicate answer: ${a.canonical}`);
      ids.add(a.id);
    }
    for (const a of answers) {
      this.add(compact(a.normalized), a, "exact");
      for (const al of a.aliases) this.add(compact(al), a, "alias");
      for (const form of [a.normalized, ...a.aliases]) {
        const words = form.split(" ");
        if (words.length > 1) {
          setUnique(this.sortedTokens, [...words].sort().join(" "), a);
          if (words[0].length >= 5) setUnique(this.firstWords, words[0], a);
        }
        for (const k of soundKeys(compact(form))) {
          const list = this.sounds.get(k) ?? [];
          if (!list.includes(a)) list.push(a);
          this.sounds.set(k, list);
        }
      }
    }
    // a first word that is itself a full answer is never a shortcut
    for (const k of this.firstWords.keys()) if (this.byKey.has(k)) this.firstWords.set(k, null);
    // shared names ("~adams" on both Adamses), most common answer first
    for (const a of answers)
      for (const sh of a.shared ?? []) {
        const k = compact(sh);
        if (!k) continue;
        if (this.byKey.has(k)) throw new Error(`Shared name "${k}" is also a single answer's name`);
        const list = this.shared.get(k) ?? [];
        if (!list.includes(a)) list.push(a);
        this.shared.set(k, list);
      }
    for (const list of this.shared.values()) list.sort((x, y) => x.curated - y.curated);
    for (const [k, v] of this.byKey) this.targets.push({ key: k, id: v.answer.id, answers: [v.answer] });
    for (const [k, list] of this.shared) this.targets.push({ key: k, id: `shared:${k}`, answers: list });
  }

  private add(key: string, answer: AnswerRecord, kind: MatchKind) {
    const existing = this.byKey.get(key);
    if (existing && existing.answer.id !== answer.id) {
      throw new Error(`Alias collision: "${key}" maps to ${existing.answer.canonical} and ${answer.canonical}`);
    }
    if (!existing) this.byKey.set(key, { answer, kind });
  }

  lookup(raw: string): Match | null {
    const n = normalize(raw);
    if (!n) return null;
    const key = compact(n);

    const direct = this.direct(key);
    if (direct) return direct;
    if (this.never.has(key)) return null;

    const words = n.split(" ");
    const isWord = words.every((w) => this.words.has(w));

    // short names: only a doubled letter, two swapped letters or c/k s/z, and
    // only when exactly one answer fits ("pugg", "zink")
    if (key.length <= 4 && !isWord) {
      const hits = new Map<string, Match>();
      for (const v of shortSlips(key)) {
        const m = this.direct(v);
        if (m) hits.set(m.alternatives ? `shared:${v}` : m.answer.id, m);
      }
      if (hits.size === 1) return { ...[...hits.values()][0], kind: "typo" };
    }

    // a slip in the whole name, before filler words go ("ccream cheese")
    if (words.length > 1) {
      const { hit } = this.nearest(key);
      if (hit && !(isWord && isRare(hit.answers[0]))) return toMatch(hit, "typo");
    }

    // drop filler words: "beagle dog", "the country of chad"
    const trimmed = words.filter((w) => !FILLER.has(w));
    if (trimmed.length && trimmed.length < words.length) {
      const m = this.direct(trimmed.join(""));
      if (m) return { ...m, kind: "filler" };
    }
    const core = trimmed.length ? trimmed : words;

    // word order: "retriever golden"
    if (core.length > 1) {
      const a = this.sortedTokens.get([...core].sort().join(" "));
      if (a) return { answer: a, kind: "reordered" };
    }

    const coreKey = core.join("");
    if (this.never.has(coreKey)) return null;

    // spelling slips, scaled to length, and only when one answer is closest
    const near = this.nearest(coreKey);
    if (near.hit) return isWord && isRare(near.hit.answers[0]) ? null : toMatch(near.hit, "typo");
    if (near.tie) return null;

    // sounds-alike: "chiwawa", "nayvaho". Needs a decent length and a close
    // spelling so it can't wander off to a different word ("paddle" isn't Poodle).
    if (coreKey.length >= 5 && !isWord) {
      const candidates = new Set<AnswerRecord>();
      for (const k of soundKeys(coreKey)) for (const a of this.sounds.get(k) ?? []) candidates.add(a);
      let best = Infinity;
      let pick: AnswerRecord | null = null;
      let tie = false;
      for (const a of candidates) {
        for (const form of [a.normalized, ...a.aliases]) {
          const target = compact(form);
          const limit = Math.max(1, Math.ceil(target.length * 0.25));
          const d = editDistance(target, coreKey, limit);
          if (d > limit) continue;
          if (d < best) {
            best = d;
            pick = a;
            tie = false;
          } else if (d === best && pick && pick.id !== a.id) tie = true;
        }
      }
      if (pick && !tie) return { answer: pick, kind: "sounds-like" };
    }

    // a distinctive first word: "rhodesian" for Rhodesian Ridgeback, but not
    // an everyday word like "giant" or "greek"
    if (core.length === 1 && coreKey.length >= 5 && !isWord) {
      const a = this.firstWords.get(coreKey);
      if (a) return { answer: a, kind: "first-word" };
    }
    return null;
  }

  // The one spelling within the typo budget, or a tie between answers.
  private nearest(key: string): { hit: Target | null; tie: boolean } {
    const budget = typoBudget(key.length);
    if (budget === 0) return { hit: null, tie: false };
    let best = budget + 1;
    let hit: Target | null = null;
    let tie = false;
    for (const t of this.targets) {
      if (Math.abs(t.key.length - key.length) > budget) continue;
      const d = editDistance(t.key, key, budget);
      if (d > budget) continue;
      if (d < best) {
        best = d;
        hit = t;
        tie = false;
      } else if (d === best && hit && hit.id !== t.id) {
        tie = true;
      }
    }
    return tie ? { hit: null, tie } : { hit, tie };
  }

  private direct(key: string): Match | null {
    for (const [k, plural] of [[key, false], ...singularForms(key).map((f) => [f, true] as const)] as const) {
      const hit = this.byKey.get(k);
      if (hit) return plural ? { answer: hit.answer, kind: "plural" } : hit;
      const list = this.shared.get(k);
      if (list) return { answer: list[0], kind: "shared", alternatives: list };
    }
    return null;
  }
}

function toMatch(t: Target, kind: MatchKind): Match {
  return t.answers.length > 1 ? { answer: t.answers[0], kind, alternatives: t.answers } : { answer: t.answers[0], kind };
}

// Slips allowed in names of four letters or fewer.
function shortSlips(k: string): string[] {
  const out = new Set<string>();
  for (let i = 1; i < k.length; i++) if (k[i] === k[i - 1]) out.add(k.slice(0, i) + k.slice(i + 1));
  for (let i = 0; i < k.length - 1; i++) out.add(k.slice(0, i) + k[i + 1] + k[i] + k.slice(i + 2));
  const swap: Record<string, string> = { c: "k", k: "c", s: "z", z: "s" };
  for (let i = 0; i < k.length; i++) if (swap[k[i]]) out.add(k.slice(0, i) + swap[k[i]] + k.slice(i + 1));
  out.delete(k);
  return [...out];
}

function setUnique(map: Map<string, AnswerRecord | null>, key: string, a: AnswerRecord) {
  if (!key) return;
  const cur = map.get(key);
  if (cur === undefined) map.set(key, a);
  else if (cur && cur.id !== a.id) map.set(key, null); // ambiguous: never use
}

function singularForms(key: string): string[] {
  const out: string[] = [];
  if (key.endsWith("ies") && key.length > 4) out.push(key.slice(0, -3) + "y");
  if (key.endsWith("es") && key.length > 3) out.push(key.slice(0, -2));
  if (key.endsWith("s") && key.length > 2) out.push(key.slice(0, -1));
  return out;
}

// Compact seed format, one answer per line:
//   Canonical Name | alias one, alias two = 42
// The key an admin edit is filed under: same as the part of the answer id after the prefix.
export function answerKey(name: string) {
  return compact(normalize(name));
}

// Lays admin edits over an answer block. An edit replaces the line with the same
// key; "add" lines go on the end.
export function applyAnswerEdits(block: string, edits: { key: string; action: "add" | "remove"; name: string; aliases: string[]; rating: number; deep?: boolean }[]) {
  if (!edits.length) return block;
  const touched = new Set(edits.map((e) => e.key));
  const lines = block.split("\n").filter((line) => {
    const m = line.trim().match(/^([^#|=][^|=]*?)\s*(?:\||=)/);
    return !m || !touched.has(answerKey(m[1]));
  });
  for (const e of edits) {
    if (e.action !== "add") continue;
    lines.push(`${e.name}${e.aliases.length ? ` | ${e.aliases.join(", ")}` : ""} = ${e.deep ? "deep" : e.rating}`);
  }
  return lines.join("\n");
}

export function parseAnswerBlock(block: string, prefix: string): AnswerRecord[] {
  const out: AnswerRecord[] = [];
  for (const line of block.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const m = t.match(/^(.+?)(?:\|(.+?))?=\s*(\d+(?:\.\d+)?|deep)\s*$/);
    if (!m) throw new Error(`Bad answer line: ${t}`);
    const deep = m[3] === "deep";
    const canonical = m[1].trim();
    // "~name" is shared with other answers (both Adamses go by "adams")
    const parts = (m[2] ?? "").split(",").map((s) => s.trim());
    const aliases = parts
      .filter((s) => !s.startsWith("~"))
      .map((s) => normalize(s))
      .filter(Boolean);
    const shared = parts
      .filter((s) => s.startsWith("~"))
      .map((s) => normalize(s.slice(1)))
      .filter(Boolean);
    const curated = deep ? 100 : Number(m[3]);
    if (curated < 1 || curated > 100) throw new Error(`Rarity out of range: ${t}`);
    const normalized = normalize(canonical);
    out.push({
      id: `${prefix}:${compact(normalized)}`,
      canonical,
      normalized,
      aliases,
      curated,
      rarity: curated,
      ...(deep ? { deep: true } : {}),
      ...(shared.length ? { shared } : {}),
    });
  }
  // a hand-picked Platinum counts only when exactly one core line is marked
  const plats = out.filter((r) => !r.deep && r.curated >= 99.99);
  if (plats.length === 1) plats[0].plat = true;
  calibrate(out);
  return out;
}

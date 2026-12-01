import { describe, expect, it } from "vitest";
import { SEEDS, levelOn } from "../src/game/data/seeds";
import { VAULT_CHALLENGES, vaultGameOf } from "../src/game/data/vault";
import { VAULT_GAMES } from "../src/game/data/vault.generated";
import { AnswerIndex, parseAnswerBlock } from "../src/game/rules/answerIndex";

const idx = (slug: string) => new AnswerIndex(parseAnswerBlock(SEEDS.find((s) => s.slug === slug)!.answers, slug));

describe("generated answer data", () => {
  it("has 36 categories in the rotation, 12 at each level", () => {
    const active = SEEDS.filter((s) => !s.retired && s.retiredFrom === undefined);
    expect(active).toHaveLength(36);
    const per = [1, 2, 3].map((l) => active.filter((s) => levelOn(s, 45) === l).length);
    expect(per).toEqual([12, 12, 12]);
    for (const s of SEEDS) expect(s.answers.length, s.slug).toBeGreaterThan(100);
  });

  it("matches the answers people actually type", () => {
    const cases: [string, string, string][] = [
      ["programming-languages", "c++", "C++"],
      ["programming-languages", "c#", "C#"],
      ["programming-languages", "c", "C"],
      ["programming-languages", "golang", "Go"],
      ["dinosaurs", "t rex", "Tyrannosaurus"],
      ["dinosaurs", "trex", "Tyrannosaurus"],
      ["nfl-teams", "cowboys", "Dallas Cowboys"],
      ["nfl-teams", "49ers", "San Francisco 49ers"],
      ["snakes", "rattler", "Rattlesnake"],
      ["horse-breeds", "arabian horse", "Arabian"],
      ["vegetables", "aubergine", "Eggplant"],
      ["vegetables", "carrots", "Carrot"],
      ["car-brands", "chevy", "Chevrolet"],
      ["constellations", "big bear", ""],
      ["state-capitals", "st paul", "Saint Paul"],
      ["cocktails", "pina colada", "Pina Colada"],
      ["egyptian-gods", "amon ra", "Amun"],
      ["gemstones", "diamonds", "Diamond"],
      ["sea-creatures", "killer whale", "Orca"],
      ["candy", "reeses", "Reese's"],
      ["world-capitals", "washington dc", "Washington, D.C."],
      ["nba-teams", "lakers", "Los Angeles Lakers"],
      ["mlb-teams", "yankees", "New York Yankees"],
      ["us-presidents", "jfk", "John F. Kennedy"],
      ["us-presidents", "lincoln", "Abraham Lincoln"],
      ["us-presidents", "adams", "John Adams"], // shared: the engine credits whichever Adams is still unfound
      ["scientists", "einstein", "Albert Einstein"],
      ["norse-myth", "thor", "Thor"],
      ["clothing", "trousers", "Pants"],
      ["kitchen-tools", "skillet", "Frying Pan"],
      ["olympic-sports", "ping pong", "Table Tennis"],
      ["music-genres", "hip hop", "Hip Hop"],
      ["board-games", "settlers of catan", "Catan"],
      ["cheeses", "gouda", "Gouda"],
      ["birds", "bald eagle", "Eagle"],
      ["birds", "snowy owl", "Owl"],
      ["birds", "northern cardinal", "Northern Cardinal"],
      ["scientists", "brown", ""],
      ["bones", "anvil", "Incus"],
      ["languages", "farsi", "Persian"],
    ];
    for (const [slug, input, want] of cases) {
      const m = idx(slug).lookup(input);
      expect(m?.answer.canonical ?? "", `${slug}: ${input}`).toBe(want);
    }
  });

  it("starting estimates put the obvious answers at the bottom", () => {
    for (const [slug, common] of [["vegetables", "Carrot"], ["dinosaurs", "Tyrannosaurus"], ["olympic-sports", "Swimming"], ["gemstones", "Diamond"]]) {
      const a = idx(slug).answers.find((x) => x.canonical === common)!;
      expect(a.rarity, slug).toBeLessThan(5);
    }
  });
});

import { GROUP, slugFor } from "../src/game/data/rotation";

describe("rotation", () => {
  it("keeps every day already played exactly as it was", () => {
    expect(slugFor(1, 1)).toBe("dog-breeds");
    expect(slugFor(29, 1)).toBe("dog-breeds");
    expect(slugFor(29, 2)).toBe("african-countries");
    expect(slugFor(29, 3)).toBe("bones");
  });

  it("keeps days 30 to 44 exactly as they were played", () => {
    const was = [
      ["jobs", "nba-teams", "roman-gods"],
      ["car-brands", "mlb-teams", "egyptian-gods"],
      ["herbs-spices", "gemstones", "dinosaurs"],
      ["dog-breeds", "cheeses", "horse-breeds"],
      ["fruits", "dances", "dinosaurs"],
      ["dog-breeds", "cat-breeds", "art-movements"],
      ["us-states", "us-presidents", "scientists"],
      ["clothing", "board-games", "greek-myth"],
      ["birds", "gemstones", "gods"],
      ["car-brands", "african-countries", "bones"],
      ["flowers", "music-genres", "languages"],
      ["vegetables", "cocktails", "rivers"],
      ["candy", "programming-languages", "horse-breeds"],
      ["kitchen-tools", "pro-teams", "snakes"],
      ["olympic-sports", "european-countries", "norse-myth"],
    ];
    was.forEach((d, i) => expect([slugFor(30 + i, 1), slugFor(30 + i, 2), slugFor(30 + i, 3)], `day ${30 + i}`).toEqual(d));
  });

  it("runs forever on its own: no back-to-back repeats, nothing retired comes back", () => {
    for (const l of [1, 2, 3] as const) {
      for (let d = 45; d < 45 + 400; d++) expect(SEEDS.find((s) => s.slug === slugFor(d, l))!.retiredFrom, `day ${d}`).toBeUndefined();
      for (let d = 31; d < 30 + 365 * 5; d++) expect(slugFor(d, l), `day ${d}`).not.toBe(slugFor(d - 1, l));
    }
  });

  it("gives every prompt a group and keeps each day's three prompts in different groups", () => {
    const active = SEEDS.filter((s) => !s.retired && s.retiredFrom === undefined);
    for (const s of active) expect(GROUP[s.slug], s.slug).toBeTruthy();
    for (let d = 45; d < 45 + 365 * 3; d++) {
      const g = [1, 2, 3].map((l) => GROUP[slugFor(d, l as 1 | 2 | 3)]);
      expect(new Set(g).size, `day ${d}: ${g}`).toBe(3);
    }
    // US states and US presidents can't share a dig
    for (let d = 45; d < 45 + 365; d++) expect([slugFor(d, 1), slugFor(d, 2)]).not.toEqual(["us-states", "us-presidents"]);
  });

  it("still digs every prompt about equally often", () => {
    const active = SEEDS.filter((s) => !s.retired && s.retiredFrom === undefined);
    for (const l of [1, 2, 3] as const) {
      const pool = active.filter((s) => levelOn(s, 45) === l).map((s) => s.slug);
      const n = 730;
      const count = new Map(pool.map((s) => [s, 0]));
      for (let d = 45; d < 45 + n; d++) count.set(slugFor(d, l), count.get(slugFor(d, l))! + 1);
      const fair = n / pool.length;
      for (const [s, c] of count) expect(Math.abs(c - fair) / fair, `L${l} ${s}: ${c} vs ${fair.toFixed(1)}`).toBeLessThan(0.25);
      // each prompt comes up within its first cycle and a half
      const first = pool.map((s) => Array.from({ length: 400 }, (_, i) => slugFor(45 + i, l)).indexOf(s));
      expect(Math.max(...first)).toBeLessThan(Math.ceil(pool.length * 1.5));
    }
  });

  it("only names categories that exist at the right level", () => {
    for (let d = 1; d < 400; d++) for (const l of [1, 2, 3] as const) expect(levelOn(SEEDS.find((s) => s.slug === slugFor(d, l))!, d), `day ${d}`).toBe(l);
  });
});

describe("merged prompts", () => {
  const idx = (slug: string) => new AnswerIndex(parseAnswerBlock(SEEDS.find((s) => s.slug === slug)!.answers, slug));

  it("pro teams: nickname or city and nickname, shared names count once, past names are deep", () => {
    const t = idx("pro-teams");
    const name = (q: string) => t.lookup(q)?.answer.canonical ?? null;
    expect(name("Rangers")).toBe("Rangers");
    expect(name("Texas Rangers")).toBe("Rangers");
    expect(name("new york rangers")).toBe("Rangers");
    expect(name("SF Giants")).toBe("Giants");
    expect(name("Niners")).toBe("49ers");
    expect(name("Utah Hockey Club")).toBe("Mammoth");
    expect(name("Boston")).toBeNull();
    expect(name("Seattle")).toBeNull();
    expect(t.lookup("Hartford Whalers")?.answer.deep).toBe(true);
    expect(t.lookup("Yankees")?.answer.deep).toBeUndefined();
    const core = t.answers.filter((a) => !a.deep);
    expect(core).toHaveLength(118); // 124 teams, six nicknames shared
    expect(core.filter((a) => a.plat).map((a) => a.canonical)).toEqual(["Blue Jackets"]);
  });

  it("gods: Egyptian, Greek and Roman in one pool", () => {
    const g = idx("gods");
    expect(g.lookup("Zeus")?.answer.canonical).toBe("Zeus");
    expect(g.lookup("Jupiter")?.answer.canonical).toBe("Jupiter");
    expect(g.lookup("Anubis")?.answer.canonical).toBe("Anubis");
    expect(g.lookup("apep")?.answer.canonical).toBe("Apophis");
    expect(g.answers.filter((a) => a.canonical === "Apollo")).toHaveLength(1);
    expect(g.lookup("Medusa")).toBeNull();
  });
});

describe("prompts added 2026-12-01", () => {
  const vault = (slug: string) => VAULT_CHALLENGES.find((s) => s.slug === slug)!;
  const index = (s: { answers: string; slug: string }) => new AnswerIndex(parseAnswerBlock(s.answers, s.slug));
  const hit = (s: { answers: string; slug: string }, t: string) => index(s).lookup(t)?.answer.canonical ?? null;

  it("every Vault and daily list builds without clashing names", () => {
    for (const s of [...VAULT_CHALLENGES, ...SEEDS]) expect(() => index(s), s.slug).not.toThrow();
  });

  it("puts each Vault game's prompts at levels 1, 2 and 3", () => {
    for (const g of VAULT_GAMES) expect(g.slugs.map((s) => vault(s).level), `game ${g.n}`).toEqual([1, 2, 3]);
  });

  it("keeps retired Vault prompts loadable and tied to their game", () => {
    for (const slug of ["classical-composers", "shakespeare-characters", "philosophers", "volcanoes", "broadway-musicals", "native-nations", "simpsons-characters"]) {
      expect(vault(slug), slug).toBeTruthy();
      expect(vaultGameOf(slug), slug).not.toBeNull();
      expect(VAULT_GAMES.some((g) => g.slugs.includes(slug)), slug).toBe(false);
    }
  });

  it("accepts the obvious answers", () => {
    const cases: [string, string, string][] = [
      ["sp500-companies", "google", "Alphabet"],
      ["sp500-companies", "facebook", "Meta"],
      ["sp500-companies", "coke", "Coca-Cola"],
      ["sp500-companies", "apple", "Apple"],
      ["surgeries", "nose job", "Rhinoplasty"],
      ["surgeries", "appendix removal", "Appendectomy"],
      ["caribbean-islands", "haiti", "Hispaniola"],
      ["caribbean-islands", "st lucia", "St. Lucia"],
      ["roman-countries", "england", "United Kingdom"],
      ["roman-countries", "italy", "Italy"],
      ["games-2010s", "gta 5", "Grand Theft Auto V"],
      ["games-2010s", "skyrim", "The Elder Scrolls V: Skyrim"],
      ["nintendo-games", "zelda", "The Legend of Zelda"],
      ["nintendo-games", "mario kart", "Mario Kart 8"],
      ["sports-fouls", "travelling", "Traveling"],
      ["sports-fouls", "offsides", "Offside"],
    ];
    for (const [slug, t, want] of cases) expect(hit(vault(slug), t), `${slug}: ${t}`).toBe(want);
    const daily = (slug: string) => SEEDS.find((s) => s.slug === slug)!;
    expect(hit(daily("office-objects"), "post it notes")).toBe("Sticky notes");
    expect(hit(daily("office-objects"), "stapler")).toBe("Stapler");
    expect(hit(daily("poisonous-animals"), "rattlesnake")).toBe("Rattlesnake");
    expect(hit(daily("poisonous-animals"), "blowfish")).toBe("Pufferfish");
    expect(hit(daily("short-animals"), "zebra")).toBe("Zebra");
    expect(hit(daily("body-parts"), "kneecap")).toBe("Patella");
    expect(hit(daily("body-parts"), "hip bone")).toBe("Pelvis");
    expect(hit(daily("body-parts"), "hip")).toBe("Hip");
    expect(hit(daily("body-parts"), "feet")).toBe("Foot");
    expect(hit(daily("body-parts"), "windpipe")).toBe("Trachea");
    expect(hit(daily("gods-and-goddesses"), "thor")).toBe("Thor");
    expect(hit(daily("gods-and-goddesses"), "freyja")).toBe("Freya");
    expect(hit(daily("gods-and-goddesses"), "zeus")).toBe("Zeus");
    expect(hit(daily("short-animals"), "elephant")).toBeNull();
  });

  it("keeps every short-animals answer and alias to 5 letters or fewer", () => {
    const recs = parseAnswerBlock(SEEDS.find((s) => s.slug === "short-animals")!.answers, "short-animals");
    for (const r of recs) for (const n of [r.canonical, ...r.aliases]) expect(n.replace(/[^a-z]/gi, "").length, n).toBeLessThanOrEqual(5);
  });

  it("joins the rotation on day 45, and the retired prompts leave", () => {
    const days = (from: number, n: number, l: 1 | 2 | 3) => Array.from({ length: n }, (_, i) => slugFor(from + i, l));
    expect(days(45, 14, 1)).toContain("office-objects");
    expect(days(45, 17, 2)).toContain("short-animals");
    expect(days(45, 13, 3)).toContain("poisonous-animals");
    for (const gone of ["horse-breeds", "dinosaurs", "art-movements", "bones", "norse-myth", "gods"]) expect(days(45, 200, 3)).not.toContain(gone);
    for (const gone of ["cat-breeds", "gemstones", "cocktails", "breads-pastries"]) expect(days(45, 200, 2)).not.toContain(gone);
    expect(days(45, 200, 1)).not.toContain("herbs-spices");
    // moved prompts dig at their new level from day 45
    for (const moved of ["world-capitals", "us-presidents", "programming-languages", "gods-and-goddesses"]) expect(days(45, 30, 3)).toContain(moved);
    for (const moved of ["birds", "flowers"]) expect(days(45, 30, 2)).toContain(moved);
    expect(days(45, 30, 1)).toContain("body-parts");
    expect(days(1, 44, 1).concat(days(1, 44, 2), days(1, 44, 3)).some((s) => ["office-objects", "short-animals", "poisonous-animals"].includes(s))).toBe(false);
  });
});

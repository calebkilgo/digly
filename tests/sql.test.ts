import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";

const SQL = readFileSync(new URL("../supabase/migrations/0001_digly_core.sql", import.meta.url), "utf8");
const P = "11111111-1111-4111-8111-111111111111";
const Q = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("supabase migration", () => {
  it("applies twice and enforces the game rules in the database", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL); // idempotent

    await db.query("insert into players (id, name) values ($1, 'Rocky'), ($2, '')", [P, Q]);
    const ins = "insert into attempts (id, player_id, day, level, mode, slug, started_at, expires_at) values ($1,$2,29,1,$3,'dog-breeds',0,60000)";
    await db.query(ins, [A, P, "ranked"]);
    // a second ranked level 1 for the same day is refused, practice is fine
    await expect(db.query(ins, ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", P, "ranked"])).rejects.toMatchObject({ code: "23505" });
    await db.query(ins, ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", P, "practice"]);

    await db.query("insert into attempt_answers (attempt_id, answer_id) values ($1, 'd1'), ($1, 'd9')", [A]);
    await expect(db.query("insert into attempt_answers (attempt_id, answer_id) values ($1, 'd1')", [A])).rejects.toMatchObject({ code: "23505" });

    const bump = await db.query<{ digly_bump_submissions: number }>("select digly_bump_submissions($1)", [A]);
    expect(bump.rows[0].digly_bump_submissions).toBe(1);

    const f1 = await db.query<{ digly_finish_attempt: boolean }>("select digly_finish_attempt($1, 30000, 150, 150, 2)", [A]);
    const f2 = await db.query<{ digly_finish_attempt: boolean }>("select digly_finish_attempt($1, 31000, 999, 999, 9)", [A]);
    expect(f1.rows[0].digly_finish_attempt).toBe(true);
    expect(f2.rows[0].digly_finish_attempt).toBe(false);

    const board = await db.query<{ player_id: string; name: string; points: number; uniq: number }>("select * from digly_day_board(29, 10)");
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0]).toMatchObject({ player_id: P, name: "Rocky" });
    expect(Number(board.rows[0].points)).toBe(150);
  });
});

const SQL2 = readFileSync(new URL("../supabase/migrations/0002_rarity_accounts.sql", import.meta.url), "utf8");

describe("migration 0002", () => {
  it("adds accounts, sessions, answer stats and reject review", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL2);
    await db.exec(SQL2);
    await db.query("insert into players (id) values ($1), ($2)", [P, Q]);
    await db.query("update players set username = 'Rocky', password_hash = 'h' where id = $1", [P]);
    await expect(db.query("update players set username = 'rocky' where id = $1", [Q])).rejects.toMatchObject({ code: "23505" });

    const ins = "insert into attempts (id, player_id, day, level, mode, slug, started_at, expires_at, finished_at, points, unique_count) values ($1,$2,$3,1,'ranked','dog-breeds',0,1,1,$4,1)";
    await db.query(ins, [A, P, 5, 50]);
    await db.query(ins, ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", Q, 5, 70]);
    await db.query(ins, ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", Q, 9, 10]);
    await db.query("insert into attempt_answers (attempt_id, answer_id) values ($1,'d:pug'), ($1,'d:mudi'), ($2,'d:pug')", [A, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
    await db.query("insert into attempt_rejects (attempt_id, text) values ($1,'Kooiker'), ($2,'kooiker')", [A, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);

    const stats = await db.query<{ s: { plays: number; counts: Record<string, number> } }>("select digly_answer_stats('dog-breeds', 9) as s");
    expect(stats.rows[0].s).toEqual({ plays: 2, counts: { "d:pug": 2, "d:mudi": 1 } });
    const none = await db.query<{ s: { plays: number } }>("select digly_answer_stats('dog-breeds', 5) as s");
    expect(none.rows[0].s).toEqual({ plays: 0, counts: {} });

    const rej = await db.query<{ text: string; n: number }>("select * from digly_top_rejects('dog-breeds', 10)");
    expect(rej.rows.map((r) => [r.text, Number(r.n)])).toEqual([["kooiker", 2]]);

    // guests (no username) stay off the board
    const board = await db.query<{ name: string }>("select * from digly_day_board(5, 10)");
    expect(board.rows.map((r) => r.name)).toEqual(["Rocky"]);

    await db.query("insert into sessions (token_hash, player_id, expires_at) values ('abc', $1, now() + interval '1 day')", [P]);
  });
});

describe("migration 0003", () => {
  it("adds an admin flag that defaults to off", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL2);
    await db.exec(readFileSync(new URL("../supabase/migrations/0003_admin.sql", import.meta.url), "utf8"));
    await db.query("insert into players (id, username) values ($1, 'calebk'), ($2, 'other')", [P, Q]);
    await db.query("update public.players set is_admin = true where lower(username) = lower('CalebK')");
    const r = await db.query<{ username: string; is_admin: boolean }>("select username, is_admin from players order by username");
    expect(r.rows).toEqual([{ username: "calebk", is_admin: true }, { username: "other", is_admin: false }]);
  });
});

describe("migration 0004", () => {
  it("adds single-use reset links that go away with the player", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL2);
    const SQL4 = readFileSync(new URL("../supabase/migrations/0004_password_reset.sql", import.meta.url), "utf8");
    await db.exec(SQL4);
    await db.exec(SQL4);
    await db.query("insert into players (id, username, email) values ($1, 'Rocky', 'r@x.io')", [P]);
    await db.query("insert into password_resets (token_hash, player_id, expires_at) values ('t', $1, now() + interval '1 hour')", [P]);
    const del = await db.query<{ player_id: string }>("delete from password_resets where token_hash = 't' returning player_id");
    expect(del.rows).toEqual([{ player_id: P }]);
    const again = await db.query("delete from password_resets where token_hash = 't' returning player_id");
    expect(again.rows).toEqual([]);
    await db.query("insert into password_resets (token_hash, player_id, expires_at) values ('u', $1, now())", [P]);
    await db.query("insert into sessions (token_hash, player_id, expires_at) values ('s', $1, now())", [P]);
    await db.query("delete from players where id = $1", [P]);
    const left = await db.query<{ n: number }>("select (select count(*) from password_resets) + (select count(*) from sessions) as n");
    expect(Number(left.rows[0].n)).toBe(0);
  });
});

describe("migration 0005", () => {
  it("adds Unlimited and a purchases table that outlives deleted accounts", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    const SQL5 = readFileSync(new URL("../supabase/migrations/0005_unlimited.sql", import.meta.url), "utf8");
    await db.exec(SQL5);
    await db.exec(SQL5);
    await db.query("insert into players (id) values ($1)", [P]);
    expect((await db.query<{ unlimited: boolean }>("select unlimited from players")).rows[0].unlimited).toBe(false);
    const up = "insert into purchases (id, player_id, product, amount, currency, payment_intent, status) values ('cs_1', $1, 'unlimited', 500, 'usd', 'pi_1', 'paid') on conflict (id) do update set status = excluded.status";
    await db.query(up, [P]);
    await db.query(up, [P]);
    expect(Number((await db.query<{ n: number }>("select count(*) as n from purchases")).rows[0].n)).toBe(1);
    await expect(db.query("insert into purchases (id, product, amount, currency, status) values ('cs_2', 'unlimited', 500, 'usd', 'gift')")).rejects.toBeTruthy();
    await db.query("delete from players where id = $1", [P]);
    const left = await db.query<{ player_id: string | null }>("select player_id from purchases");
    expect(left.rows).toEqual([{ player_id: null }]);
  });
});

describe("migration 0006", () => {
  it("stores prompt ideas, keeps them when the player is deleted, and checks length", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    const SQL6 = readFileSync(new URL("../supabase/migrations/0006_prompt_suggestions.sql", import.meta.url), "utf8");
    await db.exec(SQL6);
    await db.exec(SQL6);
    await db.query("insert into players (id) values ($1)", [P]);
    await db.query("insert into prompt_suggestions (player_id, text, day) values ($1, 'Board games', 31)", [P]);
    await db.query("insert into prompt_suggestions (player_id, text, day) values (null, 'Kinds of cheese', 31)");
    await expect(db.query("insert into prompt_suggestions (text, day) values ('x', 31)")).rejects.toBeTruthy();
    await db.query("delete from players where id = $1", [P]);
    const rows = await db.query<{ player_id: string | null }>("select player_id from prompt_suggestions order by id");
    expect(rows.rows).toEqual([{ player_id: null }, { player_id: null }]);
  });
});

describe("migration 0007", () => {
  it("adds idea statuses and an admin log", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(readFileSync(new URL("../supabase/migrations/0006_prompt_suggestions.sql", import.meta.url), "utf8"));
    const SQL7 = readFileSync(new URL("../supabase/migrations/0007_admin_panel.sql", import.meta.url), "utf8");
    await db.exec(SQL7);
    await db.exec(SQL7);
    await db.query("insert into prompt_suggestions (text, day) values ('Kinds of cheese', 31)");
    expect((await db.query<{ status: string }>("select status from prompt_suggestions")).rows[0].status).toBe("new");
    await db.query("update prompt_suggestions set status = 'planned', updated_by = 'caleb', updated_at = now()");
    await expect(db.query("update prompt_suggestions set status = 'nope'")).rejects.toBeTruthy();
    await db.query("insert into admin_log (actor, action, detail) values ('caleb', 'idea_planned', 'Kinds of cheese')");
    expect(Number((await db.query<{ n: number }>("select count(*) as n from admin_log")).rows[0].n)).toBe(1);
  });
});

const SQL11 = readFileSync(new URL("../supabase/migrations/0011_speed.sql", import.meta.url), "utf8");

describe("migration 0011", () => {
  it("records a guess in one call and refuses closed or foreign attempts", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL11);
    await db.exec(SQL11); // idempotent
    await db.query("insert into players (id, name) values ($1, 'a'), ($2, 'b')", [P, Q]);
    await db.query("insert into attempts (id, player_id, day, level, mode, slug, started_at, expires_at) values ($1,$2,29,1,'ranked','dog-breeds',0,60000)", [A, P]);
    const go = async (player: string, now: number, answer: string | null, text: string, max = 400) =>
      (await db.query<{ r: string }>("select digly_submit($1,$2,$3,1500,$4,$5,$6) as r", [A, player, now, max, answer, text])).rows[0].r;

    expect(await go(P, 1000, "d:pug", "pug")).toBe("accepted");
    expect(await go(P, 1000, "d:pug", "pugs")).toBe("duplicate");
    expect(await go(P, 1000, null, "kooiker")).toBe("rejected");
    expect(await go(P, 1000, null, "kooiker")).toBe("rejected"); // repeat miss is fine
    expect(await go(Q, 1000, "d:mudi", "mudi")).toBe("closed"); // not their attempt
    expect(await go(P, 61_500, "d:mudi", "mudi")).toBe("accepted"); // inside the grace
    expect(await go(P, 61_501, "d:beagle", "beagle")).toBe("closed"); // past it
    expect(await go(P, 1000, "d:beagle", "beagle", 5)).toBe("capped"); // 6th counted submission

    const rows = await db.query<{ answer_id: string }>("select answer_id from attempt_answers where attempt_id = $1 order by seq", [A]);
    expect(rows.rows.map((r) => r.answer_id)).toEqual(["d:pug", "d:mudi"]);
    const rej = await db.query<{ text: string }>("select text from attempt_rejects where attempt_id = $1", [A]);
    expect(rej.rows.map((r) => r.text)).toEqual(["kooiker"]);

    await db.query("select digly_finish_attempt($1, 30000, 1, 1, 2)", [A]);
    expect(await go(P, 1000, "d:beagle", "beagle")).toBe("closed"); // finished
  });
});

describe("migration 0012", () => {
  it("adds Google ids, email confirmation links and the marketing opt-in", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL2);
    const SQL12 = readFileSync(new URL("../supabase/migrations/0012_accounts.sql", import.meta.url), "utf8");
    await db.exec(SQL12);
    await db.exec(SQL12); // idempotent
    await db.query("insert into players (id, username, email) values ($1, 'Rocky', 'r@x.io'), ($2, 'Gem', 'g@x.io')", [P, Q]);
    const p = await db.query<{ marketing_opt_in: boolean; email_verified_at: string | null; google_sub: string | null }>(
      "select marketing_opt_in, email_verified_at, google_sub from players where id = $1",
      [P],
    );
    expect(p.rows[0]).toEqual({ marketing_opt_in: false, email_verified_at: null, google_sub: null });

    // one Digly account per Google account, any number without one
    await db.query("update players set google_sub = 's1' where id = $1", [P]);
    await expect(db.query("update players set google_sub = 's1' where id = $1", [Q])).rejects.toMatchObject({ code: "23505" });

    await db.query("insert into email_verifications (token_hash, player_id, email, expires_at) values ('t', $1, 'r@x.io', now() + interval '1 day')", [P]);
    const used = await db.query<{ player_id: string; email: string }>("delete from email_verifications where token_hash = 't' returning player_id, email");
    expect(used.rows).toEqual([{ player_id: P, email: "r@x.io" }]);
    await db.query("insert into email_verifications (token_hash, player_id, email, expires_at) values ('u', $1, 'r@x.io', now())", [P]);
    await db.query("delete from players where id = $1", [P]);
    const left = await db.query<{ n: number }>("select count(*) as n from email_verifications");
    expect(Number(left.rows[0].n)).toBe(0);
  });
});

describe("migration 0013", () => {
  it("reports growth, prompt averages and topic segments", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL2);
    const SQL13 = readFileSync(new URL("../supabase/migrations/0013_growth_topics.sql", import.meta.url), "utf8");
    await db.exec(SQL13);
    await db.exec(SQL13);
    const L = Date.UTC(2026, 9, 20);
    const at = (d: number) => L + (d - 1) * 86_400_000 + 3_600_000;
    await db.query("insert into players (id) values ($1), ($2)", [P, Q]);
    const ins = "insert into attempts (id, player_id, day, level, mode, slug, started_at, expires_at, finished_at, points) values ($1,$2,$3,$4,'practice',$5,$6,$6,$6,$7)";
    let n = 0;
    const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    for (let i = 0; i < 3; i++) {
      await db.query(ins, [id(), P, 1, 1, "fruits", at(1), 300]);
      await db.query(ins, [id(), Q, 1, 1, "fruits", at(1), 100]);
      await db.query(ins, [id(), P, 1, 3, "rivers", at(1), 100]);
      await db.query(ins, [id(), Q, 1, 3, "rivers", at(1), 300]);
    }
    await db.query(ins, [id(), P, 2, 1, "fruits", at(2), 200]);

    const g = await db.query<Record<string, number>>("select * from digly_growth($1, 1, 3)", [L]);
    expect(g.rows.map((r) => [r.day, r.players, r.new_players, r.back_d1])).toEqual([
      [1, 2, 2, 1],
      [2, 1, 0, 0],
      [3, 0, 0, 0],
    ]);

    const b = await db.query<{ slug: string; level: number; avg_points: number; plays: number }>("select * from digly_prompt_baselines() order by slug");
    expect(b.rows[0]).toMatchObject({ slug: "fruits", level: 1, plays: 7 });

    const seg = await db.query<{ topic: string; players: number; plays: number }>("select * from digly_topic_segments($1, 3)", [
      JSON.stringify({ fruits: "food", rivers: "geography" }),
    ]);
    expect(seg.rows).toEqual([
      { topic: "food", players: 1, plays: 7 },
      { topic: "geography", players: 1, plays: 6 },
    ]);
  });
});

describe("migration 0014", () => {
  it("adds start days and deep to answer edits, and the review decisions table", async () => {
    const db = new PGlite();
    await db.exec(SQL);
    await db.exec(SQL2);
    const m = (n: string) => readFileSync(new URL(`../supabase/migrations/${n}`, import.meta.url), "utf8");
    await db.exec(m("0008_answer_edits.sql"));
    await db.query("insert into answer_edits (slug, key, action, name, actor) values ('fruits', 'tomato', 'remove', 'Tomato', 'boss')");
    await db.exec(m("0014_review.sql"));
    await db.exec(m("0014_review.sql"));
    const old = await db.query<{ effective_day: number | null; deep: boolean }>("select effective_day, deep from answer_edits");
    expect(old.rows).toEqual([{ effective_day: null, deep: false }]);
    await db.query("insert into answer_edits (slug, key, action, name, actor, effective_day, deep) values ('fruits', 'salak', 'add', 'Salak', 'boss', 41, true)");
    await db.query("insert into review_decisions (change_id, slug, status, actor) values ('fruits-1', 'fruits', 'approved', 'boss')");
    await expect(db.query("insert into review_decisions (change_id, slug, status, actor) values ('fruits-2', 'fruits', 'maybe', 'boss')")).rejects.toMatchObject({ code: "23514" });
    const d = await db.query<{ published_at: string | null }>("select published_at from review_decisions");
    expect(d.rows).toEqual([{ published_at: null }]);
  });
});

describe("migration 0015", () => {
  it("creates the plan overrides table, one pick per day and level", async () => {
    const db = new PGlite();
    const m = (n: string) => readFileSync(new URL(`../supabase/migrations/${n}`, import.meta.url), "utf8");
    await db.exec(m("0015_plan.sql"));
    await db.exec(m("0015_plan.sql"));
    await db.query("insert into plan_overrides (day, level, slug, actor) values (46, 2, 'dances', 'caleb')");
    await db.query("insert into plan_overrides (day, level, slug, actor) values (46, 2, 'cheeses', 'caleb') on conflict (day, level) do update set slug = excluded.slug");
    expect((await db.query("select day, level, slug from plan_overrides")).rows).toEqual([{ day: 46, level: 2, slug: "cheeses" }]);
    await expect(db.query("insert into plan_overrides (day, level, slug, actor) values (46, 4, 'x', 'y')")).rejects.toThrow();
  });
});

describe("migration 0016", () => {
  it("counts corrections per prompt and spelling, and keeps blocks", async () => {
    const db = new PGlite();
    const m = (n: string) => readFileSync(new URL(`../supabase/migrations/${n}`, import.meta.url), "utf8");
    await db.exec(m("0016_corrections.sql"));
    await db.exec(m("0016_corrections.sql"));
    await db.query("select digly_log_correction('dog-breeds', 'beagel', 'dog-breeds:beagle', 'typo')");
    await db.query("select digly_log_correction('dog-breeds', 'beagel', 'dog-breeds:beagle', 'typo')");
    await db.query("select digly_log_correction('fruits', 'beagel', 'fruits:bagel', 'typo')");
    await db.query("update corrections set blocked = true where slug = 'dog-breeds' and text = 'beagel'");
    await db.query("select digly_log_correction('dog-breeds', 'beagel', 'dog-breeds:beagle', 'typo')");
    const r = await db.query("select slug, n, blocked from corrections order by slug");
    expect(r.rows).toEqual([
      { slug: "dog-breeds", n: 3, blocked: true },
      { slug: "fruits", n: 1, blocked: false },
    ]);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { DigEngine } from "@/game/engine/engine";
import { MemoryStore } from "@/game/engine/memoryStore";
import { dayStart } from "@/game/rules/schedule";
import { GROUP } from "@/game/data/rotation";
import { pick, planDay, upcoming } from "@/server/plan";
import { interaction, render, signedByDiscord } from "@/server/discord";

const TODAY = 50;
let clock = dayStart(TODAY) + 9 * 3_600_000;
let store: MemoryStore;
let eng: DigEngine;

beforeEach(() => {
  clock = dayStart(TODAY) + 9 * 3_600_000;
  store = new MemoryStore();
  eng = new DigEngine(store, { now: () => clock });
  process.env.DISCORD_FOUNDER_ROLE_ID = "founder-role";
});

async function err(p: Promise<unknown>) {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as Error).message;
  }
}

describe("picking upcoming prompts", () => {
  it("shows the next 3 days, each with three different groups and only valid options", async () => {
    const days = await upcoming(eng);
    expect(days.map((d) => d.day)).toEqual([51, 52, 53]);
    for (const d of days) {
      expect(new Set(d.slots.map((s) => s.group)).size).toBe(3);
      for (const s of d.slots) {
        expect(s.options[0].slug).toBe(s.slug);
        expect(s.options.length).toBeLessThanOrEqual(25);
        const others = d.slots.filter((o) => o.level !== s.level).map((o) => o.group);
        for (const o of s.options.slice(1)) expect(others, `${d.day} L${s.level} ${o.slug}`).not.toContain(o.group);
        expect(s.samples.length).toBe(3);
      }
    }
  });

  it("a pick replaces that day's prompt in the game, and only that day", async () => {
    const before = await planDay(eng, 52);
    const choice = before.slots[0].options[1].slug;
    const nextDay = (await planDay(eng, 53)).slots[0].slug;
    const after = await pick(eng, "caleb", 52, 1, choice);
    expect(after.slots[0]).toMatchObject({ slug: choice, picked: true });
    expect((await planDay(eng, 53)).slots[0].slug).toBe(nextDay);
    // the game digs it when the day comes
    clock = dayStart(52) + 60_000;
    const st = await eng.start("p1", 52, 1, "ranked");
    expect(st.challenge.id).toBe(`52:1:${choice}`);
    // and it can't be changed any more
    expect(await err(pick(eng, "caleb", 52, 1, before.slots[0].slug))).toMatch(/Only the next 3 days/);
  });

  it("locks 15 minutes before a day opens, and refuses past, far-off or invalid picks", async () => {
    const d = await planDay(eng, 51);
    const ok = d.slots[1].options[1]?.slug;
    expect(await err(pick(eng, "caleb", 50, 1, d.slots[0].slug))).toMatch(/next 3 days/);
    expect(await err(pick(eng, "caleb", 54, 1, d.slots[0].slug))).toMatch(/next 3 days/);
    expect(await err(pick(eng, "caleb", 51, 1, "not-a-prompt"))).toMatch(/can't go there/);
    // a prompt from the same group as another that day
    const clash = Object.keys(GROUP).find((s) => GROUP[s] === d.slots[2].group && s !== d.slots[2].slug)!;
    expect(await err(pick(eng, "caleb", 51, 1, clash))).toMatch(/can't go there/);
    clock = dayStart(51) - 14 * 60_000;
    expect((await planDay(eng, 51)).locked).toBe(true);
    expect(await err(pick(eng, "caleb", 51, 2, ok))).toMatch(/locked/);
  });
});

describe("Discord", () => {
  const press = (day: number, level: number, slug: string, roles: string[]) => ({
    type: 3,
    data: { custom_id: `plan:${day}:${level}`, values: [slug] },
    member: { roles, user: { username: "tommy" } },
  });

  it("answers Discord's endpoint check", async () => {
    expect(await interaction(eng, { type: 1 })).toEqual({ type: 1 });
  });

  it("only founders can change a prompt", async () => {
    const d = await planDay(eng, 52);
    const choice = d.slots[2].options[1].slug;
    const no = await interaction(eng, press(52, 3, choice, ["someone-else"]));
    expect(no).toMatchObject({ type: 4, data: { flags: 64, content: "Only founders can change prompts." } });
    expect((await planDay(eng, 52)).slots[2].slug).toBe(d.slots[2].slug);
    const yes = (await interaction(eng, press(52, 3, choice, ["founder-role"]))) as { type: number; data: { content: string } };
    expect(yes.type).toBe(7);
    expect(yes.data.content).toContain("Level 3 changed by tommy");
    expect(yes.data.content).toContain("## ⛏️ Digly #052");
    expect((await planDay(eng, 52)).slots[2].slug).toBe(choice);
    expect((await store.listAdminLog(5))[0]).toMatchObject({ actor: "discord:tommy", action: "plan_pick" });
  });

  it("tells the presser privately when a pick isn't allowed", async () => {
    const r = await interaction(eng, press(50, 1, "fruits", ["founder-role"]));
    expect(r).toMatchObject({ type: 4, data: { flags: 64 } });
  });

  it("renders a dropdown per level, disabled once locked", async () => {
    const m = render(await planDay(eng, 51));
    expect(m.components).toHaveLength(3);
    for (const row of m.components) {
      const sel = row.components[0];
      expect(sel.options.filter((o) => o.default)).toHaveLength(1);
      expect(sel.disabled).toBe(false);
    }
    clock = dayStart(51) - 60_000;
    expect(render(await planDay(eng, 51)).components.every((r) => r.components[0].disabled)).toBe(true);
  });

  it("only accepts requests Discord signed", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const raw = publicKey.export({ format: "jwk" }).x!;
    process.env.DISCORD_PUBLIC_KEY = Buffer.from(raw, "base64url").toString("hex");
    const body = JSON.stringify({ type: 1 });
    const ts = "1700000000";
    const sig = sign(null, Buffer.from(ts + body), privateKey).toString("hex");
    expect(signedByDiscord(body, sig, ts)).toBe(true);
    expect(signedByDiscord(body + " ", sig, ts)).toBe(false);
    expect(signedByDiscord(body, sig, "1700000001")).toBe(false);
    expect(signedByDiscord(body, null, ts)).toBe(false);
    expect(signedByDiscord(body, "zz", ts)).toBe(false);
  });
});

describe("routes", () => {
  it("the cron route needs Vercel's secret", async () => {
    const { GET } = await import("@/app/api/cron/discord-plan/route");
    delete process.env.CRON_SECRET;
    expect((await GET(new Request("http://x/api/cron/discord-plan"))).status).toBe(401);
    process.env.CRON_SECRET = "s3cret";
    expect((await GET(new Request("http://x/api/cron/discord-plan", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
  });

  it("the interactions route turns away unsigned requests and answers signed pings", async () => {
    const { POST } = await import("@/app/api/discord/interactions/route");
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    process.env.DISCORD_PUBLIC_KEY = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("hex");
    const body = JSON.stringify({ type: 1 });
    expect((await POST(new Request("http://x", { method: "POST", body }))).status).toBe(401);
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = sign(null, Buffer.from(ts + body), privateKey).toString("hex");
    const ok = await POST(new Request("http://x", { method: "POST", body, headers: { "x-signature-ed25519": sig, "x-signature-timestamp": ts } }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ type: 1 });
  });
});

describe("posting to Discord", () => {
  it("explains a refused post instead of failing with a 500", async () => {
    Object.assign(process.env, { DISCORD_BOT_TOKEN: "t", DISCORD_PUBLIC_KEY: "a".repeat(64), DISCORD_CHANNEL_ID: "123", DISCORD_FOUNDER_ROLE_ID: "founder-role" });
    const { postUpcoming } = await import("@/server/discord");
    const real = globalThis.fetch;
    const cases: [number, unknown, RegExp][] = [
      [401, { message: "401: Unauthorized", code: 0 }, /bot token/],
      [403, { message: "Missing Access", code: 50001 }, /can't see the channel/],
      [403, { message: "Missing Permissions", code: 50013 }, /isn't allowed to post/],
      [404, { message: "Unknown Channel", code: 10003 }, /doesn't know that channel/],
      [400, { message: "Invalid Form Body", code: 50035 }, /Invalid Form Body/],
    ];
    try {
      for (const [status, body, want] of cases) {
        globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
        const e = await postUpcoming(eng).catch((x) => x);
        expect(e.code, String(status)).toBe("bad_request");
        expect(e.message).toMatch(want);
      }
      let sent = 0;
      globalThis.fetch = (async (_url: string, init: RequestInit) => {
        const m = JSON.parse(String(init.body));
        expect(m.components).toHaveLength(3);
        sent++;
        return new Response("{}", { status: 200 });
      }) as typeof fetch;
      expect(await postUpcoming(eng)).toBe(3);
      expect(sent).toBe(3);
    } finally {
      globalThis.fetch = real;
    }
  });
});

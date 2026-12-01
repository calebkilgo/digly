import "server-only";
import { createPublicKey, verify } from "node:crypto";
import type { DigEngine } from "@/game/engine/engine";
import { formatChallengeNumber } from "@/game/rules/schedule";
import { LEVELS } from "@/game/rules/levels";
import { GameError } from "@/game/service/types";
import { pick, upcoming, type PlanDay } from "./plan";

// The daily Discord post of the next few days' prompts, with a dropdown per
// level that founders can use to change them. Needs a Discord app with a bot:
//   DISCORD_BOT_TOKEN        the bot's token (secret)
//   DISCORD_PUBLIC_KEY       the app's public key, from General Information
//   DISCORD_CHANNEL_ID       the private channel it posts in
//   DISCORD_FOUNDER_ROLE_ID  only members with this role can change prompts
// and the app's Interactions Endpoint URL set to https://<site>/api/discord/interactions

const API = "https://discord.com/api/v10";

export function discordReady() {
  return !!(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_PUBLIC_KEY && process.env.DISCORD_CHANNEL_ID && process.env.DISCORD_FOUNDER_ROLE_ID);
}

// Discord signs every request; anything that doesn't check out is rejected.
export function signedByDiscord(body: string, signature: string | null, timestamp: string | null) {
  const hex = process.env.DISCORD_PUBLIC_KEY;
  if (!hex || !signature || !timestamp || !/^[0-9a-f]{64}$/i.test(hex) || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(hex, "hex").toString("base64url") }, format: "jwk" });
    return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}

const sec = (ms: number) => Math.floor(ms / 1000);

export function render(p: PlanDay, note?: string) {
  const date = new Date(p.opensAt).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const opens = sec(p.opensAt);
  const lines = [
    `## ⛏️ Digly ${formatChallengeNumber(p.day)} · ${date}`,
    p.locked ? "-# 🔒 Locked. This dig opens in under 15 minutes or has started." : `-# Opens <t:${opens}:f> (<t:${opens}:R>) · changes lock 15 minutes before`,
    "",
  ];
  for (const s of p.slots) {
    const lv = LEVELS[s.level - 1];
    const tags = [`\`${s.group}\``, s.picked ? "✏️ picked" : "", s.from.startsWith("Bonus") ? `from ${s.from}` : ""].filter(Boolean).join(" · ");
    lines.push(`**Level ${s.level}** · ${lv.name} · x${lv.mult}`);
    lines.push(`> ### ${s.title}`);
    lines.push(`> ${tags} · ${s.answers} answers`);
    lines.push(`> -# e.g. ${s.samples.join(", ")}`);
    lines.push("");
  }
  if (note) lines.push(`-# ${note}`);
  return {
    content: lines.join("\n").trim(),
    allowed_mentions: { parse: [] },
    components: p.slots.map((s) => ({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `plan:${p.day}:${s.level}`,
          placeholder: `Change level ${s.level} (${s.title})`.slice(0, 150),
          disabled: p.locked,
          options: s.options.map((o) => ({
            label: o.title.slice(0, 100),
            value: o.slug,
            description: `${o.from} · ${o.group} · ${o.answers} answers`.slice(0, 100),
            default: o.slug === s.slug,
          })),
        },
      ],
    })),
  };
}

// Posts one message per upcoming day. Run by the daily cron and the admin tab.
export async function postUpcoming(engine: DigEngine) {
  if (!discordReady()) throw new GameError("not_open", "Discord isn't set up (see src/server/discord.ts).");
  const days = await upcoming(engine);
  for (const p of days) {
    const res = await fetch(`${API}/channels/${process.env.DISCORD_CHANNEL_ID}/messages`, {
      method: "POST",
      headers: { authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, "content-type": "application/json", "user-agent": "DiscordBot (https://www.digly.io, 1.0)" },
      body: JSON.stringify(render(p)),
    });
    if (!res.ok) throw new GameError("bad_request", whyRefused(res.status, await res.text()));
  }
  return days.length;
}

// Discord's refusal in words an admin can act on (shown in the Schedule tab).
function whyRefused(status: number, body: string) {
  let code = 0;
  let message = "";
  try {
    ({ code = 0, message = "" } = JSON.parse(body));
  } catch {}
  if (status === 401) return "Discord didn't accept the bot token. Reset it on the Bot page, paste it into DISCORD_BOT_TOKEN in Vercel, and redeploy.";
  if (code === 50001) return "The bot can't see the channel. Open the channel's settings, Permissions, add the Digly bot, and allow View Channel and Send Messages.";
  if (code === 50013) return "The bot can see the channel but isn't allowed to post. Allow Send Messages for the Digly bot in the channel's permissions.";
  if (code === 10003) return "Discord doesn't know that channel. Right-click the channel, Copy Channel ID, put it in DISCORD_CHANNEL_ID in Vercel, and redeploy.";
  return `Discord refused the post (${status}${code ? `, code ${code}` : ""}${message ? `: ${message}` : ""}).`;
}

const reply = (content: string) => ({ type: 4, data: { content, flags: 64 } }); // only the presser sees it

interface Interaction {
  type: number;
  data?: { custom_id?: string; values?: string[] };
  member?: { roles?: string[]; user?: { username?: string } };
}

export async function interaction(engine: DigEngine, i: Interaction) {
  if (i.type === 1) return { type: 1 }; // Discord's check that the endpoint works
  if (i.type !== 3) return reply("Not something this bot does.");
  const m = /^plan:(\d+):([123])$/.exec(i.data?.custom_id ?? "");
  if (!m) return reply("Not something this bot does.");
  const founder = process.env.DISCORD_FOUNDER_ROLE_ID;
  if (!founder || !i.member?.roles?.includes(founder)) return reply("Only founders can change prompts.");
  const slug = String(i.data?.values?.[0] ?? "");
  const who = `discord:${i.member.user?.username ?? "founder"}`;
  try {
    const p = await pick(engine, who, Number(m[1]), Number(m[2]), slug);
    await engine.storeRef().addAdminLog({ actor: who, action: "plan_pick", detail: `day ${p.day} level ${m[2]}: ${slug}`, at: Date.now() });
    return { type: 7, data: render(p, `✏️ Level ${m[2]} changed by ${i.member.user?.username ?? "a founder"}`) };
  } catch (e) {
    return reply(e instanceof GameError ? e.message : "Couldn't change it. Try again.");
  }
}

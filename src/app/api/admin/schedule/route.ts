import { getEngine, handle, intParam, limit, readJson, requireAdminPlayer, requireSameOrigin } from "@/server/game";
import { pick, upcoming } from "@/server/plan";
import { discordReady, postUpcoming } from "@/server/discord";
import { GameError } from "@/game/service/types";

// GET /api/admin/schedule -> the next few days' prompts and what each can change to
export async function GET() {
  return handle(async () => {
    await requireAdminPlayer();
    return { days: await upcoming(getEngine().engine), discord: discordReady() };
  });
}

// POST /api/admin/schedule
//   {action: "pick", day, level, slug}   change one prompt
//   {action: "post"}                     post the next few days to Discord now
export async function POST(req: Request) {
  return handle(async () => {
    await requireSameOrigin(req);
    const me = await requireAdminPlayer();
    limit(`admin:${me.id}`, 120, 60_000);
    const body = await readJson(req);
    const { engine } = getEngine();
    if (body.action === "pick") {
      const day = intParam(body.day);
      const level = intParam(body.level);
      const slug = String(body.slug ?? "");
      if (day === undefined || level === undefined) throw new GameError("bad_request", "Bad request");
      await pick(engine, me.username, day, level, slug);
      await engine.storeRef().addAdminLog({ actor: me.username, action: "plan_pick", detail: `day ${day} level ${level}: ${slug}`, at: Date.now() });
    } else if (body.action === "post") {
      const n = await postUpcoming(engine);
      await engine.storeRef().addAdminLog({ actor: me.username, action: "plan_posted", detail: `${n} days`, at: Date.now() });
    } else throw new GameError("bad_request", "Bad request");
    return { days: await upcoming(engine), discord: discordReady() };
  });
}

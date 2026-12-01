import { getEngine, handle, limit, readJson, requireAdminPlayer, requireSameOrigin } from "@/server/game";
import { decide, publish, reviewOverview, reviewSet, tryAnswers } from "@/server/review";
import { GameError } from "@/game/service/types";

// GET /api/admin/review             -> every prompt with proposed changes, and counts
// GET /api/admin/review?slug=fruits -> that prompt's changes, findings and tier ladder
export async function GET(req: Request) {
  return handle(async () => {
    await requireAdminPlayer();
    const { engine } = getEngine();
    const slug = new URL(req.url).searchParams.get("slug");
    return slug ? reviewSet(engine, slug) : { sets: await reviewOverview(engine) };
  });
}

// POST /api/admin/review
//   {action: "decide", slug, ids: [...], status: "approved"|"denied"|"pending", note?}
//   {action: "try", slug, texts: [...]}  each answer against today's list and the proposed one
//   {action: "publish", slug}            approved changes start on the next game day
export async function POST(req: Request) {
  return handle(async () => {
    await requireSameOrigin(req);
    const me = await requireAdminPlayer();
    limit(`admin:${me.id}`, 120, 60_000);
    const body = await readJson(req);
    const slug = String(body.slug ?? "");
    const { engine } = getEngine();
    const store = engine.storeRef();
    if (body.action === "decide") {
      const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 500) : [];
      const status = body.status === "approved" || body.status === "denied" || body.status === "pending" ? body.status : null;
      if (!ids.length || !status) throw new GameError("bad_request", "Bad request");
      await decide(engine, me.username, slug, ids, status, typeof body.note === "string" ? body.note : undefined);
      await store.addAdminLog({ actor: me.username, action: `review_${status}`, detail: `${slug}: ${ids.length === 1 ? ids[0] : `${ids.length} changes`}`, at: Date.now() });
      return reviewSet(engine, slug);
    }
    if (body.action === "try") {
      const texts = Array.isArray(body.texts) ? body.texts.map((t: unknown) => String(t).slice(0, 80)).filter(Boolean) : [];
      return { results: await tryAnswers(engine, slug, texts) };
    }
    if (body.action === "publish") {
      const out = await publish(engine, me.username, slug);
      await store.addAdminLog({ actor: me.username, action: "review_publish", detail: `${slug}: ${out.published.length} published, starting day ${out.from}`, at: Date.now() });
      return { ...out, set: await reviewSet(engine, slug) };
    }
    throw new GameError("bad_request", "Unknown action");
  });
}

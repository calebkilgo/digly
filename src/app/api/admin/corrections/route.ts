import { getEngine, handle, limit, readJson, requireAdminPlayer, requireSameOrigin } from "@/server/game";
import { GameError } from "@/game/service/types";

// GET /api/admin/corrections?slug=dog-breeds -> what autocorrect turned into answers there
export async function GET(req: Request) {
  return handle(async () => {
    await requireAdminPlayer();
    const slug = new URL(req.url).searchParams.get("slug");
    if (!slug) throw new GameError("bad_request", "Pick a category");
    return { slug, corrections: await getEngine().engine.corrections(slug) };
  });
}

// POST /api/admin/corrections {slug, text, blocked}  block a bad correction, or unblock it
export async function POST(req: Request) {
  return handle(async () => {
    await requireSameOrigin(req);
    const me = await requireAdminPlayer();
    limit(`admin:${me.id}`, 60, 60_000);
    const body = await readJson(req);
    const slug = String(body.slug ?? "");
    const blocked = body.blocked !== false;
    const { engine } = getEngine();
    const text = await engine.blockCorrection(slug, String(body.text ?? ""), blocked);
    await engine.storeRef().addAdminLog({ actor: me.username, action: blocked ? "correction_blocked" : "correction_unblocked", detail: `${slug}: ${text}`, at: Date.now() });
    return { ok: true };
  });
}

import { NextResponse } from "next/server";
import { getEngine } from "@/server/game";
import { postUpcoming } from "@/server/discord";

export const runtime = "nodejs";

// GET /api/cron/discord-plan: Vercel's daily cron (vercel.json). Vercel sends
// CRON_SECRET as a bearer token; without it set, nothing runs.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new NextResponse("unauthorized", { status: 401 });
  try {
    const { engine } = getEngine();
    const n = await postUpcoming(engine);
    await engine.storeRef().addAdminLog({ actor: "cron", action: "plan_posted", detail: `${n} days`, at: Date.now() });
    return NextResponse.json({ posted: n });
  } catch (e) {
    console.error("discord cron", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { getEngine } from "@/server/game";
import { interaction, signedByDiscord } from "@/server/discord";

export const runtime = "nodejs";

// POST /api/discord/interactions: Discord sends dropdown picks here.
export async function POST(req: Request) {
  const body = await req.text();
  if (!signedByDiscord(body, req.headers.get("x-signature-ed25519"), req.headers.get("x-signature-timestamp"))) {
    return new NextResponse("invalid request signature", { status: 401 });
  }
  try {
    return NextResponse.json(await interaction(getEngine().engine, JSON.parse(body)));
  } catch (e) {
    console.error("discord interaction", e);
    return NextResponse.json({ type: 4, data: { content: "Something went wrong.", flags: 64 } });
  }
}

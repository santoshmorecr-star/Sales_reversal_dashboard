import { NextResponse } from "next/server";
import { startLogin, errText, PANELS, PanelId } from "@/lib/mcp";
import { APP_URL } from "@/lib/oauth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const maxDuration = 60;

// /api/auth/login?panel=CR_GLB  -> sends you to the panel's login page
export async function GET(req: Request) {
  const panel = new URL(req.url).searchParams.get("panel") as PanelId;
  if (!(panel in PANELS)) return NextResponse.json({ error: "Unknown panel" }, { status: 400 });
  try {
    const url = await startLogin(panel);
    const res = NextResponse.redirect(url ?? `${APP_URL}/?signed_in=1`);
    // Remember which panel is signing in, in case the panel's login page drops the state value
    res.cookies.set("crd_pending", panel, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
    return res;
  } catch (e) {
    const msg = errText(e);
    return NextResponse.redirect(`${APP_URL}/?auth_error=${encodeURIComponent(`${panel}: ${msg}`.slice(0, 300))}`);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { finishLogin, errText, PANELS, PanelId } from "@/lib/mcp";
import { APP_URL } from "@/lib/oauth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const maxDuration = 60;

const back = (qs: string) => {
  const res = NextResponse.redirect(`${APP_URL}/?${qs}`);
  res.cookies.set("crd_pending", "", { path: "/", maxAge: 0 });
  return res;
};

// The panel's login page sends you back here with ?code=...&state=<panel>
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const panel = (q.get("state") || req.cookies.get("crd_pending")?.value) as PanelId;
  const code = q.get("code");
  if (!panel || !(panel in PANELS) || !code) {
    const why = q.get("error_description") || q.get("error") || "The login did not return a code. Click Sign in again.";
    return back(`auth_error=${encodeURIComponent(why.slice(0, 300))}`);
  }
  try {
    await finishLogin(panel, code);
    return back("signed_in=1");
  } catch (e) {
    const msg = errText(e);
    return back(`auth_error=${encodeURIComponent(`${panel}: ${msg}`.slice(0, 300))}`);
  }
}

import { NextResponse } from "next/server";
import { pollOnce } from "@/lib/poller";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const maxDuration = 60;

// Called every minute (Vercel Cron on a paid plan, or any free pinger) so that new reversals get their
// "noticed" time even when nobody has the dashboard open.
// Authorise with the header  Authorization: Bearer <CRON_SECRET>  (Vercel Cron adds it) or ?secret=<CRON_SECRET>.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  const given = req.headers.get("authorization") === `Bearer ${secret}` || new URL(req.url).searchParams.get("secret") === secret;
  if (!given) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  await pollOnce();
  return NextResponse.json({ ok: true, at: new Date().toISOString() });
}

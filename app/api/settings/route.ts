import { NextResponse } from "next/server";
import { readSettings, writeSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const DEFAULT_MATCH = "Sales Reversal Credit for Failure of Transaction";

export async function GET() {
  const s = await readSettings();
  return NextResponse.json({ match: s.match ?? "", defaultMatch: process.env.REVERSAL_MATCH ?? DEFAULT_MATCH, tools: s.tools ?? {}, discovered: s.discovered ?? {} });
}

// POST { match?: string | null, tool?: { panel: string, name: string | null } }
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const next = await writeSettings((s) => {
    const out = { ...s, tools: { ...(s.tools ?? {}) }, discovered: { ...(s.discovered ?? {}) } };
    if ("match" in body) {
      const m = typeof body.match === "string" ? body.match.trim().slice(0, 200) : "";
      if (m) out.match = m; else delete out.match;
    }
    if (body.tool && typeof body.tool.panel === "string") {
      if (body.tool.name) out.tools[body.tool.panel] = String(body.tool.name).slice(0, 200);
      else { delete out.tools[body.tool.panel]; delete out.discovered[body.tool.panel]; }
    }
    return out;
  });
  return NextResponse.json({ ok: true, match: next.match ?? "", tools: next.tools ?? {} });
}

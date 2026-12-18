import { NextResponse } from "next/server";
import { listTools, NeedsLoginError, errText, PanelId } from "@/lib/mcp";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const maxDuration = 60;

// Visit /api/tools?panel=CR_IND to see tool names and input schemas.
export async function GET(req: Request) {
  const panel = (new URL(req.url).searchParams.get("panel") || "CR_IND") as PanelId;
  try {
    const tools = await listTools(panel);
    return NextResponse.json(tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })));
  } catch (e) {
    if (e instanceof NeedsLoginError) {
      return NextResponse.json({ error: `Sign in first: open /api/auth/login?panel=${panel}` }, { status: 401 });
    }
    return NextResponse.json({ error: errText(e) }, { status: 502 });
  }
}

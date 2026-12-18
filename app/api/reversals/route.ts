import { NextResponse } from "next/server";
import { DISPLAY_TZ_MIN, errText, fetchReversals, makeWin, PANELS, PanelId, PanelResult, Row } from "@/lib/mcp";
import { settingsVersion } from "@/lib/settings";
import { stampDetected } from "@/lib/seen";
import { addDays, dateInZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const maxDuration = 60;

const LIVE_TTL_MS = 20_000;
const cache = new Map<string, { at: number; res: PanelResult }>();
const inflight = new Map<string, Promise<PanelResult>>();

async function load(panel: PanelId, hours: number, fromDate: string, toDate: string, today: string, debug: boolean, refresh: boolean): Promise<PanelResult> {
  const v = await settingsVersion();
  const key = `v${v}:${panel}:${hours === 168 ? "7d" : "1d"}:${today}:${debug}`;
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < LIVE_TTL_MS) return hit.res;
  const running = inflight.get(key);
  if (running) return running;
  // The panel works out the dates itself from its own period names; the 7-day view also adds "today"
  // (in case the panel's "previous 7 days" stops at yesterday). Shorter views use today + yesterday.
  const win = {
    ...makeWin(fromDate, toDate, PANELS[panel].tzMin),
    periods: hours === 168 ? ["previous_7_days", "today"] : ["today", "yesterday"],
    enrich: hours !== 168,
  };
  const p = fetchReversals(panel, win, debug)
    .catch((e): PanelResult => ({ ok: false, rows: [], matched: false, error: errText(e) }))
    .then((res) => { if (res.ok) cache.set(key, { at: Date.now(), res }); return res; })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

const PERIODS = [3, 6, 12, 24, 168];

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const panelParam = q.get("panel") || "ALL";
  const debug = q.get("debug") === "1";
  const refresh = q.get("refresh") === "1";
  const includeUnknown = q.get("unknown") === "1";
  const hours = PERIODS.includes(Number(q.get("hours"))) ? Number(q.get("hours")) : 24;
  const panels: PanelId[] = panelParam === "ALL" ? ["CR_IND", "CR_GLB"] : [panelParam as PanelId];

  const now = new Date();
  const today = dateInZone(now, DISPLAY_TZ_MIN);
  const yesterday = addDays(today, -1);
  // The panel works in whole days: ask for every day the period touches
  const fromDate = hours === 168 ? addDays(today, -6) : dateInZone(new Date(now.getTime() - hours * 3600_000), DISPLAY_TZ_MIN);
  const toDate = today;
  const cut = now.getTime() - hours * 3600_000;

  const results = await Promise.all(panels.map((p) => load(p, hours, fromDate, toDate, today, debug, refresh)));
  let warning = "";
  let stamped: Row[][];
  try {
    stamped = await Promise.all(
      panels.map(async (p, i) => (results[i].ok ? stampDetected(p, results[i].rows.map((r) => ({ ...r })), today, yesterday, true) : [] as Row[]))
    );
  } catch (e) {
    // Storage problem: still show the reversals, but "noticed" times cannot be recorded
    warning = errText(e);
    stamped = results.map((r) => (r.ok ? r.rows.map((x) => ({ ...x })) : []));
  }

  // 7 days: every reversal dated in those 7 days. Shorter periods: reversals whose time is known
  // (the panel's own time if it gives one, otherwise when this dashboard first noticed it).
  const unknown: Record<string, number> = {};
  const kept: Row[][] = stamped.map((rows, i) => {
    if (hours === 168) return rows;
    let unk = 0;
    const out = rows.filter((r) => {
      const t = r.exactTime ?? (r.dateOnly ? r.detectedAt : r.time);
      if (t) return Date.parse(t) >= cut;
      unk++;
      return includeUnknown;
    });
    unknown[panels[i]] = unk;
    return out;
  });

  const rows = kept.flat().sort((a, b) => (b.date || "").localeCompare(a.date || "") || Number(b.id) - Number(a.id));
  const status: Record<string, Omit<PanelResult, "rows"> & { count: number }> = {};
  panels.forEach((p, i) => {
    const { rows: _r, ...rest } = results[i];
    void _r;
    status[p] = { ...rest, count: kept[i].length };
  });

  return NextResponse.json({ fetchedAt: now.toISOString(), hours, fromDate, toDate, today, tzMin: DISPLAY_TZ_MIN, rows, status, unknown, warning });
}

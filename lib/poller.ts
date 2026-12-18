import { DISPLAY_TZ_MIN, fetchReversals, makeWin, PANELS, PanelId } from "./mcp";
import { stampDetected } from "./seen";
import { addDays, dateInZone } from "./time";

// Checks both panels every minute while the server runs, so "noticed at" times are recorded
// even when nobody has the dashboard open.
const EVERY_MS = 60_000;

export async function pollOnce() {
  const now = new Date();
  const today = dateInZone(now, DISPLAY_TZ_MIN);
  const yesterday = addDays(today, -1);
  for (const panel of Object.keys(PANELS) as PanelId[]) {
    try {
      const res = await fetchReversals(panel, { ...makeWin(yesterday, today, PANELS[panel].tzMin), periods: ["today", "yesterday"], enrich: true });
      if (res.ok) await stampDetected(panel, res.rows.map((r) => ({ ...r })), today, yesterday, true);
    } catch { /* try again next minute */ }
  }
}

export function startPoller() {
  const g = globalThis as { __crdPoller?: ReturnType<typeof setInterval> };
  if (g.__crdPoller || process.env.VERCEL) return; // on Vercel the /api/cron route does this job
  setTimeout(pollOnce, 5_000);
  g.__crdPoller = setInterval(pollOnce, EVERY_MS);
}

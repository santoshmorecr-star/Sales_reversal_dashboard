import { getJSON, locked, setJSON } from "./store";

// The panel gives only the DATE of each reversal. This remembers when the dashboard FIRST noticed each one,
// which is the closest real timestamp available for the 3/6/12/24-hour views.
type Entry = [string, string | null]; // [panel date, noticed-at ISO, or null when it was already there at the first look]
type Store = Record<string, { seeded: boolean; ids: Record<string, Entry> }>;

export function stampDetected<T extends { id: string; date: string; detectedAt?: string | null }>(
  panel: string, rows: T[], today: string, yesterday: string, windowIncludesToday: boolean
): Promise<T[]> {
  // Fast path (no lock, one read): everything already known, so nothing needs saving
  const apply = (store: Store) => {
    const st = store[panel];
    if (!st || (!st.seeded && windowIncludesToday)) return false;
    if (rows.some((r) => r.id && !st.ids[r.id])) return false;
    for (const r of rows) if (r.id) r.detectedAt = st.ids[r.id][1];
    return true;
  };
  return getJSON<Store>("seen").then((quick) => (quick && apply(quick) ? rows : slow()));

  function slow(): Promise<T[]> {
  return locked("seen", async () => {
    const store = (await getJSON<Store>("seen")) ?? {};
    const st = (store[panel] ??= { seeded: false, ids: {} });
    let changed = false;
    const now = new Date().toISOString();
    for (const r of rows) {
      if (!r.id) continue;
      if (!st.ids[r.id]) {
        // Reversals dated today/yesterday that show up AFTER the first look are "noticed live"
        const live = st.seeded && (r.date === today || r.date === yesterday);
        st.ids[r.id] = [r.date, live ? now : null];
        changed = true;
      }
      r.detectedAt = st.ids[r.id][1];
    }
    if (!st.seeded && windowIncludesToday) { st.seeded = true; changed = true; }
    if (changed) {
      const cutoff = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
      for (const [k, v] of Object.entries(st.ids)) if (v[0] < cutoff) delete st.ids[k];
      await setJSON("seen", store);
    }
    return rows;
  });
  }
}

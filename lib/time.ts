// Time helpers. Panel timestamps usually have no timezone, so each panel gets a fixed offset
// (CR_IND_TZ / CR_GLB_TZ, like "+05:30"). Display uses DISPLAY_TZ the same way.

export function offsetMinutes(tz: string | undefined, fallback = 330): number {
  const m = /^([+-])(\d{1,2}):?(\d{2})?$/.exec((tz || "").trim());
  if (!m) return fallback;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
}

/** YYYY-MM-DD of an instant as seen in a zone with the given offset */
export function dateInZone(d: Date, offsetMin: number): string {
  return new Date(d.getTime() + offsetMin * 60_000).toISOString().slice(0, 10);
}

/** Parse the many timestamp shapes panels return. Returns null if unreadable. */
export function parseTime(value: unknown, offsetMin: number): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const build = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => {
    const t = Date.UTC(y, mo - 1, d, h, mi, s) - offsetMin * 60_000;
    return isNaN(t) ? null : new Date(t);
  };

  if (typeof value === "number" || /^\d{10,13}$/.test(String(value).trim())) {
    const n = Number(value);
    return new Date(n < 1e11 ? n * 1000 : n);
  }
  const s = String(value).trim();

  // Has an explicit zone (Z or +05:30): trust it
  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s) && /\d{2}:\d{2}/.test(s)) {
    const d = new Date(s.replace(" ", "T"));
    if (!isNaN(d.getTime())) return d;
  }

  // 2026-12-16 14:07:09  or  2026-12-16T14:07
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/.exec(s);
  if (m) return build(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));

  // 16-12-2026 02:07 PM  or  16/12/2026 14:07:09 (day first)
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(s);
  if (m) {
    let h = +(m[4] || 0);
    const ap = (m[7] || "").toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    return build(+m[3], +m[2], +m[1], h, +(m[5] || 0), +(m[6] || 0));
  }

  // "16 Dec 2026 2:07 PM" and similar: read the written parts, then apply the panel offset
  const p = new Date(s);
  if (!isNaN(p.getTime())) return build(p.getFullYear(), p.getMonth() + 1, p.getDate(), p.getHours(), p.getMinutes(), p.getSeconds());
  return null;
}

/** "2026-12-16" (a date with no time of day) */
export const isDateOnly = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "").trim());

/** First instant of a YYYY-MM-DD date in a zone with the given offset */
export function dayStartInZone(date: string, offsetMin: number): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - offsetMin * 60_000);
}
/** Last millisecond of a YYYY-MM-DD date in that zone */
export function dayEndInZone(date: string, offsetMin: number): Date {
  return new Date(dayStartInZone(date, offsetMin).getTime() + 86_400_000 - 1);
}
/** YYYY-MM-DD shifted by a number of days */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

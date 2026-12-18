"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

type Row = {
  panel: "CR_IND" | "CR_GLB";
  currency: string;
  id: string;
  amount: number;
  date: string;
  dateOnly: boolean;
  time: string | null;
  detectedAt?: string | null;
  exactTime?: string | null;
  category: string;
  status: string;
  resellerId: string;
  resellerName: string;
  domain: string;
  reverses: string;
  description: string;
};
type Status = {
  ok: boolean; error?: string; needsLogin?: boolean; tool?: string;
  tools?: { name: string; description?: string }[];
  count: number; matched: boolean; fetched?: number;
  allTools?: string[]; typeCounts?: [string, number][]; descCounts?: [string, number][];
  scan?: { tool: string; rows: number; reversals: number }[]; discovered?: boolean;
  window?: { from: string; to: string }; breakdownSample?: string;
  argsUsed?: string; schemaText?: string; fields?: string[]; rawText?: string;
};
type Payload = {
  fetchedAt: string; hours: number; fromDate: string; toDate: string; today: string; tzMin: number;
  rows: Row[]; status: Record<string, Status>; unknown: Record<string, number>; warning?: string;
};

const PERIODS = [
  { hours: 3, label: "3 hours" },
  { hours: 6, label: "6 hours" },
  { hours: 12, label: "12 hours" },
  { hours: 24, label: "24 hours" },
  { hours: 168, label: "7 days" },
];
const PANELS = [
  { id: "CR_IND", currency: "INR", name: "India (CR_IND)" },
  { id: "CR_GLB", currency: "USD", name: "Global (CR_GLB)" },
] as const;
const PANEL_OPTS = [{ label: "Both panels", value: "ALL" }, { label: "CR_IND", value: "CR_IND" }, { label: "CR_GLB", value: "CR_GLB" }];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PAGE = 50;
const CATS = ["Registration", "Renewal", "Transfer", "SSL", "Other"];
const rowKey = (r: Row) => `${r.panel}|${r.id}`;

const money = (n: number, cur: string) =>
  new Intl.NumberFormat(cur === "INR" ? "en-IN" : "en-US", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(n);
const fmtDate = (d: string) => { const [y, m, day] = d.split("-").map(Number); return `${day} ${MONTHS[m - 1]} ${y}`; };
const shift = (iso: string, tzMin: number) => new Date(Date.parse(iso) + tzMin * 60_000);
const clockS = (d: Date) => `${d.getUTCHours() % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")} ${d.getUTCHours() < 12 ? "AM" : "PM"}`;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export default function Page() {
  const [hours, setHours] = useState(24);
  const [panel, setPanel] = useState("ALL");
  const [showUnknown, setShowUnknown] = useState(false);
  const [category, setCategory] = useState("ALL");
  const [live, setLive] = useState(true);
  const [, setTick] = useState(0);
  const nextAt = useRef(0);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const freshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [authError, setAuthError] = useState("");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [shown, setShown] = useState<Record<string, number>>({});
  const [debug, setDebug] = useState(false);
  const [settings, setSettings] = useState<{ match: string; defaultMatch: string; tools: Record<string, string> }>({ match: "", defaultMatch: "", tools: {} });
  const [matchDraft, setMatchDraft] = useState("");
  const abort = useRef<AbortController | null>(null);
  const forceNext = useRef(false);

  const LIVE_MS = hours === 168 ? 60_000 : 30_000;

  const load = useCallback(
    async (force = false) => {
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      setLoading(true);
      setFetchError("");
      try {
        const res = await fetch(`/api/reversals?hours=${hours}&panel=${panel}${showUnknown ? "&unknown=1" : ""}${debug ? "&debug=1" : ""}${force ? "&refresh=1" : ""}`, { signal: ctl.signal });
        if (res.status === 401) { window.location.href = "/login"; return; }
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        const next: Payload = await res.json();
        const keys = next.rows.map(rowKey);
        if (seen.current) {
          const added = keys.filter((k) => !seen.current!.has(k));
          if (added.length) {
            setFresh((prev) => new Set([...prev, ...added]));
            if (freshTimer.current) clearTimeout(freshTimer.current);
            freshTimer.current = setTimeout(() => setFresh(new Set()), 20_000);
          }
        }
        seen.current = new Set(keys);
        nextAt.current = Date.now() + (next.hours === 168 ? 60_000 : 30_000);
        setData(next);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setFetchError(e instanceof Error ? e.message : "Could not load data");
      } finally {
        if (abort.current === ctl) setLoading(false);
      }
    },
    [hours, panel, showUnknown, debug]
  );

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("auth_error")) setAuthError(q.get("auth_error")!);
    if (q.get("signed_in")) forceNext.current = true;
    if (q.has("auth_error") || q.has("signed_in")) window.history.replaceState({}, "", "/");
  }, []);

  useEffect(() => { seen.current = null; setFresh(new Set()); setShown({}); }, [hours, panel, showUnknown]);
  useEffect(() => { setShown({}); }, [category]);

  useEffect(() => {
    const force = forceNext.current;
    forceNext.current = false;
    load(force);
  }, [load]);

  // Live updates: refresh while the tab is visible, and catch up when it comes back
  useEffect(() => {
    if (!live) return;
    const poll = setInterval(() => { if (!document.hidden) load(true); }, LIVE_MS);
    const clock1s = setInterval(() => setTick((n) => n + 1), 1000);
    const onVisible = () => { if (!document.hidden && Date.now() > nextAt.current) load(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(poll); clearInterval(clock1s); document.removeEventListener("visibilitychange", onVisible); };
  }, [live, load, LIVE_MS]);

  const loadSettings = useCallback(async () => {
    try {
      const r = await fetch("/api/settings");
      if (r.ok) { const j = await r.json(); setSettings(j); setMatchDraft(j.match || ""); }
    } catch { /* optional */ }
  }, []);
  useEffect(() => { loadSettings(); }, [loadSettings]);
  const saveSetting = async (body: object) => {
    await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    await loadSettings();
    load(true);
  };

  const tzMin = data?.tzMin ?? 330;
  const today = data?.today ?? isoDay(new Date());

  const rows = useMemo(() => {
    const s = deferredSearch.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => !s || `${r.id} ${r.resellerName} ${r.resellerId} ${r.domain} ${r.reverses} ${r.amount} ${r.date} ${r.category}`.toLowerCase().includes(s));
  }, [data, deferredSearch]);

  // What was reversed: counts (for the type buttons) and the rows to show for the chosen type
  const catCounts = useMemo(() => {
    const m: Record<string, number> = {};
    rows.forEach((r) => { m[r.category] = (m[r.category] ?? 0) + 1; });
    return m;
  }, [rows]);
  const view = useMemo(() => (category === "ALL" ? rows : rows.filter((r) => r.category === category)), [rows, category]);

  // A real time from the panel when there is one; otherwise when this dashboard first noticed it (marked *)
  const noticed = (r: Row) => {
    const t = r.exactTime ?? (r.dateOnly ? r.detectedAt : r.time);
    if (!t) return "";
    const d = shift(t, tzMin);
    const txt = isoDay(d) === today ? clockS(d) : `${fmtDate(isoDay(d))}, ${clockS(d)}`;
    return r.exactTime || !r.dateOnly ? txt : `${txt} *`;
  };

  const exportCsv = () => {
    const head = ["panel", "type", "date", "time", "transaction_id", "reseller_id", "reseller_name", "reverses_transaction", "domain", "amount", "currency", "status"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [head.join(","), ...view.map((r) => [r.panel, r.category, r.date, noticed(r), r.id, r.resellerId, r.resellerName, r.reverses, r.domain, r.amount, r.currency, r.status].map(esc).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `sales-reversals-${today}-${hours === 168 ? "7d" : hours + "h"}${category === "ALL" ? "" : "-" + category.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const first = loading && !data;
  const unknownTotal = Object.values(data?.unknown ?? {}).reduce((a, b) => a + b, 0);
  const periodLabel = PERIODS.find((p) => p.hours === hours)!.label;
  const visiblePanels = PANELS.filter((p) => panel === "ALL" || panel === p.id);

  return (
    <>
      <header className="topbar"><div className="in">{/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="ConnectReseller" width={165} height={40} /></div></header>
      <main className="wrap">
        <h1>Sales reversals</h1>
        <p className="sub">Latest Sales Reversal Credit for Failure of Transaction entries, panel by panel. Only these entries are listed.</p>

        <div className="controls">
          <div className="seg" role="group" aria-label="Period">
            {PERIODS.map((p) => (
              <button key={p.hours} aria-pressed={hours === p.hours} onClick={() => setHours(p.hours)}>{p.label}</button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Panel">
            {PANEL_OPTS.map((p) => (
              <button key={p.value} aria-pressed={panel === p.value} onClick={() => setPanel(p.value)}>{p.label}</button>
            ))}
          </div>
          <button className="btn" onClick={() => load(true)} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
          <label className="check"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Live updates</label>
          <span className={`live${live ? " on" : ""}`}><i />{live ? `Live, next update in ${Math.max(0, Math.ceil((nextAt.current - Date.now()) / 1000))}s` : "Paused"}</span>
          <span className="stamp">{data ? `Updated ${clockS(shift(data.fetchedAt, tzMin))}` : ""}</span>
          <button className="btn" onClick={async () => { await fetch("/api/login", { method: "DELETE" }); window.location.href = "/login"; }}>Log out</button>
        </div>

        {hours !== 168 ? (
          <p className="hint">
            The panel lists each reversal with its <b>date</b>. A time is shown when the panel gives one; a time marked <b>*</b> is when this dashboard first noticed it
            (it checks every minute while running). Reversals with neither have &quot;no time&quot; and are hidden from {periodLabel} unless you show them.
            {unknownTotal > 0 && !showUnknown && <> <button className="linkbtn" onClick={() => setShowUnknown(true)}>Show the {unknownTotal} with no time</button></>}
            {showUnknown && <> <button className="linkbtn" onClick={() => setShowUnknown(false)}>Hide them</button></>}
          </p>
        ) : (
          <p className="hint">The panel decides which days count as its &quot;previous 7 days&quot;; the dates it used are shown for each panel below.</p>
        )}

        {authError && <div className="notice err" style={{ marginBottom: 12 }}><b>Sign-in did not finish</b>{authError}</div>}
        {data?.warning && <div className="notice warn" style={{ marginBottom: 12 }}><b>Noticed times cannot be saved</b>{data.warning}</div>}
        {fetchError && <div className="notice err" style={{ marginBottom: 12 }}><b>Could not load the dashboard</b>{fetchError}</div>}

        <div className="tablebar">
          <input placeholder="Search reseller, domain, transaction or amount" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search reversals" />
          <button className="btn" onClick={exportCsv} disabled={!view.length}>Download CSV</button>
        </div>

        <div className="catbar" role="group" aria-label="What was reversed">
          <span className="catlabel">Reversed order</span>
          <div className="seg wrap">
            <button aria-pressed={category === "ALL"} onClick={() => setCategory("ALL")}>All ({rows.length})</button>
            {CATS.filter((c) => c !== "Other" || catCounts.Other).map((c) => (
              <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c === "SSL" ? "SSL" : c} ({catCounts[c] ?? 0})</button>
            ))}
          </div>
        </div>

        {visiblePanels.map((p) => {
          const st = data?.status[p.id];
          const all = rows.filter((r) => r.panel === p.id);
          const list = view.filter((r) => r.panel === p.id);
          const byCat = all.reduce<Record<string, number>>((m, r) => { m[r.category] = (m[r.category] ?? 0) + 1; return m; }, {});
          const total = list.reduce((a, r) => a + r.amount, 0);
          const limit = shown[p.id] ?? PAGE;
          return (
            <section className="card panelcard" key={p.id} aria-label={p.id}>
              <div className="panelhead">
                <h2>{p.name}</h2>
                <div className="panelnums">
                  <span className="num">{first ? "…" : list.length}</span> reversal{list.length === 1 ? "" : "s"}
                  <span className={`amt-total ${p.id}`}>{first ? "" : money(total, p.currency)}</span>
                </div>
              </div>

              {all.length > 0 && (
                <div className="catchips" aria-label={`${p.id} by type`}>
                  {CATS.filter((c) => byCat[c]).map((c) => (
                    <button key={c} className={`catchip${category === c ? " on" : ""}`} onClick={() => setCategory(category === c ? "ALL" : c)}>{c} <b>{byCat[c]}</b></button>
                  ))}
                </div>
              )}
              {st?.window && hours === 168 && <p className="hint" style={{ margin: "0 0 8px" }}>Panel dates used: {fmtDate(st.window.from)} to {fmtDate(st.window.to)}{st.window.to < today ? ` (plus today, ${fmtDate(today)})` : ""}</p>}
              {hours === 168 && list.length > 0 && (
                <div className="daychips" aria-label="Reversals per date">
                  {Object.entries(list.reduce<Record<string, number>>((m, r) => { m[r.date] = (m[r.date] ?? 0) + 1; return m; }, {})).sort((a, b) => b[0].localeCompare(a[0])).map(([d, n]) => <span key={d} className="daychip">{fmtDate(d)}: <b>{n}</b></span>)}
                </div>
              )}
              {st?.needsLogin ? (
                <div className="notice warn"><b>Sign in required</b>
                  <a className="btn" style={{ display: "inline-block", marginTop: 8, textDecoration: "none" }} href={`/api/auth/login?panel=${p.id}`}>Sign in to {p.id}</a>
                </div>
              ) : st && !st.ok ? (
                <div className="notice err"><b>Could not load {p.id}</b>{st.error}
                  {st.tools && <ul className="toollist">{st.tools.map((t) => <li key={t.name}><code>{t.name}</code></li>)}</ul>}
                </div>
              ) : list.length === 0 ? (
                <div className="empty">{first ? "Loading…" : (category === "ALL" ? `No sales reversals in the last ${periodLabel}.` : `No ${category} reversals in the last ${periodLabel}.`)}</div>
              ) : (
                <>
                  <div className="tablewrap">
                    <table>
                      <thead>
                        <tr><th>Date</th><th>Time</th><th>Type</th><th>Reseller</th><th>Reversed transaction</th><th>Credit entry</th><th>Domain</th><th className="amt">Amount</th><th>Status</th></tr>
                      </thead>
                      <tbody>
                        {list.slice(0, limit).map((r) => (
                          <tr key={rowKey(r)} className={fresh.has(rowKey(r)) ? "fresh" : undefined}>
                            <td>{r.date ? fmtDate(r.date) : "Not provided"}{fresh.has(rowKey(r)) && <span className="newtag">New</span>}</td>
                            <td title={r.exactTime ? "Time from the panel" : "* = when this dashboard first noticed it"}>{noticed(r) || <span className="muted">no time</span>}</td>
                            <td><span className={`cat cat-${r.category}`}>{r.category}</span></td>
                            <td>{r.resellerName || "Not provided"}{r.resellerId ? <small className="muted"> #{r.resellerId}</small> : null}</td>
                            <td>{r.reverses || "Not provided"}</td>
                            <td>{r.id || "Not provided"}</td>
                            <td>{r.domain || "Not provided"}</td>
                            <td className="amt">{money(r.amount, r.currency)}</td>
                            <td>{r.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {limit < list.length && (
                    <button className="btn" style={{ marginTop: 12 }} onClick={() => setShown((s) => ({ ...s, [p.id]: limit + PAGE }))}>Show more ({list.length - limit} left)</button>
                  )}
                </>
              )}
            </section>
          );
        })}

        <details className="card adv">
          <summary>Advanced</summary>
          <div className="setrow">
            <label htmlFor="match">Text that marks a sales reversal</label>
            <input id="match" value={matchDraft} placeholder={settings.defaultMatch || "Sales Reversal Credit for Failure of Transaction"} onChange={(e) => setMatchDraft(e.target.value)} />
            <button className="btn" onClick={() => saveSetting({ match: matchDraft })}>Save</button>
            <button className="btn" onClick={() => { setMatchDraft(""); saveSetting({ match: null }); }} disabled={!settings.match}>Reset</button>
          </div>
          {data && Object.entries(data.status).filter(([, s]) => s.allTools?.length).map(([name, s]) => (
            <div className="setrow" key={name}>
              <label htmlFor={`tool-${name}`}>{name} tool</label>
              <select id={`tool-${name}`} value={settings.tools[name] || ""} onChange={(e) => saveSetting({ tool: { panel: name, name: e.target.value || null } })}>
                <option value="">Automatic{s.tool ? ` (using ${s.tool})` : ""}</option>
                {s.allTools!.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          ))}
          {data && Object.entries(data.status).map(([name, s]) => (s.ok && !s.matched && (s.fetched ?? 0) > 0) ? (
            <div className="notice warn" key={name} style={{ marginBottom: 10 }}>
              <b>{name}: none of the {s.fetched} transactions read is a sales reversal.</b> If they use another name, click it:
              <div className="chips">{[...(s.typeCounts ?? []), ...(s.descCounts ?? [])].map(([label, n], i) => <button key={`${label}-${i}`} className="chip" onClick={() => saveSetting({ match: label })}>{label} <small>({n})</small></button>)}</div>
            </div>
          ) : null)}
          <label className="check"><input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} /> Show raw panel responses</label>
          {debug && data && Object.entries(data.status).map(([name, s]) => (
            <details key={name} open style={{ marginTop: 12 }}>
              <summary>{name}{s.tool ? ` via ${s.tool}` : ""}</summary>
              {s.argsUsed && <p className="sub" style={{ margin: "8px 0" }}>Arguments sent: <code>{s.argsUsed}</code></p>}
              {s.breakdownSample && <><p className="sub" style={{ margin: "8px 0" }}>Latest single-transaction lookup (looked at for a time):</p><pre>{s.breakdownSample}</pre></>}
              <pre>{s.rawText || "(empty)"}</pre>
            </details>
          ))}
        </details>
      </main>
    </>
  );
}

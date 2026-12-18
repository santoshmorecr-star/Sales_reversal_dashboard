import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { FileOAuthProvider } from "./oauth";
import { dateInZone, dayEndInZone, dayStartInZone, isDateOnly, offsetMinutes, parseTime } from "./time";
import { readSettings, writeSettings } from "./settings";
import { getJSON, setJSON } from "./store";
import { categorize } from "./category";

export type PanelId = "CR_IND" | "CR_GLB";

export const PANELS: Record<PanelId, { url: string; token?: string; currency: string; tzMin: number }> = {
  CR_IND: {
    url: process.env.CR_IND_MCP_URL || "https://ai-ind.connectreseller.com/mcp",
    token: process.env.CR_IND_TOKEN || undefined,
    currency: "INR",
    tzMin: offsetMinutes(process.env.CR_IND_TZ),
  },
  CR_GLB: {
    url: process.env.CR_GLB_MCP_URL || "https://ai.connectreseller.com/mcp",
    token: process.env.CR_GLB_TOKEN || undefined,
    currency: "USD",
    tzMin: offsetMinutes(process.env.CR_GLB_TZ),
  },
};
export const DISPLAY_TZ_MIN = offsetMinutes(process.env.DISPLAY_TZ);

export type Row = {
  panel: PanelId;
  currency: string;
  id: string;
  amount: number;
  date: string; // YYYY-MM-DD in the panel's zone
  dateOnly: boolean; // the panel gave a date but no time of day
  time: string | null; // ISO instant (midnight when dateOnly)
  timeRaw: string; // exactly what the panel sent
  detectedAt?: string | null; // when this dashboard first noticed it (live)
  exactTime?: string | null; // a real time of day, when the panel's single-transaction lookup gives one
  type: string;
  category: string; // Registration, Renewal, Transfer, SSL or Other (from the description)
  status: string;
  resellerId: string;
  resellerName: string;
  domain: string;
  reverses: string; // the failed transaction that was reversed
  description: string;
  raw: Record<string, unknown>;
};

export class NeedsLoginError extends Error {
  constructor(public panel: PanelId) { super(`Sign in required for ${panel}`); }
}
class NoToolError extends Error {
  constructor(public tools: ToolInfo[], message: string) { super(message); }
}

export const errText = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.trim() || (e instanceof Error ? e.constructor.name : "Unknown error");
};

// Auth problems from the OAuth layer arrive under several error classes
const AUTH_ERROR_NAMES = /^(ServerError|InvalidTokenError|InvalidClientError|InvalidGrantError|UnauthorizedClientError|InvalidRequestError|OAuthError)$/;
const looksUnauthorized = (e: unknown) =>
  e instanceof UnauthorizedError ||
  (e instanceof Error && AUTH_ERROR_NAMES.test(e.constructor.name)) ||
  /\b401\b|unauthori[sz]ed/i.test(e instanceof Error ? e.message : String(e));

function makeTransport(panel: PanelId, provider?: FileOAuthProvider) {
  const cfg = PANELS[panel];
  const headers: Record<string, string> = {};
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
  return new StreamableHTTPClientTransport(new URL(cfg.url), {
    requestInit: { headers },
    // Next.js caches identical POST requests by default, which would serve old panel data: never cache
    fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    authProvider: cfg.token ? undefined : provider ?? new FileOAuthProvider(panel),
  });
}

// ---- Connection pool: one live connection per panel, reused for a few minutes ----
const POOL_MS = 4 * 60_000;
const pool = new Map<PanelId, { at: number; client: Promise<Client> }>();

export function resetPool(panel?: PanelId) {
  for (const p of panel ? [panel] : (Object.keys(PANELS) as PanelId[])) {
    pool.get(p)?.client.then((c) => c.close()).catch(() => {});
    pool.delete(p);
    toolCache.delete(p);
  }
}

function getClient(panel: PanelId) {
  const hit = pool.get(panel);
  if (hit && Date.now() - hit.at < POOL_MS) return hit.client;
  resetPool(panel);
  const client = (async () => {
    const c = new Client({ name: "reversal-dashboard", version: "0.2.0" });
    await c.connect(makeTransport(panel));
    return c;
  })();
  pool.set(panel, { at: Date.now(), client });
  client.catch(() => pool.delete(panel));
  return client;
}

async function withClient<T>(panel: PanelId, fn: (c: Client) => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fn(await getClient(panel));
    } catch (e) {
      lastErr = e;
      if (e instanceof NoToolError || e instanceof SyntaxError) throw e;
      resetPool(panel);
      if (looksUnauthorized(e)) throw new NeedsLoginError(panel);
    }
  }
  throw lastErr;
}

/** Starts the browser login. Returns the URL to send the user to, or null if already signed in. */
export async function startLogin(panel: PanelId): Promise<string | null> {
  resetPool(panel);
  const provider = new FileOAuthProvider(panel);
  const client = new Client({ name: "reversal-dashboard", version: "0.2.0" });
  try {
    await client.connect(makeTransport(panel, provider));
    return null;
  } catch (e) {
    if (e instanceof UnauthorizedError && provider.authUrl) return provider.authUrl.toString();
    throw e;
  } finally {
    await client.close().catch(() => {});
  }
}

/** Finishes the login: exchanges the code for tokens and saves them. */
export async function finishLogin(panel: PanelId, code: string) {
  await makeTransport(panel).finishAuth(code);
  resetPool(panel);
}

// ---- Tools ----
export type ToolInfo = { name: string; description?: string };
type Tool = { name: string; description?: string; inputSchema?: unknown };
const toolCache = new Map<PanelId, { at: number; tools: Tool[] }>();

async function getTools(panel: PanelId, c: Client): Promise<Tool[]> {
  const hit = toolCache.get(panel);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.tools;
  const tools = (await c.listTools()).tools as Tool[];
  toolCache.set(panel, { at: Date.now(), tools });
  return tools;
}

export function listTools(panel: PanelId) {
  return withClient(panel, (c) => getTools(panel, c));
}

function guessTool(tools: Tool[]) {
  const words: [string, number][] = [["reversal", 4], ["transaction", 3], ["ledger", 2], ["statement", 2], ["credit", 1], ["history", 1], ["report", 1]];
  let best: Tool | undefined;
  let bestScore = 0;
  for (const t of tools) {
    const text = `${t.name} ${t.description ?? ""}`.toLowerCase();
    let score = words.reduce((n, [w, pts]) => n + (text.includes(w) ? pts : 0), 0);
    if (/^(get|list|search|fetch|find)/i.test(t.name)) score += 1;
    if (score > bestScore) { best = t; bestScore = score; }
  }
  return bestScore >= 3 ? best : undefined;
}

const FROM_KEYS = ["from", "start", "begin", "since", "after", "fromdate", "startdate", "fromtime", "starttime", "datefrom", "datestart", "startdatetime", "fromdatetime", "begindate", "createdafter", "createdfrom", "createdsince"];
const TO_KEYS = ["to", "end", "until", "before", "todate", "enddate", "totime", "endtime", "dateto", "dateend", "enddatetime", "todatetime", "createdbefore", "createdto", "createduntil"];
const LIMIT_KEYS = ["limit", "pagesize", "perpage", "size", "count", "records", "rows", "maxresults", "pagelimit"];
const PAGE_KEYS = ["page", "pageno", "pagenumber", "pageindex", "pagenum"];
const OFFSET_KEYS = ["offset", "skip"];
const TYPE_KEYS = ["type", "transactiontype", "txntype", "category", "kind"];
const SEARCH_KEYS = ["search", "q", "query", "keyword", "keywords", "text", "searchterm"];
const norm = (k: string) => k.toLowerCase().replace(/[_\-\s]/g, "");

const DEFAULT_MATCH = "Sales Reversal Credit for Failure of Transaction";
const REVERSAL_TYPE = process.env.REVERSAL_TYPE || "Credit Memo"; // the panel's ledger category for these credits
const PREFERRED_TOOL = "admin_list_transactions";
const USER_REQUEST = "Sales reversals dashboard: read-only refresh of sales reversal credits";

export type Win = {
  from: Date; to: Date; fromDate: string; toDate: string;
  periods?: string[]; // the panel's own period names (today, yesterday, previous_7_days ...): the panel decides the dates
  enrich?: boolean; // look up exact times for the newest reversals
};

export function makeWin(fromDate: string, toDate: string, tzMin: number): Win {
  return { from: dayStartInZone(fromDate, tzMin), to: dayEndInZone(toDate, tzMin), fromDate, toDate };
}

type Paging = { limitKey?: string; pageKey?: string; offsetKey?: string; size: number; firstPage: number };
type PropDef = { type?: string; format?: string; maximum?: number; minimum?: number; enum?: unknown[] };

// Fill dates, paging and narrowing arguments from the tool's own input schema
function guessArgs(schema: unknown, win: Win, matchText: string, period?: string) {
  const props = ((schema as { properties?: Record<string, PropDef> })?.properties) ?? {};
  const usePeriod = !!period && Object.keys(props).some((k) => norm(k) === "period");
  const args: Record<string, unknown> = {};
  const bySearch: Record<string, unknown> = {};
  const byType: Record<string, unknown> = {};
  const paging: Paging = { size: 100, firstPage: 1 };
  for (const [key, def] of Object.entries(props)) {
    const k = norm(key);
    const dateOnly = def?.format === "date" || (k.includes("date") && !k.includes("time"));
    const val = (isFrom: boolean) => (dateOnly ? (isFrom ? win.fromDate : win.toDate) : (isFrom ? win.from : win.to).toISOString());
    if (k === "period") { if (usePeriod) args[key] = period; continue; }
    if (usePeriod && (FROM_KEYS.includes(k) || TO_KEYS.includes(k))) continue; // the panel works out the dates
    if (FROM_KEYS.includes(k)) args[key] = val(true);
    else if (TO_KEYS.includes(k)) args[key] = val(false);
    else if (k === "userrequest") args[key] = USER_REQUEST;
    else if (LIMIT_KEYS.includes(k)) { paging.limitKey = key; paging.size = Math.min(100, def?.maximum ?? 100); }
    else if (PAGE_KEYS.includes(k)) { paging.pageKey = key; paging.firstPage = def?.minimum ?? 1; }
    else if (OFFSET_KEYS.includes(k)) paging.offsetKey = key;
    else if (k === "type" || k === "transactiontype") {
      if (Array.isArray(def?.enum)) {
        const hit = def.enum.find((v) => typeof v === "string" && /revers|credit memo/i.test(v));
        if (hit) byType[key] = hit;
      } else if (def?.type === "string") byType[key] = REVERSAL_TYPE;
    } else if (SEARCH_KEYS.includes(k) && def?.type === "string" && !def.enum && matchText) bySearch[key] = matchText;
  }
  // Ways to ask the panel for fewer rows, tried in order; the last resort is to read everything
  const narrows = [bySearch, byType].filter((n) => Object.keys(n).length);
  return { args, narrows, paging };
}

function fill(template: string, win: Win) {
  return template
    .replaceAll("{{from}}", win.from.toISOString())
    .replaceAll("{{to}}", win.to.toISOString())
    .replaceAll("{{from_date}}", win.fromDate)
    .replaceAll("{{to_date}}", win.toDate);
}

// ---- Reading results ----
function findRows(node: unknown): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    if (node.length && node.every((x) => x && typeof x === "object" && !Array.isArray(x))) return node as Record<string, unknown>[];
    for (const x of node) { const r = findRows(x); if (r.length) return r; }
  } else if (node && typeof node === "object") {
    for (const v of Object.values(node)) { const r = findRows(v); if (r.length) return r; }
  }
  return [];
}

const pick = (o: Record<string, unknown>, keys: string[]) => {
  const lower = Object.fromEntries(Object.entries(o).map(([k, v]) => [norm(k), v]));
  for (const k of keys) {
    const v = lower[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
};

const TIME_KEY_HINT = /date|time|created|updated|_at$|on$/i;

function findTime(o: Record<string, unknown>, tzMin: number): { raw: string; date: Date | null } {
  const known = pick(o, ["transactiondate", "transactiondatetime", "transdate", "txndate", "date", "datetime", "createdat", "createddate", "createdon", "datecreated", "creationdate", "entrydate", "time", "timestamp", "created", "dateadded", "addedon", "paidat", "processedat"]);
  if (known !== undefined) return { raw: String(known), date: parseTime(known, tzMin) };
  for (const [k, v] of Object.entries(o)) {
    if (v && (typeof v === "string" || typeof v === "number") && TIME_KEY_HINT.test(k)) {
      const d = parseTime(v, tzMin);
      if (d) return { raw: String(v), date: d };
    }
  }
  return { raw: "", date: null };
}

function normalize(panel: PanelId, o: Record<string, unknown>): Row {
  const cfg = PANELS[panel];
  const amountRaw = pick(o, ["amount", "creditamount", "creditamt", "transactionamount", "credit", "value", "total", "netamount", "amt"]);
  const t = findTime(o, cfg.tzMin);
  const dateOnly = isDateOnly(t.raw);
  return {
    panel,
    currency: cfg.currency,
    id: String(pick(o, ["transactionid", "orderid", "id", "referenceno", "reference", "txnid"]) ?? ""),
    amount: Number(String(amountRaw ?? 0).replace(/[^0-9.-]/g, "")) || 0,
    date: dateOnly ? t.raw.trim() : t.date ? dateInZone(t.date, cfg.tzMin) : "",
    dateOnly,
    time: t.date ? t.date.toISOString() : null,
    timeRaw: t.raw,
    type: String(pick(o, ["type", "transactiontype", "txntype", "category"]) ?? ""),
    category: categorize(String(pick(o, ["description", "remarks", "narration", "details", "note", "notes"]) ?? "")),
    status: String(pick(o, ["status", "state"]) ?? ""),
    resellerId: String(pick(o, ["resellerid", "customerid", "userid", "accountid"]) ?? ""),
    resellerName: String(pick(o, ["resellername", "reseller", "customername", "name"]) ?? ""),
    domain: String(pick(o, ["domain", "domainname"]) ?? ""),
    reverses: String(pick(o, ["reversesfailedtransaction", "reversestransaction", "reversalof"]) ?? ""),
    description: String(pick(o, ["description", "remarks", "narration", "details", "note", "notes"]) ?? ""),
    raw: o,
  };
}

export type PanelResult = {
  ok: boolean;
  error?: string;
  rows: Row[];
  matched: boolean;
  needsLogin?: boolean;
  tool?: string;
  tools?: ToolInfo[];
  allTools?: string[];
  pages?: number;
  fetched?: number; // rows read from the panel before filtering
  outOfRange?: number;
  unreadableTimes?: number;
  matchMode?: "exact" | "loose" | "none";
  argsUsed?: string;
  schemaText?: string;
  fields?: string[];
  typeCounts?: [string, number][];
  descCounts?: [string, number][];
  scan?: { tool: string; rows: number; reversals: number }[];
  discovered?: boolean;
  window?: { from: string; to: string }; // the dates the panel itself resolved (e.g. for "previous_7_days")
  breakdownSample?: string;
  rawText?: string;
};

const MAX_PAGES = 60;

const prettyRaw = (text: string) => {
  try { return JSON.stringify(JSON.parse(text), null, 2).slice(0, 20000); } catch { return text.slice(0, 20000); }
};

const KNOWN_KEYS = new Set([...FROM_KEYS, ...TO_KEYS, ...LIMIT_KEYS, ...PAGE_KEYS, ...OFFSET_KEYS, ...TYPE_KEYS, ...SEARCH_KEYS, "userrequest", "period", "status", "kind", "reseller", "domain"]);
const CANDIDATE_WORDS = /transaction|ledger|statement|credit|wallet|balance|history|report|payment|fund|invoice|order/i;

const callableAlone = (t: Tool) => {
  const req = ((t.inputSchema as { required?: string[] })?.required ?? []).map(norm);
  return req.every((k) => KNOWN_KEYS.has(k));
};

type Pulled = { error?: string; rows: Record<string, unknown>[]; firstText: string; firstArgs: Record<string, unknown>; pages: number; echo?: { from?: string; to?: string } };

// Read one tool for a period: fills dates/paging from its schema and walks all pages
async function pull(
  c: Client, panel: PanelId, tool: Tool, win: Win, matchText: string,
  opts: { explicit?: string; maxPages?: number; period?: string } = {}
): Promise<Pulled> {
  const cfg = PANELS[panel];
  const guessed = guessArgs(tool.inputSchema, win, matchText, opts.period);
  const baseArgs: Record<string, unknown> = opts.explicit ? JSON.parse(fill(opts.explicit, win)) : guessed.args;
  const narrows = opts.explicit ? [] : guessed.narrows;
  const paging: Paging = opts.explicit ? { size: 100, firstPage: 1 } : guessed.paging;
  const canPage = !!(paging.pageKey || paging.offsetKey);
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const loose = (o: unknown) => /revers/i.test(JSON.stringify(o));

  const run = async (extra: Record<string, unknown>): Promise<Pulled> => {
    const rows: Record<string, unknown>[] = [];
    let firstText = "";
    let firstArgs: Record<string, unknown> = {};
    let pages = 0, prevSig = "", firstLen = 0;
    let descending: boolean | null = null;
    let echo: { from?: string; to?: string } | undefined;
    for (let i = 0; i < (canPage ? maxPages : 1); i++) {
      const args: Record<string, unknown> = { ...baseArgs, ...extra };
      if (paging.limitKey) args[paging.limitKey] = paging.size;
      if (paging.pageKey) args[paging.pageKey] = paging.firstPage + i;
      else if (paging.offsetKey) args[paging.offsetKey] = i * paging.size;
      if (i === 0) firstArgs = args;

      const res = await c.callTool({ name: tool.name, arguments: args });
      const text = ((res.content as { type: string; text?: string }[]) || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
      if (i === 0) firstText = text;
      if (res.isError) {
        if (i === 0) return { error: text.slice(0, 400), rows, firstText, firstArgs, pages };
        break;
      }
      let parsed: unknown = res.structuredContent;
      if (!parsed) { try { parsed = JSON.parse(text); } catch { parsed = null; } }
      const got = findRows(parsed);
      if (i === 0 && parsed && typeof parsed === "object") {
        const e = parsed as { date_from?: string; date_to?: string };
        if (e.date_from || e.date_to) echo = { from: e.date_from || undefined, to: e.date_to || undefined };
      }
      if (got.length === 0) break;
      pages++;
      const sig = JSON.stringify(got[0]);
      if (sig === prevSig) break; // the tool ignored the page number and repeated itself
      prevSig = sig;
      rows.push(...got);
      if (i === 0) firstLen = got.length;
      // Panels that report a total: stop exactly when everything has been read
      const total = (parsed as { total_count?: number; total?: number } | null)?.total_count ?? (parsed as { total?: number } | null)?.total;
      if (typeof total === "number" && rows.length >= total) break;
      if (got.length < Math.min(firstLen, paging.size)) break; // short page = last page

      // Newest-first results: stop once a page is entirely older than the window
      const times = got.map((r) => findTime(r, cfg.tzMin).date?.getTime()).filter((x): x is number => !!x);
      if (times.length > 1) {
        if (descending === null) descending = times[0] > times[times.length - 1];
        if (descending && Math.max(...times) < win.from.getTime() - 86_400_000) break;
      }
    }
    return { rows, firstText, firstArgs, pages, echo };
  };

  let r: Pulled = { rows: [], firstText: "", firstArgs: {}, pages: 0 };
  for (const n of narrows) {
    r = await run(n);
    if (r.error || r.rows.some(loose)) return r;
  }
  if (!narrows.length) return run({});
  // Nothing found with a narrower question: read everything in the period so the dashboard can show
  // what the panel did send. That full read is reused for 5 minutes so live polling stays light.
  const key = `${panel}:${tool.name}:${opts.period ?? ""}:${win.fromDate}:${win.toDate}:${matchText}`;
  const cached = fullReads.get(key);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.r;
  const full = await run({});
  if (!full.error) fullReads.set(key, { at: Date.now(), r: full });
  return full;
}

const fullReads = new Map<string, { at: number; r: Pulled }>();


// ---- Exact times from the single-transaction lookup (if the panel's breakdown includes one) ----
const DATETIME = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/;
let lastBreakdown = "";

function extractTime(text: string, tzMin: number): string | null {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  const found: { key: string; value: string }[] = [];
  const walk = (node: unknown, key: string) => {
    if (typeof node === "string") { const m = DATETIME.exec(node); if (m) found.push({ key, value: m[0] }); }
    else if (Array.isArray(node)) node.forEach((x) => walk(x, key));
    else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, k);
  };
  walk(parsed, "");
  const best = found.find((f) => /created|posted|processed|timestamp|datetime|date|time|at$/i.test(f.key)) ?? found[0];
  const d = best ? parseTime(best.value, tzMin) : null;
  return d ? d.toISOString() : null;
}

async function enrichTimes(c: Client, panel: PanelId, rows: Record<string, unknown>[], isHit: (o: unknown) => boolean): Promise<Record<string, string>> {
  const cfg = PANELS[panel];
  const list = rows
    .filter(isHit)
    .map((o) => ({ id: String(pick(o, ["transactionid", "id"]) ?? ""), date: String(pick(o, ["date"]) ?? "") }))
    .filter((x) => x.id && x.date)
    .sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id));
  if (!list.length) return {};
  const recentFrom = addDaysStr(list[0].date, -1); // only the newest day or two are looked up
  const stored = (await getJSON<Record<string, string>>("times")) ?? {};
  const out: Record<string, string> = {};
  let changed = false, calls = 0;
  for (const x of list) {
    if (x.date < recentFrom) break;
    const key = `${panel}:${x.id}`;
    if (key in stored) { if (stored[key]) out[x.id] = stored[key]; continue; }
    if (calls >= 20) break;
    calls++;
    try {
      const res = await c.callTool({ name: "admin_get_transaction", arguments: { transaction_id: Number(x.id) } });
      if (res.isError) continue; // refused this time: try again on a later refresh
      const text = ((res.content as { type: string; text?: string }[]) || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
      lastBreakdown = text.slice(0, 3000);
      const iso = extractTime(text, cfg.tzMin);
      stored[key] = iso ?? ""; // "" = this panel gives no time for it; do not ask again
      changed = true;
      if (iso) out[x.id] = iso;
    } catch { /* try again on a later refresh */ }
  }
  if (changed) {
    const cutoff = new Date(Date.now() - 40 * 86_400_000).toISOString();
    for (const [k, v] of Object.entries(stored)) if (v && v < cutoff) delete stored[k];
    await setJSON("times", stored);
  }
  return out;
}

// Automatic search of the panel's other tools for sales reversals (last 30 days), at most every 10 minutes
const scans = new Map<string, { at: number; report: { tool: string; rows: number; reversals: number }[] }>();
const SCAN_EVERY_MS = 10 * 60_000;

export async function fetchReversals(panel: PanelId, win: Win, wantRaw = false, retried = false): Promise<PanelResult> {
  const cfg = PANELS[panel];
  const settings = await readSettings();
  const matchText = (settings.match ?? process.env.REVERSAL_MATCH ?? DEFAULT_MATCH).trim();
  const match = matchText.toLowerCase();
  const isExact = (o: unknown) => !!match && JSON.stringify(o).toLowerCase().includes(match);
  const isLoose = (o: unknown) => /revers/i.test(JSON.stringify(o));
  const useLoose = match === DEFAULT_MATCH.toLowerCase();
  const hasHit = (rows: Record<string, unknown>[]) => rows.some(isExact) || (useLoose && rows.some(isLoose));

  try {
    const out = await withClient(panel, async (c) => {
      const full = await getTools(panel, c);
      const allTools = full.map((t) => t.name);
      const byName = (n?: string) => (n ? full.find((t) => t.name === n) : undefined);
      const chosenByUser = byName(settings.tools?.[panel]) ?? byName(process.env.REVERSAL_TOOL);
      if (!chosenByUser && (settings.tools?.[panel] || process.env.REVERSAL_TOOL)) {
        const w = settings.tools?.[panel] || process.env.REVERSAL_TOOL;
        throw new NoToolError(full.map((t) => ({ name: t.name, description: t.description })), `Tool "${w}" was not found on ${panel}. Pick another tool in Settings below.`);
      }
      let tool = chosenByUser ?? byName(settings.discovered?.[panel]) ?? byName(PREFERRED_TOOL) ?? guessTool(full);
      const candidates = full
        .filter((t) => t.name !== tool?.name && CANDIDATE_WORDS.test(`${t.name} ${t.description ?? ""}`) && callableAlone(t))
        .slice(0, 8);
      if (!tool && !candidates.length) {
        throw new NoToolError(full.map((t) => ({ name: t.name, description: t.description })), "Could not tell which tool returns transactions. Pick one in Settings below.");
      }

      const explicit = chosenByUser === byName(process.env.REVERSAL_TOOL) ? process.env.REVERSAL_ARGS?.trim() : undefined;
      const hasPeriod = (t: Tool) => Object.keys((t.inputSchema as { properties?: object })?.properties ?? {}).some((k) => norm(k) === "period");
      // With the panel's own period names (today, previous_7_days ...) the panel decides the exact dates
      const pullAll = async (t: Tool, w: Win, o: { explicit?: string } = {}): Promise<Pulled> => {
        if (!w.periods?.length || o.explicit || !hasPeriod(t)) return pull(c, panel, t, w, matchText, o);
        const parts: Pulled[] = [];
        for (const period of w.periods) parts.push(await pull(c, panel, t, w, matchText, { ...o, period }));
        const ok = parts.filter((x) => !x.error);
        const froms = ok.map((x) => x.echo?.from).filter(Boolean) as string[];
        const tos = ok.map((x) => x.echo?.to).filter(Boolean) as string[];
        return {
          rows: parts.flatMap((x) => x.rows),
          firstText: parts[0].firstText,
          firstArgs: parts[0].firstArgs,
          pages: parts.reduce((a, x) => a + x.pages, 0),
          error: ok.length ? undefined : parts[0].error,
          echo: froms.length || tos.length ? { from: froms.sort()[0], to: tos.sort().pop() } : undefined,
        };
      };
      let r: Pulled | null = tool ? await pullAll(tool, win, { explicit }) : null;
      let discovered = false;

      // Nothing found in the usual tool: look through the panel's other transaction-like tools
      const last = scans.get(panel);
      if (!chosenByUser && (!r || (!r.error && !hasHit(r.rows))) && (!last || Date.now() - last.at > SCAN_EVERY_MS)) {
        const wideWin = makeWin(addDaysStr(win.toDate, -30), win.toDate, cfg.tzMin);
        const report: { tool: string; rows: number; reversals: number }[] = [];
        let winner: Tool | undefined;
        for (const t of [...(tool ? [tool] : []), ...candidates]) {
          try {
            const p = await pull(c, panel, t, wideWin, matchText, { maxPages: 12 });
            const hits = p.rows.filter((x) => isExact(x) || (useLoose && isLoose(x))).length;
            report.push({ tool: t.name, rows: p.rows.length, reversals: hits });
            if (hits > 0 && !winner) winner = t;
          } catch { report.push({ tool: t.name, rows: 0, reversals: 0 }); }
        }
        scans.set(panel, { at: Date.now(), report });
        if (winner && winner.name !== tool?.name) {
          tool = winner;
          discovered = true;
          await writeSettings((s) => ({ ...s, discovered: { ...(s.discovered ?? {}), [panel]: winner!.name } }));
          r = await pullAll(winner, win);
        }
      }
      if (!tool || !r) throw new NoToolError(full.map((t) => ({ name: t.name, description: t.description })), "Could not find a tool that returns sales reversals. Pick one in Settings below.");
      // Exact times for the newest reversals, when the panel's single-transaction lookup provides them
      let times: Record<string, string> = {};
      if (win.enrich && !r.error && byName("admin_get_transaction")) {
        try { times = await enrichTimes(c, panel, r.rows, (o) => isExact(o) || (useLoose && isLoose(o))); } catch { /* optional */ }
      }
      return { tool: tool.name, schema: tool.inputSchema, allTools, discovered, scan: scans.get(panel)?.report, usedPeriod: !!win.periods?.length && hasPeriod(tool) && !explicit, times, ...r };
    });

    const raw = wantRaw ? prettyRaw(out.firstText) : undefined;
    const argsUsed = JSON.stringify(out.firstArgs);
    const schemaText = JSON.stringify(out.schema ?? {}, null, 1).slice(0, 4000);
    const base = { tool: out.tool, allTools: out.allTools, scan: out.scan, discovered: out.discovered, argsUsed, schemaText };

    // The panel no longer has the tool we remembered: forget it, refresh the tool list, and try once more
    if (out.error && !retried && /not found|unknown tool/i.test(out.error)) {
      resetPool(panel);
      scans.delete(panel);
      await writeSettings((s) => { const d = { ...(s.discovered ?? {}) }; delete d[panel]; return { ...s, discovered: d }; });
      return fetchReversals(panel, win, wantRaw, true);
    }
    if (out.error) return { ok: false, rows: [], matched: false, error: out.error, rawText: raw, ...base };

    // Normalize, drop duplicates
    const seen = new Set<string>();
    const all = out.rows.map((o) => { const n = normalize(panel, o); n.exactTime = out.times[n.id] ?? null; return n; }).filter((r) => {
      const k = `${r.id}|${r.timeRaw}|${r.amount}|${r.description}|${r.type}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    // Keep ONLY sales reversal rows: the exact wording, or (default wording only) "reversal" anywhere in the row
    let candidates = match ? all.filter((r) => isExact(r.raw)) : all;
    let matchMode: PanelResult["matchMode"] = match ? "exact" : "none";
    if (match && candidates.length === 0 && useLoose) {
      candidates = all.filter((r) => isLoose(r.raw));
      matchMode = candidates.length ? "loose" : "none";
    }
    const matched = !match || candidates.length > 0 || all.length === 0;

    // What did the panel send? (shown when nothing matches so the right wording can be picked)
    const tally = (keyOf: (r: Row) => string) => {
      const m = new Map<string, number>();
      all.forEach((r) => { const k = keyOf(r).trim(); if (k) m.set(k, (m.get(k) ?? 0) + 1); });
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    };
    const typeCounts = tally((r) => r.type);
    const descCounts = tally((r) => r.description.replace(/\b[\w-]+\.[a-z]{2,}\b/gi, "").replace(/[#(]?\d[\d,.\-:/]*\)?/g, "").replace(/\s+/g, " ").slice(0, 60));

    // Inside the requested period. A row with only a date counts for that whole day;
    // a row with a time of day must fall inside the period exactly.
    const inWindow = (r: Row) => {
      if (out.usedPeriod) return true; // the panel already applied its own period
      if (r.dateOnly) return r.date >= win.fromDate && r.date <= win.toDate;
      return !!r.time && Date.parse(r.time) >= win.from.getTime() && Date.parse(r.time) <= win.to.getTime();
    };
    const dated = candidates.filter((r) => r.dateOnly || r.time);
    const rows = dated.filter(inWindow);

    return {
      ok: true,
      rows,
      matched,
      matchMode,
      pages: out.pages,
      fetched: all.length,
      outOfRange: dated.length - rows.length,
      unreadableTimes: candidates.length - dated.length,
      fields: all[0] ? Object.keys(all[0].raw) : [],
      typeCounts,
      descCounts,
      window: out.echo?.from && out.echo?.to ? { from: out.echo.from, to: out.echo.to } : undefined,
      breakdownSample: wantRaw ? lastBreakdown : undefined,
      rawText: raw,
      ...base,
    };
  } catch (e) {
    if (e instanceof NeedsLoginError) return { ok: false, rows: [], matched: false, needsLogin: true, error: "Sign in with your admin account to load this panel." };
    if (e instanceof NoToolError) return { ok: false, rows: [], matched: false, error: e.message, tools: e.tools };
    return { ok: false, rows: [], matched: false, error: errText(e) };
  }
}

function addDaysStr(date: string, days: number) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

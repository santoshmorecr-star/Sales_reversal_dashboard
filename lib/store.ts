import { promises as fs } from "fs";
import path from "path";

// Where logins, settings and the "noticed at" log are kept.
//  - On your own machine: small files in .oauth/
//  - On Vercel (no writable disk): an Upstash Redis database, found through the usual environment variables
const DIR = path.join(process.cwd(), ".oauth");
// Vercel can add the connection variables under a custom prefix (for example STORAGE_KV_REST_API_URL),
// so look for any variable that ends with one of the usual names. The read-only token is never used.
function findEnv(names: string[], ok: (v: string) => boolean): string | undefined {
  const env = process.env;
  for (const n of names) if (env[n] && ok(env[n]!)) return env[n];
  const key = Object.keys(env).find((k) => names.some((n) => k.endsWith(n)) && !/READ_ONLY/i.test(k) && env[k] && ok(env[k]!));
  return key ? env[key] : undefined;
}
const url = () => findEnv(["UPSTASH_REDIS_REST_URL", "KV_REST_API_URL", "REST_API_URL"], (v) => /^https?:\/\//.test(v));
const token = () => findEnv(["UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_TOKEN", "REST_API_TOKEN"], () => true);
export const usesRedis = () => !!(url() && token());

function assertStorage() {
  if (!usesRedis() && process.env.VERCEL) {
    throw new Error(
      "Storage is not set up. In Vercel open Storage, add an Upstash Redis database, connect it to this project for Production, then redeploy. " +
      "The app looks for variables ending in UPSTASH_REDIS_REST_URL / KV_REST_API_URL (and the matching TOKEN) whose value starts with https://."
    );
  }
}

async function redis(cmd: (string | number)[]): Promise<unknown> {
  const r = await fetch(url()!, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "content-type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`Storage error ${r.status}`);
  const j = (await r.json()) as { result?: unknown; error?: string };
  if (j.error) throw new Error(`Storage error: ${j.error}`);
  return j.result;
}

const file = (name: string) => path.join(DIR, `${name}.json`);

export async function getJSON<T>(name: string): Promise<T | undefined> {
  assertStorage();
  if (usesRedis()) {
    const v = await redis(["GET", `crd:${name}`]);
    return typeof v === "string" ? (JSON.parse(v) as T) : undefined;
  }
  try { return JSON.parse(await fs.readFile(file(name), "utf8")) as T; } catch { return undefined; }
}

export async function setJSON(name: string, value: unknown): Promise<void> {
  assertStorage();
  const text = JSON.stringify(value);
  if (usesRedis()) {
    await redis(["SET", `crd:${name}`, text]);
    await redis(["SET", `crd:v:${name}`, String(Date.now())]);
    return;
  }
  await fs.mkdir(DIR, { recursive: true });
  const tmp = file(name) + ".tmp";
  await fs.writeFile(tmp, text, { mode: 0o600 });
  await fs.rename(tmp, file(name));
}

/** A number that changes whenever the named item is written (used to drop cached results) */
export async function version(name: string): Promise<number> {
  try {
    if (usesRedis()) return Number(await redis(["GET", `crd:v:${name}`])) || 0;
    return (await fs.stat(file(name))).mtimeMs;
  } catch { return 0; }
}

// One writer at a time per item: in-process queue, plus a short Redis lock across serverless instances
const queues = new Map<string, Promise<unknown>>();
export function locked<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(name) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(async () => {
    if (!usesRedis()) return fn();
    const mine = Math.random().toString(36).slice(2);
    let got = false;
    for (let i = 0; i < 50 && !got; i++) {
      got = (await redis(["SET", `crd:lock:${name}`, mine, "NX", "PX", 8000])) === "OK";
      if (!got) await new Promise((r) => setTimeout(r, 100));
    }
    try { return await fn(); }
    finally { if (got && (await redis(["GET", `crd:lock:${name}`])) === mine) await redis(["DEL", `crd:lock:${name}`]); }
  });
  queues.set(name, run);
  return run;
}

import { createThrottledFetch } from "gloomberb/utils";

import { CONTEXT_ORIGIN } from "./types";

/**
 * The member's own Context account, read with a member token.
 *
 * Connecting is Context's device flow: the plugin asks for a code, the member approves it at
 * tradeincontext.com/connect while signed in, and the plugin collects a READ-ONLY token
 * (scope read:account). The token can never arm, trade or change anything on Context.
 *
 * Where the token lives: the plugin's own state in Gloom's local database on this machine
 * (usePluginState). That store is not synced to Gloom Cloud. It is a file on disk, which is why
 * the token is read only and why Context lists it, with when it was last used, under
 * Connected apps, where the member can revoke it.
 *
 * Not in Gloom's browser version. There a plugin's requests go through Gloom Cloud's proxy, so
 * the token would pass through Gloom's servers. isBrowserHost() refuses to connect there.
 */

const accountFetch = createThrottledFetch({
  requestsPerMinute: 30,
  maxRetries: 1,
  timeoutMs: 15_000,
  backoffBaseMs: 500,
  dedupeGetRequests: false,
  defaultHeaders: { Accept: "application/json" },
});

export const CONNECT_URL = `${CONTEXT_ORIGIN}/connect`;
export const TOKEN_STATE_KEY = "contextAccountToken";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** True in Gloom's browser version, where requests go through Gloom Cloud's proxy. */
export function isBrowserHost(loc: { protocol?: string } | undefined = (globalThis as { location?: { protocol?: string } }).location): boolean {
  return !!loc && typeof loc.protocol === "string" && /^https?:$/.test(loc.protocol);
}

export function looksLikeToken(value: unknown): value is string {
  return typeof value === "string" && /^ctx_pat_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/.test(value);
}

// ── connecting ────────────────────────────────────────────────────────────────

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  url: string;
  intervalMs: number;
  expiresAt: number;
}

export async function startConnect(now = Date.now()): Promise<DeviceStart> {
  const res = await accountFetch.fetch(`${CONTEXT_ORIGIN}/api/agent/v1/device`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client: "Gloom", scopes: ["read:account"] }),
  });
  const j = obj(await res.json().catch(() => ({})));
  const deviceCode = str(j.device_code);
  const userCode = str(j.user_code);
  if (!res.ok || !deviceCode || !userCode) {
    throw new Error(str(j.error_description) ?? `Context answered ${res.status}.`);
  }
  // Only a link on Context's own site is ever shown or opened: a forged answer cannot send the member to
  // a look-alike page.
  const offered = str(j.verification_uri_complete);
  const safeUrl = offered && offered.startsWith(`${CONTEXT_ORIGIN}/connect`) ? offered : null;
  return {
    deviceCode,
    userCode,
    url: safeUrl ?? `${CONNECT_URL}?code=${encodeURIComponent(userCode)}`,
    intervalMs: Math.max(5, num(j.interval) ?? 5) * 1000,
    expiresAt: now + Math.max(60, num(j.expires_in) ?? 600) * 1000,
  };
}

export type PollResult =
  | { kind: "token"; token: string }
  | { kind: "pending" }
  | { kind: "slow" }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "error"; message: string };

/** Reads one answer of POST /api/agent/v1/token (RFC 8628 error names). Pure. */
export function readPoll(status: number, body: unknown): PollResult {
  const j = obj(body);
  if (status === 200 && looksLikeToken(j.access_token)) return { kind: "token", token: j.access_token };
  switch (j.error) {
    case "authorization_pending": return { kind: "pending" };
    case "slow_down": return { kind: "slow" };
    case "access_denied": return { kind: "denied" };
    case "expired_token": return { kind: "expired" };
  }
  return { kind: "error", message: str(j.error_description) ?? str(j.error) ?? `Context answered ${status}.` };
}

export async function pollConnect(deviceCode: string): Promise<PollResult> {
  try {
    const res = await accountFetch.fetch(`${CONTEXT_ORIGIN}/api/agent/v1/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_code: deviceCode }),
    });
    return readPoll(res.status, await res.json().catch(() => ({})));
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

// ── reading ───────────────────────────────────────────────────────────────────

export interface DeskRow {
  lane: "Intraday" | "Swing";
  name: string;
  armed: boolean;
  detail: string | null;
}

export interface ForwardRow {
  lane: "Intraday" | "Swing";
  strategy: string;
  trades: number;
  sessions: number;
  /** True only when Context says the record has reached its floor. */
  reportable: boolean;
  /** Copied from Context, and only present at or above the floor. */
  winRate: number | null;
  profitFactor: number | null;
  last: string | null;
}

export interface PositionRow {
  source: "Broker" | "Intraday desk" | "Swing desk";
  symbol: string;
  side: string | null;
  qty: number | null;
}

export interface PartError {
  part: string;
  message: string;
}

export interface Account {
  email: string | null;
  plan: string | null;
  desks: DeskRow[];
  intradayState: string | null;
  swingDeskOn: boolean | null;
  realMoney: string;
  forward: ForwardRow[];
  floor: { trades: number | null; sessions: number | null };
  positions: PositionRow[];
  /** true / false as the broker says; null when Context has not loaded it (see brokerNote). */
  brokerConnected: boolean | null;
  brokerNote: string | null;
  /** A part Context could not read, said in place rather than shown as empty. */
  errors: PartError[];
}

function partOk(part: unknown, name: string, errors: PartError[]): Obj | null {
  const p = obj(part);
  if (p.ok === true) return p;
  errors.push({ part: name, message: str(p.error) ?? "unreadable" });
  return null;
}

export function normalizeAccount(me: unknown, desks: unknown, forward: unknown, positions: unknown): Account {
  const errors: PartError[] = [];
  const m = obj(me);
  const d = obj(desks);
  const f = obj(forward);
  const p = obj(positions);

  const rows: DeskRow[] = [];
  const intra = partOk(d.intraday, "intraday desk", errors);
  for (const s of arr(intra?.strategies)) {
    const o = obj(s);
    const name = str(o.name);
    if (!name) continue;
    const syms = arr(o.symbols).filter((x) => typeof x === "string").join(" ");
    rows.push({ lane: "Intraday", name, armed: o.armed === true, detail: syms || str(o.timeframe) });
  }
  const swing = partOk(d.swing, "swing desk", errors);
  for (const s of arr(swing?.strategies)) {
    const o = obj(s);
    const name = str(o.name);
    if (!name) continue;
    rows.push({ lane: "Swing", name, armed: o.armed === true, detail: str(o.kind) });
  }
  rows.sort((a, b) => Number(b.armed) - Number(a.armed));

  const rm = partOk(d.real_money, "real money", errors);
  const realMoney = !rm
    ? "unknown"
    : rm.available !== true
      ? "off, every desk runs on paper"
      : arr(rm.arms).length
        ? `${arr(rm.arms).length} on real money`
        : "on, none armed";

  const fwd: ForwardRow[] = [];
  for (const [lane, key] of [["Intraday", "intraday"], ["Swing", "swing"]] as const) {
    const part = partOk(f[key], `${key} forward records`, errors);
    for (const r of arr(part?.records)) {
      const o = obj(r);
      const reportable = o.reportable === true;
      fwd.push({
        lane,
        strategy: arr(o.strategy).filter((x) => typeof x === "string").join(", ") || "(unnamed version)",
        trades: num(o.trades) ?? 0,
        sessions: num(o.sessions) ?? 0,
        reportable,
        winRate: reportable ? num(o.win_rate) : null,
        profitFactor: reportable ? num(o.profit_factor) : null,
        last: str(o.last),
      });
    }
  }
  const floor = obj(f.floor);

  const pos: PositionRow[] = [];
  const broker = partOk(p.broker, "broker positions", errors);
  for (const x of arr(broker?.positions)) {
    const o = obj(x);
    const symbol = str(o.symbol);
    if (symbol) pos.push({ source: "Broker", symbol, side: str(o.side), qty: num(o.qty) ?? num(Number(o.qty)) });
  }
  const isim = partOk(p.intraday_sim, "intraday desk positions", errors);
  for (const x of arr(isim?.open)) {
    const o = obj(x);
    const symbol = str(o.symbol);
    if (symbol) pos.push({ source: "Intraday desk", symbol, side: str(o.direction), qty: num(o.quantity) ?? num(o.qty) });
  }
  const ssim = partOk(p.swing_sim, "swing desk positions", errors);
  for (const x of arr(ssim?.open)) {
    const o = obj(x);
    const symbol = str(o.symbol);
    if (symbol) pos.push({ source: "Swing desk", symbol, side: str(o.direction), qty: num(o.shares) ?? num(o.qty) });
  }

  return {
    email: str(m.email),
    plan: str(obj(m.plan).label) ?? str(obj(m.plan).tier),
    desks: rows,
    intradayState: str(intra?.state),
    swingDeskOn: swing ? swing.desk_on === true : null,
    realMoney,
    forward: fwd,
    floor: { trades: num(floor.trades), sessions: num(floor.sessions) },
    positions: pos,
    brokerConnected: broker ? (broker.connected === true ? true : broker.connected === false ? false : null) : null,
    brokerNote: broker ? str(broker.note) : null,
    errors,
  };
}

export type ReadResult =
  | { kind: "ok"; account: Account }
  | { kind: "revoked" }
  | { kind: "rate_limited"; retryAfter: number }
  | { kind: "unavailable"; retryAfter: number; message: string }
  | { kind: "error"; message: string };

/** One refused answer -> what the pane does. Pure. The token is dropped ONLY when Context says it is dead
 *  (401 bad_token); "could not check" (503) or any other refusal keeps it. */
export function readRefusal(status: number, body: unknown): Exclude<ReadResult, { kind: "ok" }> {
  const j = obj(body);
  if (status === 401 && j.code === "bad_token") return { kind: "revoked" };
  if (status === 429) return { kind: "rate_limited", retryAfter: num(j.retry_after) ?? 60 };
  if (status === 503) {
    return { kind: "unavailable", retryAfter: num(j.retry_after) ?? 30, message: str(j.error) ?? "Context could not check the token just now." };
  }
  return { kind: "error", message: str(j.error) ?? `Context answered ${status}.` };
}

export async function readAccount(token: string, signal?: AbortSignal): Promise<ReadResult> {
  const headers = { Authorization: `Bearer ${token}` };
  try {
    const parts = await Promise.all(
      ["me", "desks", "forward", "positions"].map((p) =>
        accountFetch.fetch(`${CONTEXT_ORIGIN}/api/agent/v1/${p}`, { headers, signal })),
    );
    const bad = parts.find((r) => !r.ok);
    if (bad) return readRefusal(bad.status, await bad.json().catch(() => ({})));
    let bodies: unknown[];
    try {
      bodies = await Promise.all(parts.map((r) => r.json()));
    } catch {
      // e.g. a Cloudflare challenge page served with status 200
      return { kind: "error", message: "Context returned an unexpected page. Try again in a minute." };
    }
    const [me, desks, forward, positions] = bodies;
    return { kind: "ok", account: normalizeAccount(me, desks, forward, positions) };
  } catch (e) {
    if (signal?.aborted) return { kind: "error", message: "cancelled" };
    return { kind: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

export function forwardText(row: ForwardRow, floor: Account["floor"]): string {
  const count = `${row.trades} trades / ${row.sessions} sessions`;
  if (!row.reportable) {
    const need = floor.trades && floor.sessions ? ` (floor ${floor.trades} / ${floor.sessions})` : "";
    return `${count}, THIN SAMPLE${need}`;
  }
  const bits = [count];
  if (row.winRate !== null) bits.push(`${row.winRate}% wins`);
  if (row.profitFactor !== null) bits.push(`PF ${row.profitFactor}`);
  return bits.join(", ");
}

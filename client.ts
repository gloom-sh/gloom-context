import { createThrottledFetch } from "gloomberb/utils";

import {
  CONTEXT_ORIGIN,
  FORWARD_CARDS,
  type ForwardCardId,
  type ForwardFloor,
  type ForwardRecord,
  type ForwardStat,
} from "./types";

/**
 * Context's forward cards are public and change at most a few times a day,
 * so a slow, deduplicated client is plenty. Using the host transport keeps
 * the plugin working the same in the terminal and the desktop app.
 */
const contextFetch = createThrottledFetch({
  requestsPerMinute: 20,
  maxRetries: 2,
  timeoutMs: 15_000,
  backoffBaseMs: 500,
  dedupeGetRequests: true,
  defaultHeaders: { Accept: "application/json" },
});

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}
function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function day(value: unknown): string | null {
  const s = str(value);
  return s ? s.slice(0, 10) : null;
}
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function formatUsd(value: number): string {
  const sign = value < 0 ? "-" : "+";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function readFloor(raw: unknown, fallback?: Partial<ForwardFloor>): ForwardFloor {
  const f = obj(raw);
  return {
    trades: num(f.trades) ?? fallback?.trades ?? null,
    sessions: num(f.sessions) ?? fallback?.sessions ?? null,
    met: f.met === true,
  };
}

export function floorText(floor: ForwardFloor): string {
  const parts: string[] = [];
  if (floor.trades !== null) parts.push(`${floor.trades} trades`);
  if (floor.sessions !== null) parts.push(`${floor.sessions} sessions`);
  return parts.length ? parts.join(" + ") : "its floor";
}

/** XSP 0DTE iron fly: the current stint, sessions and the card's own P&L label. */
function readIronFly(card: Obj): ForwardRecord {
  const stints = arr(card.stints).map(obj);
  const stint = stints.find((s) => s.to === null) ?? stints[stints.length - 1] ?? {};
  const settled = num(stint.sessions_settled);
  const pnl = num(stint.total_pnl);
  const pnlLabel = str(stint.total_pnl_label);
  const stats: ForwardStat[] = [];
  if (settled !== null) {
    stats.push({
      label: "Settled sessions",
      value: String(settled),
      detail: `${num(stint.sessions_paper) ?? 0} paper, ${num(stint.sessions_live) ?? 0} real money`,
    });
  }
  if (pnl !== null) stats.push({ label: "P&L", value: formatUsd(pnl), detail: pnlLabel ?? undefined });
  const provisional = arr(stint.provisional).length;
  if (provisional) stats.push({ label: "Not counted yet", value: String(provisional), detail: "legs open at the bell" });
  for (const earlier of stints.filter((s) => s !== stint)) {
    const p = num(earlier.total_pnl);
    stats.push({
      label: `Earlier: ${str(earlier.label) ?? "stint " + String(earlier.stint)}`,
      value: p !== null ? formatUsd(p) : "-",
      detail: str(earlier.total_pnl_label) ?? undefined,
    });
  }
  const notes = [str(stint.note), str(obj(stint.floor).note), str(card.record_basis)].filter(
    (n): n is string => !!n,
  );
  return {
    id: "ironfly",
    name: "XSP 0DTE Iron Fly",
    since: day(stint.from) ?? day(card.record_start),
    unit: "sessions",
    count: settled,
    floor: readFloor(stint.floor),
    result: pnl !== null ? `${formatUsd(pnl)} at 1 contract (plain sum)` : "no settled sessions",
    stats,
    notes,
  };
}

/** SPY 7-Candle: trades and how each one ended (target, stop or time-out). */
function readSevenCandle(card: Obj): ForwardRecord {
  const fwd = obj(card.forward);
  const trades = num(fwd.trades);
  const out = obj(fwd.outcomes);
  const tp = num(out.tp) ?? 0;
  const sl = num(out.sl) ?? 0;
  const te = num(out.window_end) ?? 0;
  const holdout = obj(card.holdout);
  const stats: ForwardStat[] = [
    { label: "Trades", value: trades === null ? "-" : String(trades), detail: `${num(fwd.signals) ?? 0} signals` },
    { label: "Target / stop / time-out", value: `${tp} / ${sl} / ${te}` },
    { label: "Sessions judged", value: String(num(fwd.sessions_judged) ?? "-") },
  ];
  if (str(holdout.status)) {
    stats.push({
      label: "Hold-out (before the forward test)",
      value: str(holdout.status) ?? "-",
      detail: `${num(holdout.trades) ?? "?"} trades, ${str(holdout.period) ?? ""}`.trim(),
    });
  }
  return {
    id: "ml-spy-c",
    name: str(card.name) ?? "SPY 7-Candle",
    since: day(card.forward_from),
    unit: "trades",
    count: trades,
    floor: { trades: num(card.floor_trades), sessions: null, met: false },
    result: trades ? `${tp} hit target, ${sl} hit stop${te ? `, ${te} timed out` : ""}` : "no closed trades yet",
    stats,
    notes: [],
  };
}

/** Capitulation Run: trades on trigger days and how many beat SPY. */
function readCapitulation(card: Obj): ForwardRecord {
  const fwd = obj(card.forward);
  const trades = num(fwd.trades);
  const beat = num(fwd.beat_spy);
  const days = num(fwd.trigger_sessions);
  const stats: ForwardStat[] = [
    { label: "Trades", value: trades === null ? "-" : String(trades), detail: `on ${days ?? "?"} trigger days` },
  ];
  if (beat !== null && trades) stats.push({ label: "Beat SPY", value: `${beat} of ${trades}` });
  if (str(fwd.through_trigger_day)) stats.push({ label: "Scored through", value: str(fwd.through_trigger_day)! });
  const bt = obj(card.backtest);
  if (str(bt.verdict)) stats.push({ label: "Backtest verdict", value: str(bt.verdict)! });
  return {
    id: "capitulation-run",
    name: str(card.name) ?? "Capitulation Run",
    since: day(card.forward_from),
    unit: "trades",
    count: trades,
    floor: readFloor(fwd.floor),
    result: trades ? `${beat ?? "?"} of ${trades} beat SPY` : "no trades yet",
    stats,
    notes: [],
  };
}

/** Dip Model: a simulated forward replay plus a paper record. */
function readDipModel(card: Obj): ForwardRecord {
  const fwd = obj(card.forward);
  const paper = obj(card.paper);
  const trades = num(fwd.trades);
  const open = num(fwd.open_now);
  const won = num(fwd.won);
  const stats: ForwardStat[] = [
    { label: "Closed trades (simulated)", value: trades === null ? "-" : String(trades), detail: open ? `${open} open now` : undefined },
    { label: "Paper trades", value: String(num(paper.trades) ?? 0), detail: `${num(paper.open) ?? 0} open` },
  ];
  if (trades && won !== null) stats.push({ label: "Won", value: `${won} of ${trades}` });
  if (str(fwd.scored_through)) stats.push({ label: "Scored through", value: str(fwd.scored_through)! });
  const notes = [str(fwd.basis), str(fwd.caveat)].filter((n): n is string => !!n);
  const result = trades
    ? `${won ?? "?"} of ${trades} won (simulated)`
    : `no closed trades yet${open ? `, ${open} open` : ""}`;
  return {
    id: "wide-passer",
    name: (str(card.name) ?? "Dip Model").replace(/\s*\(forward test\)\s*$/i, ""),
    since: day(fwd.published_at),
    unit: "trades",
    count: trades,
    floor: readFloor(fwd.floor),
    result,
    stats,
    notes,
  };
}

const READERS: Record<ForwardCardId, (card: Obj) => ForwardRecord> = {
  ironfly: readIronFly,
  "ml-spy-c": readSevenCandle,
  "capitulation-run": readCapitulation,
  "wide-passer": readDipModel,
};

/** Turn one card response into a record, or null when it is not a card. */
export function normalizeCard(id: ForwardCardId, raw: unknown): ForwardRecord | null {
  const body = obj(raw);
  if (body.ok !== true) return null;
  const card = obj(body.card);
  if (!Object.keys(card).length) return null;
  return READERS[id](card);
}

export interface ForwardLoad {
  records: ForwardRecord[];
  /** Cards that could not be read, by id. One failure never empties the pane. */
  failed: ForwardCardId[];
}

export async function loadForwardRecords(signal?: AbortSignal): Promise<ForwardLoad> {
  const results = await Promise.all(
    FORWARD_CARDS.map(async ({ id, path }) => {
      try {
        const response = await contextFetch.fetch(`${CONTEXT_ORIGIN}${path}`, { signal });
        if (!response.ok) return { id, record: null };
        return { id, record: normalizeCard(id, await response.json()) };
      } catch {
        return { id, record: null };
      }
    }),
  );
  return {
    records: results.flatMap((r) => (r.record ? [r.record] : [])),
    failed: results.filter((r) => !r.record).map((r) => r.id),
  };
}

/**
 * The /charts address for a Gloom ticker, or null when Context cannot chart
 * it. Context charts US stocks and ETFs (Alpaca data); /charts reads
 * ?symbol= and ignores anything that fails its own symbol check.
 */
export function contextChartUrl(meta: {
  ticker?: string;
  currency?: string;
  assetCategory?: string;
}): string | null {
  const raw = String(meta.ticker ?? "").trim().toUpperCase();
  if (meta.currency && meta.currency.toUpperCase() !== "USD") return null;
  if (meta.assetCategory && !["STK", "ETF"].includes(meta.assetCategory.toUpperCase())) return null;
  // Gloom keys a listing as SYMBOL or SYMBOL:EXCHANGE; Yahoo-style share classes use a dash (BRK-B).
  const base = raw.split(":")[0] ?? "";
  const symbol = base.replace(/-([A-Z])$/, ".$1");
  if (!/^[A-Z][A-Z0-9]{0,5}(\.[A-Z])?$/.test(symbol)) return null;
  return `${CONTEXT_ORIGIN}/charts?symbol=${encodeURIComponent(symbol)}`;
}


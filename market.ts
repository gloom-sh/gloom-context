import { createThrottledFetch } from "gloomberb/utils";

import { CONTEXT_ORIGIN } from "./types";

/**
 * Two public Context engines for a glance screen.
 *
 * - /api/rotation/live: the market regime (RISK_ON / DEFENSIVE / NEUTRAL) from
 *   the top 3 sectors by 15-minute strength against SPY, and which sectors
 *   money is flowing into and out of.
 * - /api/tape/anomaly: how big SPY's last 2-minute move was, in multiples of a
 *   normal move for that minute of the day.
 *
 * The plugin shows the server's own verdicts (regime label, tape state) and
 * never recomputes them, so Gloom and Context cannot disagree.
 */
const marketFetch = createThrottledFetch({
  requestsPerMinute: 10,
  maxRetries: 1,
  timeoutMs: 15_000,
  backoffBaseMs: 500,
  dedupeGetRequests: true,
  defaultHeaders: { Accept: "application/json" },
});

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];

export type RegimeLabel = "RISK_ON" | "DEFENSIVE" | "NEUTRAL";

export interface RegimeRead {
  label: RegimeLabel;
  flowingIn: string[];
  flowingOut: string[];
  /** Sector names in the server's order: strongest over the last 15 minutes first. */
  leaders: string[];
  spyChangePct: number | null;
  /** The server's timestamp, as sent (Eastern, no zone). */
  asOf: string | null;
}

/** Null when the body is not a regime read; never a default label. */
export function normalizeRegime(raw: unknown): RegimeRead | null {
  const body = obj(raw);
  if (body.ok !== true) return null;
  const label = str(body.regime);
  if (label !== "RISK_ON" && label !== "DEFENSIVE" && label !== "NEUTRAL") return null;
  const sectors = Array.isArray(body.sectors) ? body.sectors.map(obj) : [];
  return {
    label,
    flowingIn: names(body.flowing_in),
    flowingOut: names(body.flowing_out),
    leaders: sectors.slice(0, 3).map((s) => str(s.name) ?? str(s.symbol) ?? "?"),
    spyChangePct: num(body.spy_change),
    asOf: str(body.timestamp),
  };
}

export type TapeState = "extreme" | "unusual" | null;

export interface TapeRead {
  symbol: string;
  /** Last 2-minute move in multiples of a normal move for that minute. */
  score: number | null;
  /** The server's verdict. Null is a normal-sized move, or no verdict on a stale bar. */
  state: TapeState;
  moveBp: number | null;
  stale: boolean;
  ageMin: number | null;
  /** Bars looked at: the heartbeat. Zero means the feed is not being read. */
  scanned: number | null;
  unusualAt: number;
  extremeAt: number;
  /** The bar the score belongs to, so an alert fires once per bar. */
  barEpoch: number | null;
  note: string | null;
  error: string | null;
}

export function normalizeTape(raw: unknown): TapeRead | null {
  const body = obj(raw);
  if (body.ok !== true) {
    const err = str(body.error);
    return err
      ? {
          symbol: str(body.symbol) ?? "SPY", score: null, state: null, moveBp: null, stale: true, ageMin: null,
          scanned: num(body.scanned), unusualAt: 12, extremeAt: 20, barEpoch: null, note: null, error: err,
        }
      : null;
  }
  const thresholds = obj(body.thresholds);
  const state = str(body.state);
  return {
    symbol: str(body.symbol) ?? "SPY",
    score: num(body.score),
    state: state === "extreme" || state === "unusual" ? state : null,
    moveBp: num(body.move_bp),
    stale: body.stale === true,
    ageMin: num(body.age_min),
    scanned: num(body.scanned),
    unusualAt: num(thresholds.unusual) ?? 12,
    extremeAt: num(thresholds.extreme) ?? 20,
    barEpoch: num(body.bar_epoch),
    note: str(body.note),
    error: str(body.error),
  };
}

/** True only for a fresh bar the server itself calls extreme or unusual. */
export function tapeAlertLevel(tape: TapeRead | null): TapeState {
  if (!tape || tape.stale || tape.error) return null;
  return tape.state;
}

async function getJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await marketFetch.fetch(`${CONTEXT_ORIGIN}${path}`, { signal });
  if (!response.ok) throw new Error(`Context ${path} answered ${response.status}`);
  return response.json();
}

export async function loadRegime(signal?: AbortSignal): Promise<RegimeRead | null> {
  return normalizeRegime(await getJson("/api/rotation/live", signal));
}

export async function loadTape(signal?: AbortSignal): Promise<TapeRead | null> {
  return normalizeTape(await getJson("/api/tape/anomaly?symbol=SPY", signal));
}

export function regimeWord(label: RegimeLabel): string {
  return label === "RISK_ON" ? "RISK ON" : label;
}

/** "2.3x" with one decimal under 10, none above. */
export function formatMultiple(score: number): string {
  return `${score < 10 ? score.toFixed(1) : Math.round(score)}x`;
}

/**
 * True when the server's Eastern timestamp falls outside 09:30-16:00 on a
 * weekday. After the close the 15-minute read runs on thin after-hours prints
 * (measured: it changed between 16:38 and 17:02 ET on 2026-11-18), so the tile
 * says so. Null when the time cannot be read.
 */
export function outsideRegularHours(ts: string | null): boolean | null {
  const m = ts?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const weekday = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).getUTCDay();
  if (weekday === 0 || weekday === 6) return true;
  const minutes = +m[4]! * 60 + +m[5]!;
  return minutes < 9 * 60 + 30 || minutes >= 16 * 60;
}

/** "16:38 ET" from the server's naive Eastern timestamp. */
export function formatAsOf(ts: string | null): string | null {
  const m = ts?.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]} ET` : null;
}

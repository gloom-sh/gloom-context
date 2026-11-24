export const CONTEXT_PLUGIN_ID = "context";
export const CONTEXT_PANE_ID = "context-forward";

export const CONTEXT_HOST = "www.tradeincontext.com";
export const CONTEXT_ORIGIN = `https://${CONTEXT_HOST}`;
export const STRATEGIES_URL = `${CONTEXT_ORIGIN}/strategies#forward`;

/** The four house forward tests, each read from its public card route. */
export const FORWARD_CARDS = [
  { id: "ironfly", path: "/api/ironfly/card" },
  { id: "ml-spy-c", path: "/api/house/ml-spy-c/card" },
  { id: "capitulation-run", path: "/api/house/capitulation-run/card" },
  { id: "wide-passer", path: "/api/house/wide-passer/card" },
] as const;

export type ForwardCardId = (typeof FORWARD_CARDS)[number]["id"];

export interface ForwardFloor {
  trades: number | null;
  sessions: number | null;
  /** Only true when the card itself says so. */
  met: boolean;
}

export interface ForwardStat {
  label: string;
  value: string;
  detail?: string;
}

/**
 * One forward record, reduced to what the pane shows. Every figure is copied
 * from the card Context serves; nothing here is computed beyond counting.
 */
export interface ForwardRecord {
  id: ForwardCardId;
  name: string;
  /** First day of the forward record, YYYY-MM-DD. */
  since: string | null;
  /** What `count` counts: "sessions" or "trades". */
  unit: "sessions" | "trades";
  count: number | null;
  floor: ForwardFloor;
  /** One line, the card's own words or figures. */
  result: string;
  stats: ForwardStat[];
  /** Plain statements the card makes about its own basis. */
  notes: string[];
}

export const MARKET_PANE_ID = "context-market";
export const ACCOUNT_PANE_ID = "context-account";
export const CIRCUIT_PANE_ID = "context-circuit";

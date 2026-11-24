import type { GloomPlugin } from "gloomberb/types/plugin";
import { useRendererHost } from "gloomberb/ui";

import { contextChartUrl } from "./client";
import { ContextAccountPane } from "./account-pane";
import { ContextCircuitPane } from "./circuit-pane";
import { ContextMarketPane } from "./market-pane";
import { ContextForwardPane } from "./pane";
import { ACCOUNT_PANE_ID, CIRCUIT_PANE_ID, CONTEXT_HOST, CONTEXT_PANE_ID, CONTEXT_PLUGIN_ID, MARKET_PANE_ID } from "./types";

/**
 * Context for Gloom.
 *
 * - "Open in Context" (CX <symbol>, Ctrl+Shift+X, command bar Actions, ticker right-click):
 *   Context's chart opens on that symbol in the browser.
 * - CTX: Context's four house forward tests, read from their public cards.
 * - CXR: market regime and SPY tape, read from public routes.
 * - CXA: the member's own desks, forward records and positions, with a read-only token.
 * - CIR: the member's armed intraday strategy drawn by Context's Circuit (desktop app).
 *
 * Every request goes to www.tradeincontext.com and nowhere else.
 */
/**
 * How Gloom opens a link in the system browser. It is only reachable through a
 * hook, and a ticker action runs outside React, so an always-mounted status
 * widget (which draws nothing) keeps the current host here.
 *
 * Do NOT fall back to `openUrl` from gloomberb/components: in the desktop app
 * it calls window.open, which opens a bare popup window inside Gloom with no
 * close button (measured 2026-11-18) instead of the browser.
 */
let openExternal: ((url: string) => Promise<unknown>) | null = null;

function HostKeeper() {
  const host = useRendererHost();
  openExternal = (url) => host.openExternal(url);
  return null;
}

export const contextPlugin: GloomPlugin = {
  id: CONTEXT_PLUGIN_ID,
  name: "Context",
  version: "0.1.0",
  description: "Open a ticker on Context's charts, and follow Context's forward tests and your own desks",
  homepage: "https://www.tradeincontext.com",
  toggleable: true,
  targets: ["tui", "desktop", "web"],
  hosts: [CONTEXT_HOST],

  panes: [
    {
      id: CONTEXT_PANE_ID,
      name: "Context Forward Tests",
      icon: "C",
      component: ContextForwardPane,
      defaultPosition: "right",
      defaultMode: "floating",
      defaultFloatingSize: { width: 100, height: 14 },
    },
    {
      id: MARKET_PANE_ID,
      name: "Context Market Read",
      icon: "C",
      component: ContextMarketPane,
      defaultPosition: "right",
      defaultMode: "floating",
      defaultFloatingSize: { width: 90, height: 16 },
    },
    {
      // The member's own account, with a read-only Context token. c connects.
      id: ACCOUNT_PANE_ID,
      name: "Context: My Desks",
      icon: "C",
      component: ContextAccountPane,
      defaultPosition: "right",
      defaultMode: "floating",
      defaultFloatingSize: { width: 90, height: 26 },
    },
    {
      // Context's Circuit shell, fed the member's engine room with the CXA token.
      id: CIRCUIT_PANE_ID,
      name: "Context: Circuit",
      icon: "C",
      component: ContextCircuitPane,
      defaultPosition: "right",
      defaultMode: "floating",
      defaultFloatingSize: { width: 160, height: 44 },
    },
  ],

  paneTemplates: [
    {
      id: "context-forward-pane",
      paneId: CONTEXT_PANE_ID,
      label: "Context Forward Tests",
      description: "Context's house strategies traded forward since their start dates, with each record's sample size.",
      keywords: ["context", "forward", "test", "strategy", "iron fly", "track record"],
      shortcut: { prefix: "CTX" },
      createInstance: () => ({ placement: "floating" }),
    },
    {
      id: "context-market-pane",
      paneId: MARKET_PANE_ID,
      label: "Context Market Read",
      description: "Context's market regime from 15-minute sector strength, and how unusual SPY's last 2-minute move was.",
      keywords: ["context", "regime", "risk on", "defensive", "rotation", "tape", "anomaly", "spy"],
      shortcut: { prefix: "CXR" },
      createInstance: () => ({ placement: "floating" }),
    },
    {
      id: "context-account-pane",
      paneId: ACCOUNT_PANE_ID,
      label: "Context: My Desks",
      description: "Your own Context account: armed strategies, forward records and open positions. Connect once with a read-only token.",
      keywords: ["context", "my desks", "account", "strategies", "positions", "forward", "tradeincontext"],
      shortcut: { prefix: "CXA" },
      createInstance: () => ({ placement: "floating" }),
    },
    {
      id: "context-circuit-pane",
      paneId: CIRCUIT_PANE_ID,
      label: "Context: Circuit",
      description: "Your armed intraday strategy drawn live: each rule's reading on the latest bar, and today's replay. Uses the CXA connection.",
      keywords: ["context", "circuit", "engine room", "strategy", "rules", "live", "tradeincontext"],
      shortcut: { prefix: "CIR" },
      createInstance: () => ({ placement: "floating" }),
    },
  ],

  slots: {
    "status:widget": HostKeeper,
  },

  setup(ctx) {
    async function open(url: string) {
      if (!openExternal) {
        ctx.notify({ body: `Could not open the browser. Open ${url} yourself.`, type: "error", duration: 8000 });
        return;
      }
      try {
        const opened = await openExternal(url);
        if (opened === false) throw new Error("the host refused the link");
      } catch (error) {
        ctx.log.error(`Open in Context failed: ${error instanceof Error ? error.message : String(error)}`);
        ctx.notify({ body: `Could not open the browser. Open ${url} yourself.`, type: "error", duration: 8000 });
      }
    }

    /** The /charts address for a symbol, using Gloom's listing when it has one. */
    function urlFor(symbol: string | null | undefined): string | null {
      const s = String(symbol ?? "").trim();
      if (!s) return null;
      const meta = ctx.getTicker(s)?.metadata;
      return contextChartUrl(meta ?? { ticker: s });
    }

    // The ticker the person last selected, for CX with no symbol and Ctrl+Shift+X.
    let lastSymbol: string | null = null;
    ctx.on("ticker:selected", ({ symbol }) => {
      if (symbol) lastSymbol = symbol;
    });

    async function openSelected() {
      const url = urlFor(lastSymbol);
      if (url) return open(url);
      ctx.notify({
        body: lastSymbol
          ? `Context can't chart ${lastSymbol} (US stocks and ETFs only).`
          : "Select a ticker first, or type CX and a symbol (CX NVDA).",
        type: "info",
      });
    }

    ctx.registerTickerAction({
      id: "context-open-chart",
      label: "Open in Context",
      keywords: ["context", "chart", "open", "tradeincontext"],
      filter: (ticker) => contextChartUrl(ticker.metadata) !== null,
      async execute(ticker) {
        const url = contextChartUrl(ticker.metadata);
        if (url) await open(url);
      },
    });

    // Fastest path: type CX NVDA in the command bar and press Enter.
    ctx.registerCommand({
      id: "context-open-symbol",
      label: "Open in Context",
      keywords: ["context", "chart", "open", "tradeincontext"],
      category: "navigation",
      description: "Chart a symbol on Context (CX NVDA)",
      shortcut: "CX",
      shortcutArg: {
        kind: "ticker",
        placeholder: "symbol",
        parse: (arg, context) => ({ symbol: (arg.trim() || context.activeTicker || "").toUpperCase() }),
      },
      async execute(values) {
        const typed = values?.symbol?.trim();
        if (!typed) return openSelected();
        const url = urlFor(typed);
        if (url) return open(url);
        ctx.notify({ body: `Context can't chart ${typed} (US stocks and ETFs only).`, type: "info" });
      },
    });

    // One key. Movable in Help > Shortcuts. "Selected" here is the FOCUSED PANE's
    // ticker, not a row clicked inside a pane: the quote monitor's is its own
    // first symbol (ES=F on Catalyst Watch), so a row there never reaches us
    // (measured 2026-11-18). When the focused ticker can't be charted, the key
    // opens the command bar on "CX " instead of doing nothing.
    ctx.registerShortcut({
      id: "context-open-selected",
      key: "x",
      ctrl: true,
      shift: true,
      description: "Open the focused ticker in Context, or start typing CX",
      execute: () => {
        const url = urlFor(lastSymbol);
        if (url) void open(url);
        else ctx.openCommandBar("CX ");
      },
    });
  },
};

export default contextPlugin;

import { describe, expect, test } from "bun:test";

import capitulation from "./fixtures/house_capitulation-run_card.json";
import sevenCandle from "./fixtures/house_ml-spy-c_card.json";
import dipModel from "./fixtures/house_wide-passer_card.json";
import ironfly from "./fixtures/ironfly_card.json";
import { contextChartUrl, normalizeCard } from "./client";

// Fixtures are the live public cards as served on 2026-11-18.

describe("normalizeCard", () => {
  test("iron fly reads the current stint and the card's own P&L label", () => {
    const r = normalizeCard("ironfly", ironfly)!;
    expect(r.since).toBe("2026-09-22");
    expect(r.count).toBe(37);
    expect(r.unit).toBe("sessions");
    expect(r.result).toBe("+$1,569 at 1 contract (plain sum)");
    expect(r.floor).toEqual({ trades: 100, sessions: 20, met: false });
    expect(r.stats.some((s) => s.detail === "29 paper, 8 real money")).toBe(true);
    // the earlier stint is shown, not pooled into the current one
    expect(r.stats.some((s) => s.label.startsWith("Earlier") && s.value === "+$648.5")).toBe(true);
  });

  test("SPY 7-Candle counts outcomes, no win rate", () => {
    const r = normalizeCard("ml-spy-c", sevenCandle)!;
    expect(r.count).toBe(4);
    expect(r.result).toBe("2 hit target, 2 hit stop");
    expect(r.floor.trades).toBe(50);
    expect(r.floor.met).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/win ?rate|%/i);
  });

  test("Capitulation Run", () => {
    const r = normalizeCard("capitulation-run", capitulation)!;
    expect(r.count).toBe(45);
    expect(r.result).toBe("25 of 45 beat SPY");
    expect(r.floor).toEqual({ trades: 100, sessions: 20, met: false });
  });

  test("Dip Model with no closed trades says so and carries its simulated basis", () => {
    const r = normalizeCard("wide-passer", dipModel)!;
    expect(r.name).toBe("Dip Model");
    expect(r.count).toBe(0);
    expect(r.result).toBe("no closed trades yet, 3 open");
    expect(r.notes.join(" ")).toMatch(/simulated/i);
  });

  test("never reports a floor as met unless the card says so", () => {
    const tampered = structuredClone(capitulation) as any;
    delete tampered.card.forward.floor.met;
    expect(normalizeCard("capitulation-run", tampered)!.floor.met).toBe(false);
    tampered.card.forward.floor.met = true;
    expect(normalizeCard("capitulation-run", tampered)!.floor.met).toBe(true);
  });

  test("refuses a non-card body instead of drawing zeros", () => {
    expect(normalizeCard("ironfly", { ok: false })).toBeNull();
    expect(normalizeCard("ironfly", { ok: true })).toBeNull();
    expect(normalizeCard("ironfly", "<html>")).toBeNull();
  });
});

describe("contextChartUrl", () => {
  test("US stocks and ETFs open /charts", () => {
    expect(contextChartUrl({ ticker: "NVDA", currency: "USD", assetCategory: "STK" })).toBe(
      "https://www.tradeincontext.com/charts?symbol=NVDA",
    );
    expect(contextChartUrl({ ticker: "SPY" })).toBe("https://www.tradeincontext.com/charts?symbol=SPY");
    expect(contextChartUrl({ ticker: "BRK-B", currency: "USD" })).toBe(
      "https://www.tradeincontext.com/charts?symbol=BRK.B",
    );
  });

  test("anything Context cannot chart gets no action", () => {
    for (const ticker of ["^VIX", "ES=F", "EURUSD=X", "BTC-USD", "", "<x>"]) {
      expect(contextChartUrl({ ticker })).toBeNull();
    }
    expect(contextChartUrl({ ticker: "SHOP", currency: "CAD" })).toBeNull();
    expect(contextChartUrl({ ticker: "ESZ6", assetCategory: "FUT" })).toBeNull();
  });
});


import { describe, expect, test } from "bun:test";

import rotation from "./fixtures/rotation_live.json";
import tape from "./fixtures/tape_anomaly.json";
import {
  formatAsOf,
  formatMultiple,
  normalizeRegime,
  normalizeTape,
  outsideRegularHours,
  regimeWord,
  tapeAlertLevel,
} from "./market";

describe("outsideRegularHours", () => {
  test("labels after-hours and weekend reads, not the regular session", () => {
    expect(outsideRegularHours("2026-11-18T16:38:11.5")).toBe(true); // Wednesday after the close
    expect(outsideRegularHours("2026-11-18T09:29:00")).toBe(true);
    expect(outsideRegularHours("2026-11-18T09:30:00")).toBe(false);
    expect(outsideRegularHours("2026-11-18T15:59:00")).toBe(false);
    expect(outsideRegularHours("2026-11-21T11:00:00")).toBe(true); // Saturday
    expect(outsideRegularHours(null)).toBeNull();
    expect(outsideRegularHours("garbage")).toBeNull();
  });
});

// Fixtures are the live public responses of 2026-11-18 after the close
// (your_names and _debug removed before saving).

describe("normalizeRegime", () => {
  test("reads the live response", () => {
    const r = normalizeRegime(rotation)!;
    expect(r.label).toBe("NEUTRAL");
    expect(r.flowingIn).toEqual(["Technology"]);
    expect(r.flowingOut).toEqual(["Industrials", "Cons. Discretionary"]);
    expect(r.leaders.length).toBe(3);
    expect(formatAsOf(r.asOf)).toBe("16:38 ET");
    expect(regimeWord("RISK_ON")).toBe("RISK ON");
  });

  test("an unknown or missing label is refused, never defaulted", () => {
    expect(normalizeRegime({ ...rotation, regime: "BULLISH" })).toBeNull();
    expect(normalizeRegime({ ...rotation, regime: undefined })).toBeNull();
    expect(normalizeRegime({ ok: false, error: "x" })).toBeNull();
    expect(normalizeRegime("<html>")).toBeNull();
  });
});

describe("normalizeTape", () => {
  test("reads the live response, stale after the close", () => {
    const t = normalizeTape(tape)!;
    expect(t.score).toBe(2.33);
    expect(t.state).toBeNull();
    expect(t.stale).toBe(true);
    expect(t.unusualAt).toBe(12);
    expect(t.extremeAt).toBe(20);
    expect(t.scanned).toBe(582);
    expect(formatMultiple(2.33)).toBe("2.3x");
    expect(formatMultiple(23.4)).toBe("23x");
  });

  test("alerts only on a fresh bar the server itself calls unusual or extreme", () => {
    const base = normalizeTape(tape)!;
    expect(tapeAlertLevel(base)).toBeNull(); // stale, normal
    expect(tapeAlertLevel({ ...base, stale: false })).toBeNull(); // fresh, normal
    expect(tapeAlertLevel({ ...base, stale: false, state: "extreme" })).toBe("extreme");
    expect(tapeAlertLevel({ ...base, stale: true, state: "extreme" })).toBeNull(); // stale never alerts
    expect(tapeAlertLevel({ ...base, stale: false, state: "unusual", error: "x" })).toBeNull();
    // a big score without the server's verdict is not an alert: the plugin never judges
    expect(tapeAlertLevel({ ...base, stale: false, score: 40, state: null })).toBeNull();
  });

  test("a server error is shown as an error, not as a quiet tape", () => {
    const t = normalizeTape({ ok: false, symbol: "SPY", score: null, state: null, scanned: 0, error: "tape_anomaly unavailable (x)" })!;
    expect(t.error).toContain("unavailable");
    expect(t.score).toBeNull();
    expect(tapeAlertLevel(t)).toBeNull();
    expect(normalizeTape({ ok: false })).toBeNull();
  });
});

import { describe, expect, test } from "bun:test";

import desks from "./fixtures/agent_desks.json";
import forward from "./fixtures/agent_forward.json";
import me from "./fixtures/agent_me.json";
import positions from "./fixtures/agent_positions.json";
import { forwardText, isBrowserHost, looksLikeToken, normalizeAccount, readPoll, readRefusal } from "./account";

// Fixtures: Context's agent_reads output for the test account (desktop copy of the data, 2026-11-18),
// email and handle replaced; the broker part is a realistic connected shape (it needs the server).

describe("normalizeAccount", () => {
  const a = normalizeAccount(me, desks, forward, positions);

  test("reads every part without an error", () => {
    expect(a.errors).toEqual([]);
    expect(a.email).toBe("member@example.com");
  });

  test("lists armed strategies first", () => {
    expect(a.desks.length).toBeGreaterThan(0);
    const firstUnarmed = a.desks.findIndex((d) => !d.armed);
    const lastArmed = a.desks.map((d) => d.armed).lastIndexOf(true);
    expect(firstUnarmed === -1 || lastArmed < firstUnarmed).toBe(true);
    expect(a.desks.some((d) => d.lane === "Swing")).toBe(true);
  });

  test("a forward record below its floor carries no rates and says THIN SAMPLE", () => {
    expect(a.forward.length).toBeGreaterThan(0);
    for (const f of a.forward) {
      if (!f.reportable) {
        expect(f.winRate).toBeNull();
        expect(f.profitFactor).toBeNull();
        expect(forwardText(f, a.floor)).toContain("THIN SAMPLE");
      }
    }
  });

  test("a win rate is never shown below the floor, even if the server sent one", () => {
    const fake = structuredClone(forward) as any;
    fake.intraday.records[0].reportable = false;
    fake.intraday.records[0].win_rate = 88.8;
    const b = normalizeAccount(me, desks, fake, positions);
    expect(b.forward[0]!.winRate).toBeNull();
    expect(forwardText(b.forward[0]!, b.floor)).not.toContain("88.8");
  });

  test("rates show at or above the floor, copied as given", () => {
    const fake = structuredClone(forward) as any;
    Object.assign(fake.intraday.records[0], { reportable: true, win_rate: 51.2, profit_factor: 1.31, trades: 140, sessions: 30 });
    const b = normalizeAccount(me, desks, fake, positions);
    expect(forwardText(b.forward[0]!, b.floor)).toBe("140 trades / 30 sessions, 51.2% wins, PF 1.31");
  });

  test("broker positions are read", () => {
    expect(a.brokerConnected).toBe(true);
    expect(a.positions.some((p) => p.source === "Broker" && p.symbol === "SPY")).toBe(true);
  });

  test("a broker Context has not loaded is not called disconnected", () => {
    const p = structuredClone(positions) as any;
    p.broker = { ok: true, connected: null, positions: [], orders: [], note: "Context has not loaded your broker since it last restarted." };
    const b = normalizeAccount(me, desks, forward, p);
    expect(b.brokerConnected).toBeNull();
    expect(b.brokerNote).toContain("not loaded");
  });

  test("a part the server could not read is reported, never shown as empty", () => {
    const bad = structuredClone(positions) as any;
    bad.broker = { ok: false, error: "Broker positions are read only by the running server." };
    const b = normalizeAccount(me, desks, forward, bad);
    expect(b.errors.map((e) => e.part)).toContain("broker positions");
    expect(b.brokerConnected).toBeNull();
  });

  test("real money off is said plainly", () => {
    expect(a.realMoney).toContain("paper");
  });
});

describe("connecting", () => {
  test("RFC 8628 answers", () => {
    const tok = `ctx_pat_${"a".repeat(16)}_${"B".repeat(43)}`;
    expect(readPoll(200, { access_token: tok })).toEqual({ kind: "token", token: tok });
    expect(readPoll(400, { error: "authorization_pending" }).kind).toBe("pending");
    expect(readPoll(400, { error: "slow_down" }).kind).toBe("slow");
    expect(readPoll(400, { error: "access_denied" }).kind).toBe("denied");
    expect(readPoll(400, { error: "expired_token" }).kind).toBe("expired");
    expect(readPoll(500, "<html>").kind).toBe("error");
    expect(readPoll(200, { access_token: "not-a-token" }).kind).toBe("error");
  });

  test("the token is dropped only when Context says it is dead", () => {
    expect(readRefusal(401, { code: "bad_token" }).kind).toBe("revoked");
    expect(readRefusal(401, { code: "no_token" }).kind).toBe("error");
    expect(readRefusal(503, { code: "check_unavailable", retry_after: 30 }).kind).toBe("unavailable");
    expect(readRefusal(429, { retry_after: 12 })).toEqual({ kind: "rate_limited", retryAfter: 12 });
    expect(readRefusal(500, "<html>").kind).toBe("error");
  });

  test("only a well-formed token is kept", () => {
    expect(looksLikeToken(`ctx_pat_${"0".repeat(16)}_${"x".repeat(43)}`)).toBe(true);
    expect(looksLikeToken("ctx_pat_short")).toBe(false);
    expect(looksLikeToken(null)).toBe(false);
  });

  test("refuses to connect in Gloom's browser version", () => {
    expect(isBrowserHost({ protocol: "https:" })).toBe(true);
    expect(isBrowserHost({ protocol: "http:" })).toBe(true);
    expect(isBrowserHost({ protocol: "views:" })).toBe(false); // the desktop app
    expect(isBrowserHost(undefined)).toBe(false); // the terminal
  });
});

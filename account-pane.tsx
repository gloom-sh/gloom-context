import { useCallback, useEffect, useRef, useState } from "react";

import { EmptyState, PaneStatusBody, useExternalLinkFooter, type PaneFooterSegment } from "gloomberb/components";
import { usePluginState, useShortcut } from "gloomberb/react";
import { colors } from "gloomberb/theme";
import type { PaneProps } from "gloomberb/types/plugin";
import { Box, ScrollBox, Text } from "gloomberb/ui";
import { formatRelativeAge } from "gloomberb/utils";

import {
  CONNECT_URL,
  TOKEN_STATE_KEY,
  forwardText,
  isBrowserHost,
  looksLikeToken,
  pollConnect,
  readAccount,
  startConnect,
  type Account,
  type DeviceStart,
} from "./account";
import { ACCOUNT_PANE_ID, CONTEXT_HOST } from "./types";

const REFRESH_MS = 60_000;

type Phase =
  | { kind: "signed-out"; note?: string }
  | { kind: "connecting"; device: DeviceStart; note?: string }
  | { kind: "loading" }
  | { kind: "ready"; account: Account; at: number }
  | { kind: "error"; message: string; account?: Account; at?: number };

/**
 * Context: My Desks (CXA). The member's own Context account, read with a read-only token.
 * c connects (Context's device flow), x forgets the token on this machine, o opens Context.
 */
export function ContextAccountPane({ focused, width, height }: PaneProps) {
  const [stored, setStored] = usePluginState<string>(TOKEN_STATE_KEY, "");
  const token = looksLikeToken(stored) ? stored : "";
  const [phase, setPhase] = useState<Phase>(() => (token ? { kind: "loading" } : { kind: "signed-out" }));
  const reqRef = useRef<AbortController | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every connect attempt gets a generation. Cancel, a new attempt and closing the pane bump it, and a poll whose
  // generation is stale does nothing: it cannot store a token after a cancel or clear a newer attempt's timer.
  const genRef = useRef(0);
  const browser = isBrowserHost();

  const stopPolling = () => {
    if (pollRef.current) clearTimeout(pollRef.current);
    pollRef.current = null;
  };

  const refresh = useCallback(() => {
    if (!token) return;
    reqRef.current?.abort();
    const controller = new AbortController();
    reqRef.current = controller;
    readAccount(token, controller.signal).then((r) => {
      if (controller.signal.aborted) return;
      if (r.kind === "ok") setPhase({ kind: "ready", account: r.account, at: Date.now() });
      else if (r.kind === "revoked") {
        setStored("");
        setPhase({ kind: "signed-out", note: "Context no longer accepts this connection (revoked, expired, signed out everywhere, or a password change). Press c to connect again." });
      } else if (r.kind === "rate_limited" || r.kind === "unavailable") {
        const why = r.kind === "rate_limited" ? "Context asked to slow down" : r.message;
        setPhase((p) => ({ kind: "error", message: `${why} Next try within a minute.`,
          account: p.kind === "ready" ? p.account : p.kind === "error" ? p.account : undefined,
          at: p.kind === "ready" ? p.at : p.kind === "error" ? p.at : undefined }));
      } else {
        setPhase((p) => ({ kind: "error", message: r.message,
          account: p.kind === "ready" ? p.account : p.kind === "error" ? p.account : undefined,
          at: p.kind === "ready" ? p.at : p.kind === "error" ? p.at : undefined }));
      }
    });
  }, [token, setStored]);

  useEffect(() => {
    if (!token) return;
    setPhase({ kind: "loading" });
    refresh();
    const t = setInterval(refresh, REFRESH_MS);
    return () => {
      clearInterval(t);
      reqRef.current?.abort();
    };
  }, [token, refresh]);

  useEffect(() => () => {
    genRef.current += 1;
    stopPolling();
  }, []);

  const poll = useCallback((device: DeviceStart, delay: number, gen: number) => {
    if (gen !== genRef.current) return;
    stopPolling();
    pollRef.current = setTimeout(async () => {
      if (gen !== genRef.current) return;
      if (Date.now() > device.expiresAt) {
        setPhase({ kind: "signed-out", note: "The code expired before it was approved. Press c for a new one." });
        return;
      }
      const r = await pollConnect(device.deviceCode);
      if (gen !== genRef.current) return;     // cancelled or superseded while the request was out
      if (r.kind === "token") {
        setStored(r.token);
        return;
      }
      if (r.kind === "denied") {
        setPhase({ kind: "signed-out", note: "You said no on Context, so nothing was connected." });
        return;
      }
      if (r.kind === "expired") {
        setPhase({ kind: "signed-out", note: "The code expired. Press c for a new one." });
        return;
      }
      if (r.kind === "error") setPhase({ kind: "connecting", device, note: r.message });
      // RFC 8628: slow_down raises the interval for every later poll, not just the next one
      const next = r.kind === "slow" ? { ...device, intervalMs: device.intervalMs + 5000 } : device;
      poll(next, next.intervalMs, gen);
    }, delay);
  }, [setStored]);

  const connect = useCallback(async () => {
    if (browser) return;
    const gen = ++genRef.current;
    try {
      const device = await startConnect();
      if (gen !== genRef.current) return;
      setPhase({ kind: "connecting", device });
      poll(device, device.intervalMs, gen);
    } catch (e) {
      if (gen !== genRef.current) return;
      setPhase({ kind: "signed-out", note: `Could not reach Context: ${e instanceof Error ? e.message : String(e)}` });
    }
  }, [browser, poll]);

  const forget = useCallback(() => {
    genRef.current += 1;
    stopPolling();
    setStored("");
    setPhase({ kind: "signed-out", note: "Forgotten on this machine. To end it on Context too, revoke it under Connected apps (press o)." });
  }, [setStored]);

  useShortcut((event) => {
    if (event.defaultPrevented || event.ctrl || event.alt || event.meta || event.super || event.shift || event.targetEditable) return;
    if (event.name === "c" && !token && phase.kind !== "connecting") {
      event.preventDefault();
      void connect();
    } else if (event.name === "x" && (token || phase.kind === "connecting")) {
      event.preventDefault();
      forget();
    } else if (event.name === "r" && token) {
      event.preventDefault();
      refresh();
    }
  }, { enabled: focused, scope: "context-account" });

  const info: PaneFooterSegment[] = [];
  if (phase.kind === "ready") info.push({ id: "updated", parts: [{ text: formatRelativeAge(phase.at), tone: "muted" }] });
  if (phase.kind === "error" && phase.account) info.push({ id: "stale", parts: [{ text: "showing the last good read", tone: "warning" }] });
  info.push({ id: "keys", parts: [{ text: token ? "r refresh · x forget" : phase.kind === "connecting" ? "x cancel" : "c connect", tone: "muted" }] });
  const linkUrl = phase.kind === "connecting" ? phase.device.url : CONNECT_URL;
  useExternalLinkFooter({ registrationId: ACCOUNT_PANE_ID, focused, url: linkUrl, source: CONTEXT_HOST, info });

  const pad = { paddingLeft: 1, paddingRight: 1 };

  if (browser) {
    return (
      <Box width={width} height={height} {...pad} paddingTop={1} flexDirection="column">
        <Text fg={colors.text}>Connect from Gloom's desktop app or terminal.</Text>
        <Text fg={colors.textDim}>In the browser version, a plugin's requests go through Gloom's servers, so your Context token would pass through them. This pane does not connect here.</Text>
      </Box>
    );
  }

  if (phase.kind === "signed-out") {
    return (
      <Box width={width} height={height} {...pad} paddingTop={1} flexDirection="column">
        <Text fg={colors.text}>Your Context desks, forward records and positions, here.</Text>
        <Text fg={colors.textDim}> </Text>
        <Text fg={colors.text}>Press c to connect your Context account.</Text>
        <Text fg={colors.textDim}>Read only: it cannot arm, trade or change anything. You can revoke it on Context any time.</Text>
        {phase.note ? <><Text fg={colors.textDim}> </Text><Text fg={colors.warning ?? colors.textDim}>{phase.note}</Text></> : null}
      </Box>
    );
  }

  if (phase.kind === "connecting") {
    return (
      <Box width={width} height={height} {...pad} paddingTop={1} flexDirection="column">
        <Text fg={colors.text}>Press o to open Context, sign in, and allow Gloom.</Text>
        <Text fg={colors.textDim}>Or go to {CONNECT_URL} and enter this code:</Text>
        <Text fg={colors.text}> </Text>
        <Text fg={colors.text}>    {phase.device.userCode}</Text>
        <Text fg={colors.text}> </Text>
        <Text fg={colors.textDim}>Waiting for you to approve. The code lasts {Math.max(1, Math.round((phase.device.expiresAt - Date.now()) / 60_000))} more minutes. x cancels.</Text>
        {phase.note ? <Text fg={colors.warning ?? colors.textDim}>{phase.note}</Text> : null}
      </Box>
    );
  }

  const account = phase.kind === "ready" ? phase.account : phase.kind === "error" ? phase.account : undefined;
  return (
    <Box flexDirection="column" width={width} height={height}>
      <PaneStatusBody
        align="center"
        loading={phase.kind === "loading"}
        error={phase.kind === "error" && !account ? phase.message : null}
        errorTitle="Could not read your Context account."
      >
        {account ? <AccountBody account={account} width={width} note={phase.kind === "error" ? phase.message : null} /> : <EmptyState title="Nothing yet." />}
      </PaneStatusBody>
    </Box>
  );
}

function Section({ title }: { title: string }) {
  return <Text fg={colors.textDim}>{title.toUpperCase()}</Text>;
}

function AccountBody({ account, width, note }: { account: Account; width: number; note: string | null }) {
  const w = Math.max(10, width - 2);
  const clip = (s: string) => (s.length > w ? `${s.slice(0, Math.max(1, w - 1))}…` : s);
  const armed = account.desks.filter((d) => d.armed);
  const saved = account.desks.filter((d) => !d.armed);
  return (
    <ScrollBox scrollY focusable={false} flexGrow={1} flexShrink={1} flexDirection="column" paddingLeft={1} paddingRight={1}>
      <Box flexDirection="column">
        <Text fg={colors.textDim}>{clip([account.email, account.plan, `real money ${account.realMoney}`].filter(Boolean).join(" · "))}</Text>
        {note ? <Text fg={colors.warning ?? colors.textDim}>{clip(note)}</Text> : null}
        {account.errors.map((e) => (
          <Text key={e.part} fg={colors.warning ?? colors.textDim}>{clip(`${e.part}: not readable right now (${e.message})`)}</Text>
        ))}
        <Text> </Text>
        <Section title="Armed" />
        {armed.length ? armed.map((d) => (
          <Text key={`${d.lane}:${d.name}`} fg={colors.text}>{clip(`${d.lane === "Intraday" ? "INTRADAY" : "SWING   "}  ${d.name}${d.detail ? `  (${d.detail})` : ""}`)}</Text>
        )) : <Text fg={colors.textDim}>Nothing is armed.</Text>}
        {saved.length ? <Text fg={colors.textDim}>{clip(`${saved.length} more saved, not armed`)}</Text> : null}
        <Text> </Text>
        <Section title="Forward records" />
        {account.forward.length ? account.forward.slice(0, 12).map((f, i) => (
          <Text key={`${f.lane}:${f.strategy}:${i}`} fg={f.reportable ? colors.text : colors.textDim}>
            {clip(`${f.lane === "Intraday" ? "INTRADAY" : "SWING   "}  ${f.strategy}: ${forwardText(f, account.floor)}`)}
          </Text>
        )) : <Text fg={colors.textDim}>No closed trades on your desks yet.</Text>}
        <Text> </Text>
        <Section title="Open positions" />
        {account.positions.length ? account.positions.slice(0, 30).map((p, i) => (
          <Text key={`${p.source}:${p.symbol}:${i}`} fg={colors.text}>
            {clip(`${p.symbol.padEnd(6)} ${(p.side ?? "").padEnd(5)} ${p.qty ?? ""}  ${p.source}`)}
          </Text>
        )) : <Text fg={colors.textDim}>{account.errors.some((e) => e.part.includes("positions"))
          ? "Some positions could not be read right now (see the top)."
          : account.brokerConnected === false ? "No open positions on your desks, and no broker connected." : "No open positions."}</Text>}
        {account.brokerNote ? <Text fg={colors.textDim}>{clip(`Broker: ${account.brokerNote}`)}</Text> : null}
      </Box>
    </ScrollBox>
  );
}

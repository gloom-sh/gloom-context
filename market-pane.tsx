import { useCallback, useEffect, useRef, useState } from "react";

import { useExternalLinkFooter, type PaneFooterSegment } from "gloomberb/components";
import { usePluginAppActions } from "gloomberb/react";
import { colors } from "gloomberb/theme";
import type { PaneProps } from "gloomberb/types/plugin";
import { Box, Text, TextAttributes, useUiCapabilities } from "gloomberb/ui";
import { formatRelativeAge } from "gloomberb/utils";

import {
  formatAsOf,
  formatMultiple,
  loadRegime,
  loadTape,
  outsideRegularHours,
  regimeWord,
  tapeAlertLevel,
  type RegimeRead,
  type TapeRead,
} from "./market";
import { CONTEXT_HOST, CONTEXT_ORIGIN, MARKET_PANE_ID } from "./types";

const REFRESH_MS = 60_000;

function regimeColor(read: RegimeRead | null): string {
  if (!read) return colors.textDim;
  if (read.label === "RISK_ON") return colors.positive;
  if (read.label === "DEFENSIVE") return colors.warning;
  return colors.textBright;
}

function tapeColor(read: TapeRead | null): string {
  if (!read || read.error) return colors.textDim;
  if (read.stale) return colors.textDim;
  if (read.state === "extreme") return colors.negative;
  if (read.state === "unusual") return colors.warning;
  return colors.textBright;
}

function tapeWord(read: TapeRead | null): string {
  if (!read) return "-";
  if (read.error) return "UNAVAILABLE";
  if (read.stale) return "STALE";
  if (read.state === "extreme") return "EXTREME";
  if (read.state === "unusual") return "UNUSUAL";
  return "NORMAL";
}

/** One glance tile: a small label, one big value, and a few quiet lines. */
function Tile(props: {
  width: number;
  height: number;
  label: string;
  value: string;
  valueColor: string;
  sub?: string;
  subColor?: string;
  lines: string[];
  big: boolean;
}) {
  const { big } = props;
  const valueStyle = big ? { fontSize: "46px", lineHeight: "52px", fontWeight: 700, whiteSpace: "nowrap" } : undefined;
  const subStyle = big ? { fontSize: "18px", lineHeight: "24px", fontWeight: 600, whiteSpace: "nowrap" } : undefined;
  const lineStyle = big ? { fontSize: "13px", lineHeight: "18px" } : undefined;
  return (
    <Box flexDirection="column" width={props.width} height={props.height} paddingLeft={1} paddingRight={1}>
      <Text fg={colors.textDim} attributes={TextAttributes.BOLD}>{props.label}</Text>
      <Box paddingTop={big ? 1 : 0}>
        <Text fg={props.valueColor} attributes={TextAttributes.BOLD} style={valueStyle}>{props.value}</Text>
      </Box>
      {props.sub ? (
        <Text fg={props.subColor ?? props.valueColor} attributes={TextAttributes.BOLD} style={subStyle}>{props.sub}</Text>
      ) : null}
      <Box flexDirection="column" paddingTop={1}>
        {props.lines.map((line, i) => (
          <Text key={i} fg={i === props.lines.length - 1 ? colors.textDim : colors.text} style={lineStyle}>{line}</Text>
        ))}
      </Box>
    </Box>
  );
}

export function ContextMarketPane({ focused, width, height }: PaneProps) {
  const { nativePaneChrome } = useUiCapabilities();
  const { notify } = usePluginAppActions();
  const [regime, setRegime] = useState<RegimeRead | null>(null);
  const [tape, setTape] = useState<TapeRead | null>(null);
  const [failed, setFailed] = useState<{ regime: boolean; tape: boolean }>({ regime: false, tape: false });
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const alertedBar = useRef<number | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    void Promise.allSettled([loadRegime(controller.signal), loadTape(controller.signal)]).then(([r, t]) => {
      if (controller.signal.aborted) return;
      const regimeOk = r.status === "fulfilled" && r.value !== null;
      const tapeOk = t.status === "fulfilled" && t.value !== null;
      // A failed read keeps the last good one on screen but is flagged in the footer.
      if (regimeOk) setRegime(r.value);
      if (tapeOk) setTape(t.value);
      setFailed({ regime: !regimeOk, tape: !tapeOk });
      setFetchedAt(Date.now());
      const next = tapeOk ? t.value : null;
      const level = tapeAlertLevel(next);
      if (level && next && next.barEpoch !== null && alertedBar.current !== next.barEpoch) {
        alertedBar.current = next.barEpoch;
        // It reports THAT SPY moved, never WHY: no cause in the alert text.
        notify({
          title: `SPY tape ${level}`,
          body: next.score !== null && next.score !== undefined
            ? `Last 2-minute move was ${formatMultiple(next.score)} a normal move for this time of day.`
            : `Context called the last 2-minute move ${level}.`,
          type: level === "extreme" ? "error" : "info",
          desktop: level === "extreme" ? "when-inactive" : undefined,
        });
      }
    });
  }, [notify]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      clearInterval(timer);
      requestRef.current?.abort();
    };
  }, [refresh]);

  const info: PaneFooterSegment[] = [];
  if (failed.regime || failed.tape) {
    const what = failed.regime && failed.tape ? "both reads" : failed.regime ? "regime" : "tape";
    info.push({ id: "failed", parts: [{ text: `${what} unreachable, showing last`, tone: "warning" }] });
  }
  if (fetchedAt) info.push({ id: "updated", parts: [{ text: formatRelativeAge(fetchedAt), tone: "muted" }] });
  useExternalLinkFooter({ registrationId: MARKET_PANE_ID, focused, url: `${CONTEXT_ORIGIN}/charts?symbol=SPY`, source: CONTEXT_HOST, info });

  const tileWidth = Math.max(1, Math.floor(width / 2));
  const asOf = formatAsOf(regime?.asOf ?? null);

  const regimeLines = regime
    ? [
        `In:  ${regime.flowingIn.length ? regime.flowingIn.join(", ") : "nothing clearly"}`,
        `Out: ${regime.flowingOut.length ? regime.flowingOut.join(", ") : "nothing clearly"}`,
        `Leading 15m: ${regime.leaders.join(", ")}`,
        `Top 3 sectors vs SPY, last 15 min${asOf ? ` · ${asOf}` : ""}${
          outsideRegularHours(regime.asOf) ? " · after hours, thin trading" : ""
        }`,
      ]
    : ["Loading Context's sector read."];

  const tapeLines: string[] = [];
  if (tape?.error) tapeLines.push(tape.error);
  else if (tape) {
    if (tape.moveBp !== null) tapeLines.push(`Last 2-min move ${tape.moveBp.toFixed(1)}bp`);
    tapeLines.push(`Unusual at ${tape.unusualAt}x, extreme at ${tape.extremeAt}x`);
    if (tape.stale) tapeLines.push(`Last bar ${tape.ageMin ?? "?"} min old: no alert from it`);
    tapeLines.push(`Says that SPY moved, never why${tape.scanned !== null ? ` · ${tape.scanned} bars read` : ""}`);
  } else tapeLines.push("Loading Context's tape read.");

  return (
    <Box flexDirection="row" width={width} height={height}>
      <Tile
        width={tileWidth}
        height={height}
        label="MARKET REGIME"
        value={regime ? regimeWord(regime.label) : "-"}
        valueColor={regimeColor(regime)}
        lines={regimeLines}
        big={!!nativePaneChrome}
      />
      <Tile
        width={width - tileWidth}
        height={height}
        label="SPY TAPE"
        value={tape?.score !== null && tape?.score !== undefined ? formatMultiple(tape.score) : "-"}
        valueColor={tapeColor(tape)}
        sub={tapeWord(tape)}
        lines={tapeLines}
        big={!!nativePaneChrome}
      />
    </Box>
  );
}

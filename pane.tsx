import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  DataTableStackView,
  EmptyState,
  PaneStatusBody,
  Prose,
  StatGrid,
  useExternalLinkFooter,
  type DataTableCell,
  type DataTableColumn,
  type PaneFooterSegment,
  type StatItem,
} from "gloomberb/components";
import { colors } from "gloomberb/theme";
import type { PaneProps } from "gloomberb/types/plugin";
import { Box, ScrollBox } from "gloomberb/ui";
import { formatRelativeAge } from "gloomberb/utils";

import { floorText, loadForwardRecords } from "./client";
import { CONTEXT_HOST, CONTEXT_PANE_ID, STRATEGIES_URL, type ForwardCardId, type ForwardRecord } from "./types";

const REFRESH_MS = 15 * 60_000;

type Column = DataTableColumn & { id: "name" | "since" | "count" | "result" | "sample" };

function buildColumns(width: number): Column[] {
  const columns: Column[] = [{ id: "name", label: "FORWARD TEST", width: 20, align: "left" }];
  if (width > 80) columns.push({ id: "since", label: "SINCE", width: 10, align: "left" });
  columns.push(
    { id: "count", label: "SO FAR", width: 13, align: "right" },
    { id: "result", label: "RESULT", width: 20, align: "left", flexGrow: 1 },
    { id: "sample", label: "SAMPLE", width: 12, align: "left" },
  );
  return columns;
}

function sampleText(record: ForwardRecord): string {
  return record.floor.met ? "past floor" : "THIN SAMPLE";
}

function renderCell(record: ForwardRecord, column: Column, rowState: { selected: boolean }): DataTableCell {
  const selected = rowState.selected ? colors.selectedText : undefined;
  switch (column.id) {
    case "name":
      return { text: record.name, color: selected ?? colors.text };
    case "since":
      return { text: record.since ?? "-", color: selected ?? colors.textDim };
    case "count":
      return {
        text: record.count === null ? "-" : `${record.count} ${record.unit}`,
        color: selected ?? colors.text,
      };
    case "result":
      return { text: record.result, color: selected ?? colors.text };
    case "sample":
      return {
        text: sampleText(record),
        color: selected ?? (record.floor.met ? colors.textDim : colors.warning ?? colors.textDim),
      };
  }
}

function RecordDetail({ record, width }: { record: ForwardRecord; width: number }) {
  const stats: StatItem[] = record.stats.map((s, i) => ({
    id: `s${i}`,
    label: s.label,
    value: s.value,
    ...(s.detail ? { detail: s.detail } : {}),
  }));
  stats.push({
    id: "floor",
    label: "Floor",
    value: record.floor.met ? "met" : "not met",
    detail: `Context reports no verdict until ${floorText(record.floor)}`,
  });
  const text = [
    record.since ? `Forward record since ${record.since}.` : "",
    ...record.notes,
    "Figures are copied from Context's public card for this test. Press o to open it on tradeincontext.com.",
  ]
    .filter(Boolean)
    .join("\n\n");
  return (
    <Box flexDirection="column" flexGrow={1} flexShrink={1} width={width}>
      <StatGrid items={stats} width={width} />
      <ScrollBox scrollY focusable={false} flexGrow={1} flexShrink={1} flexDirection="column" paddingLeft={1} paddingRight={1}>
        <Box flexDirection="column" paddingTop={1}>
          {text ? <Prose text={text} width={Math.max(1, width - 2)} /> : <EmptyState title="No notes." />}
        </Box>
      </ScrollBox>
    </Box>
  );
}

export function ContextForwardPane({ focused, width, height }: PaneProps) {
  const [records, setRecords] = useState<ForwardRecord[]>([]);
  const [failed, setFailed] = useState<ForwardCardId[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const requestRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    loadForwardRecords(controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setRecords(next.records);
        setFailed(next.failed);
        setStatus(next.records.length ? "ready" : "error");
        setFetchedAt(Date.now());
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      clearInterval(timer);
      requestRef.current?.abort();
    };
  }, [refresh]);

  const selected = useMemo(
    () => records.find((r) => r.id === selectedId) ?? records[0] ?? null,
    [records, selectedId],
  );

  const info: PaneFooterSegment[] = [];
  if (status === "loading") info.push({ id: "loading", parts: [{ text: "loading", tone: "muted" }] });
  if (failed.length && records.length) {
    info.push({ id: "partial", parts: [{ text: `${failed.length} card${failed.length > 1 ? "s" : ""} unreadable`, tone: "warning" }] });
  }
  if (status === "ready" && fetchedAt) {
    info.push({ id: "updated", parts: [{ text: formatRelativeAge(fetchedAt), tone: "muted" }] });
  }

  useExternalLinkFooter({
    registrationId: CONTEXT_PANE_ID,
    focused,
    url: STRATEGIES_URL,
    source: CONTEXT_HOST,
    info,
  });

  const columns = useMemo(() => buildColumns(width), [width]);

  return (
    <Box flexDirection="column" width={width} height={height}>
      <PaneStatusBody
        align="center"
        loading={status === "loading" && records.length === 0}
        error={status === "error" && records.length === 0 ? "Retries every 15 minutes." : null}
        errorTitle="Context is unreachable."
      >
        <DataTableStackView<ForwardRecord, Column>
          focused={focused}
          detailOpen={detailOpen && !!selected}
          onBack={() => setDetailOpen(false)}
          detailContent={selected ? <RecordDetail record={selected} width={width} /> : null}
          detailTitle={selected?.name}
          selection={{
            kind: "id",
            selectedId: selected ? selected.id : null,
            getId: (r) => r.id,
            onChange: (id) => setSelectedId(id),
          }}
          onActivate={() => setDetailOpen(true)}
          rootWidth={width}
          rootHeight={Math.max(1, height)}
          columns={columns}
          items={records}
          getItemKey={(r) => r.id}
          sortColumnId={null}
          sortDirection="desc"
          renderCell={(r, column, _i, rowState) => renderCell(r, column, rowState)}
          emptyStateTitle="No forward records."
        />
      </PaneStatusBody>
    </Box>
  );
}

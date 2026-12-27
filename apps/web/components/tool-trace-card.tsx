"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import type { ToolExecutionTrace } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ToolTraceCard({ trace }: { trace: ToolExecutionTrace }) {
  const [open, setOpen] = useState(false);

  const icon =
    trace.status === "success" ? (
      <CheckCircle2 className="h-3.5 w-3.5 text-safe-600" />
    ) : trace.status === "blocked" ? (
      <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
    ) : (
      <XCircle className="h-3.5 w-3.5 text-red-600" />
    );

  return (
    <div
      className={cn(
        "w-full min-w-0 max-w-full overflow-hidden rounded-xl border text-xs transition-colors",
        trace.status === "success"
          ? "border-surface-border bg-surface-bg"
          : trace.status === "blocked"
            ? "border-amber-200 bg-amber-50/70"
            : "border-red-200 bg-red-50/70"
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        )}
        <Wrench className="h-3.5 w-3.5 shrink-0 text-brand-600" />
        <span className="font-mono font-semibold text-ink">{trace.toolName}</span>
        {icon}
        <span className="min-w-0 flex-1 truncate text-ink-secondary">
          {trace.resultSummary}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-ink-muted">
          {trace.durationMs}ms
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-surface-border/70 px-3 py-2.5">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Input
            </p>
            <pre className="mt-1 overflow-x-auto rounded-lg bg-white p-2 font-mono text-[11px] text-ink-secondary">
              {JSON.stringify(trace.inputSummary, null, 2)}
            </pre>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Result ({trace.status})
            </p>
            <p className="mt-0.5 text-ink">{trace.resultSummary}</p>
          </div>
        </div>
      )}
    </div>
  );
}

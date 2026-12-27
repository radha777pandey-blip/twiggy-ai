"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  Truck,
  PackageCheck,
  Receipt,
  XCircle,
  Clock,
  FastForward,
  Loader2,
  Radio,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { OrderStatus } from "@/lib/types";
import { AuthGuard } from "@/components/auth-guard";
import { useAuth, useToast } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { cn, formatDateTime, formatINR } from "@/lib/utils";

const STEPS: Array<{ status: OrderStatus; label: string; icon: typeof Receipt }> = [
  { status: "PLACED", label: "Placed", icon: Receipt },
  { status: "ACCEPTED", label: "Accepted", icon: CheckCircle2 },
  { status: "PREPARING", label: "Preparing", icon: ChefHat },
  { status: "OUT_FOR_DELIVERY", label: "Out for delivery", icon: Truck },
  { status: "DELIVERED", label: "Delivered", icon: PackageCheck },
];

function TrackingContent({ orderId }: { orderId: string }) {
  const { token } = useAuth();
  const { push } = useToast();
  const queryClient = useQueryClient();
  const [cancelReason, setCancelReason] = useState("");
  const [connState, setConnState] = useState<"live" | "reconnecting" | "polling" | "done">("live");

  const { data: order, isLoading, error } = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => api.orders.get(orderId),
    enabled: Boolean(token),
    // Polling fallback activates only when SSE stream is unavailable
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      if (!s || s === "DELIVERED" || s === "CANCELLED") return false;
      return connState === "polling" ? 10000 : false;
    },
  });

  // Subscribe to real authenticated SSE updates with reconnect + polling fallback
  useEffect(() => {
    if (!token) return;
    if (order && (order.status === "DELIVERED" || order.status === "CANCELLED")) {
      setConnState("done");
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let retryTimer: number | null = null;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      try {
        setConnState(attempt === 0 ? "live" : "reconnecting");
        await api.orders.streamOrder(
          orderId,
          {
            onSnapshot: (snap) => {
              attempt = 0;
              queryClient.setQueryData(["order", orderId], snap);
              if (snap.status === "DELIVERED" || snap.status === "CANCELLED") {
                setConnState("done");
              } else {
                setConnState("live");
              }
            },
            onUpdate: (next) => {
              queryClient.setQueryData(["order", orderId], next);
              queryClient.invalidateQueries({ queryKey: ["orders"] });
              if (next.status === "DELIVERED" || next.status === "CANCELLED") {
                setConnState("done");
              }
            },
          },
          controller.signal
        );
      } catch (err) {
        if (cancelled || (err as Error).name === "AbortError") return;
        attempt += 1;
        setConnState(attempt >= 3 ? "polling" : "reconnecting");
        const delay = Math.min(15000, 1500 * attempt);
        retryTimer = window.setTimeout(connect, delay);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      controller.abort();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [orderId, token, queryClient, order?.status]);

  const advanceMutation = useMutation({
    mutationFn: () => api.orders.advance(orderId),
    onSuccess: ({ order: next }) => {
      queryClient.setQueryData(["order", orderId], next);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      push({
        tone: "info",
        title: `Status updated: ${next.status.replaceAll("_", " ")}`,
      });
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Cannot advance",
        description: err instanceof ApiError ? err.message : "Failed.",
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.orders.cancel(orderId, cancelReason || "Cancelled by user"),
    onSuccess: (next) => {
      queryClient.setQueryData(["order", orderId], next);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      push({ tone: "info", title: "Order cancelled" });
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Cancellation failed",
        description: err instanceof ApiError ? err.message : "Cannot cancel.",
      });
    },
  });

  if (isLoading) {
    return <Skeleton className="h-96 w-full rounded-3xl" />;
  }

  if (error || !order) {
    return (
      <div className="rounded-3xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-700">
        {(error as Error)?.message ?? "Order not found."}
      </div>
    );
  }

  const currentIdx = STEPS.findIndex((s) => s.status === order.status);
  const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";
  const canAdvance =
    order.status !== "DELIVERED" && order.status !== "CANCELLED";

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-surface-border bg-white p-6 shadow-soft">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs text-ink-muted">Order {order.id}</p>
            <h1 className="mt-1 text-2xl font-extrabold text-ink">
              {order.restaurant.name}
            </h1>
            <p className="text-sm text-ink-secondary">
              {order.restaurant.cuisine} • {order.restaurant.city}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canAdvance && (
              <Badge
                variant={connState === "live" ? "safe" : connState === "reconnecting" ? "warning" : "default"}
              >
                <Radio className="h-3 w-3" />
                {connState === "live"
                  ? "Live"
                  : connState === "reconnecting"
                    ? "Reconnecting"
                    : "Polling"}
              </Badge>
            )}
            <Badge
              variant={
                order.status === "DELIVERED"
                  ? "safe"
                  : order.status === "CANCELLED"
                    ? "danger"
                    : "brand"
              }
              className="px-3 py-1 text-xs font-semibold"
            >
              {order.status.replaceAll("_", " ")}
            </Badge>
            <Badge variant="default">
              <Clock className="h-3.5 w-3.5" />
              ETA {order.eta.estimatedMinutes}m
            </Badge>
          </div>
        </div>

        {/* Animated lifecycle tracker */}
        {order.status === "CANCELLED" ? (
          <div className="mt-6 flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <XCircle className="h-6 w-6 shrink-0" />
            <div>
              <p className="font-bold">Order Cancelled</p>
              <p className="text-xs">{order.cancelReason ?? "Cancelled by user"}</p>
            </div>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-5">
            {STEPS.map((step, idx) => {
              const done = idx <= currentIdx;
              const Icon = step.icon;
              return (
                <motion.div
                  key={step.status}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.05 }}
                  className="flex flex-col items-center text-center"
                >
                  <div
                    className={cn(
                      "flex h-12 w-12 items-center justify-center rounded-2xl border-2 transition-all",
                      done
                        ? "border-safe-600 bg-safe-50 text-safe-700"
                        : "border-surface-border bg-surface-bg text-ink-muted"
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <p
                    className={cn(
                      "mt-2 text-xs font-semibold",
                      done ? "text-ink" : "text-ink-muted"
                    )}
                  >
                    {step.label}
                  </p>
                </motion.div>
              );
            })}
          </div>
        )}

        {/* Controls */}
        {(canAdvance || canCancel) && (
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-surface-border pt-5">
            {canAdvance ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => advanceMutation.mutate()}
                disabled={advanceMutation.isPending}
              >
                {advanceMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FastForward className="h-3.5 w-3.5 text-brand-600" />
                )}
                Simulate Next Status
              </Button>
            ) : (
              <div />
            )}

            {canCancel && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Optional cancel reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="h-8 rounded-lg border border-surface-border px-3 text-xs text-ink"
                />
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => cancelMutation.mutate()}
                  disabled={cancelMutation.isPending}
                >
                  Cancel Order
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Items & History */}
      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-3xl border border-surface-border bg-white p-6 shadow-soft">
          <h2 className="text-base font-bold text-ink">Order Items</h2>
          <div className="mt-4 space-y-2.5 text-sm">
            {order.items.map((item) => (
              <div key={item.dishId} className="flex justify-between">
                <span>
                  {item.quantity}× {item.name}
                </span>
                <span className="font-semibold">{formatINR(item.lineTotal)}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 space-y-1.5 border-t border-surface-border pt-3 text-xs text-ink-secondary">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatINR(order.pricing.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span>Delivery ({order.eta.distanceKm} km)</span>
              <span>{formatINR(order.pricing.deliveryFee)}</span>
            </div>
            <div className="flex justify-between">
              <span>Taxes</span>
              <span>{formatINR(order.pricing.taxes)}</span>
            </div>
            <div className="flex justify-between pt-1.5 text-sm font-bold text-ink">
              <span>Total Paid</span>
              <span>{formatINR(order.pricing.total)}</span>
            </div>
          </div>
        </div>

        <div className="rounded-3xl border border-surface-border bg-white p-6 shadow-soft">
          <h2 className="text-base font-bold text-ink">Status History</h2>
          <ol className="mt-4 space-y-3">
            {order.statusHistory.map((h, idx) => (
              <li key={idx} className="flex gap-3 text-xs">
                <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" />
                <div>
                  <p className="font-semibold text-ink">
                    {h.toStatus.replaceAll("_", " ")}
                  </p>
                  {h.note && <p className="text-ink-secondary">{h.note}</p>}
                  <p className="text-[11px] text-ink-muted">
                    {formatDateTime(h.timestamp)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

export default function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return (
    <AuthGuard>
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <Link
          href="/orders"
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-brand-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </Link>
        <TrackingContent orderId={id} />
      </div>
    </AuthGuard>
  );
}

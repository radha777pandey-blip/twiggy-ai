"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Clock, ArrowRight, Package, AlertCircle } from "lucide-react";
import { api } from "@/lib/api";
import { AuthGuard } from "@/components/auth-guard";
import { useAuth } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { formatDateTime, formatINR } from "@/lib/utils";

function statusVariant(status: string) {
  if (status === "DELIVERED") return "safe" as const;
  if (status === "CANCELLED") return "danger" as const;
  if (status === "OUT_FOR_DELIVERY") return "brand" as const;
  return "warning" as const;
}

function OrdersList() {
  const { token } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ["orders"],
    queryFn: () => api.orders.list(),
    enabled: Boolean(token),
  });

  if (isLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-28 w-full rounded-2xl" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
        <AlertCircle className="mx-auto mb-2 h-6 w-6" />
        {(error as Error).message}
      </div>
    );
  }

  if (!data || data.orders.length === 0) {
    return (
      <div className="rounded-3xl border border-surface-border bg-white p-12 text-center shadow-soft">
        <Package className="mx-auto h-10 w-10 text-brand-500" />
        <h2 className="mt-3 text-lg font-bold text-ink">No orders yet</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Ask Genie to recommend something delicious or browse our restaurants.
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <Link href="/genie">
            <Button>Ask Genie</Button>
          </Link>
          <Link href="/restaurants">
            <Button variant="outline">Explore</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {data.orders.map((order) => (
        <Link
          key={order.id}
          href={`/orders/${order.id}`}
          className="block rounded-2xl border border-surface-border bg-white p-5 shadow-soft transition-all hover:shadow-card"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-ink">
                  {order.restaurant.name}
                </h2>
                <Badge variant={statusVariant(order.status)}>
                  {order.status.replaceAll("_", " ")}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-ink-secondary">
                {order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
              </p>
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-muted">
                <Clock className="h-3.5 w-3.5" />
                {formatDateTime(order.placedAt)} • Order{" "}
                <span className="font-mono">{order.id.slice(0, 12)}</span>
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-base font-extrabold text-ink">
                {formatINR(order.pricing.total)}
              </span>
              <ArrowRight className="h-4 w-4 text-ink-muted" />
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <AuthGuard>
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <h1 className="mb-6 text-3xl font-extrabold tracking-tight text-ink">
          Order History
        </h1>
        <OrdersList />
      </div>
    </AuthGuard>
  );
}

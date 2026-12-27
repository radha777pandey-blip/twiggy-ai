"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShieldCheck,
  AlertTriangle,
  Clock,
  MapPin,
  X,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { OrderPreviewResponse } from "@/lib/types";
import { formatDietLabel, formatINR } from "@/lib/utils";
import { useToast } from "./providers";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";

export function CheckoutConfirmModal({
  preview,
  onClose,
  onOrderPlaced,
}: {
  preview: OrderPreviewResponse;
  onClose: () => void;
  onOrderPlaced: (orderId: string) => void;
}) {
  const { push } = useToast();
  const router = useRouter();
  const [highValueStep, setHighValueStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (preview.highValueRequiresExtraConfirm && !highValueStep) {
      setHighValueStep(true);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const order = await api.orders.place({
        confirmationId: preview.confirmationId,
        highValueConfirmed: preview.highValueRequiresExtraConfirm
          ? highValueStep
          : false,
      });
      push({
        tone: "success",
        title: "Order placed!",
        description: `${order.restaurant.name} received your order (${formatINR(order.pricing.total)}).`,
      });
      onOrderPlaced(order.id);
      router.push(`/orders/${order.id}`);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Could not place order.";
      setError(message);
      push({ tone: "error", title: "Order failed", description: message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-confirm-title"
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          className="w-full max-w-lg rounded-3xl border border-surface-border bg-white p-6 shadow-card"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2
                id="checkout-confirm-title"
                className="text-xl font-bold text-ink"
              >
                {highValueStep
                  ? "Confirm High-Value Order"
                  : "Review & Confirm Order"}
              </h2>
              <p className="mt-0.5 text-sm text-ink-secondary">
                {preview.restaurant.name} • {preview.restaurant.cuisine}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close confirmation dialog"
              onClick={onClose}
              className="rounded-xl p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-4 max-h-56 space-y-2 overflow-y-auto rounded-2xl border border-surface-border bg-surface-bg p-3.5 scrollbar-thin">
            {preview.items.map((item) => (
              <div
                key={item.dishId}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {item.quantity}× {item.name}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {formatDietLabel(item.vegType)}
                    {item.jainFriendly ? " • Jain" : ""}
                  </p>
                </div>
                <span className="shrink-0 font-semibold text-ink">
                  {formatINR(item.lineTotal)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between text-ink-secondary">
              <span>Subtotal</span>
              <span>{formatINR(preview.pricing.subtotal)}</span>
            </div>
            <div className="flex justify-between text-ink-secondary">
              <span>Delivery fee ({preview.eta.distanceKm} km)</span>
              <span>{formatINR(preview.pricing.deliveryFee)}</span>
            </div>
            <div className="flex justify-between text-ink-secondary">
              <span>Taxes (5% GST)</span>
              <span>{formatINR(preview.pricing.taxes)}</span>
            </div>
            <div className="flex justify-between border-t border-surface-border pt-2 text-base font-bold text-ink">
              <span>Final Total</span>
              <span>{formatINR(preview.pricing.total)}</span>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
            <Badge variant="safe">
              <ShieldCheck className="h-3.5 w-3.5" />
              Diet & allergen verified
            </Badge>
            <Badge variant="default">
              <Clock className="h-3.5 w-3.5" />
              ETA ~{preview.eta.estimatedMinutes} min
            </Badge>
            <Badge variant="default">
              <MapPin className="h-3.5 w-3.5" />
              {preview.deliveryAddress.label} • {preview.deliveryAddress.city}
            </Badge>
          </div>

          {!preview.budgetCheck.withinBudget && (
            <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{preview.budgetCheck.message}</span>
            </div>
          )}

          {preview.highValueRequiresExtraConfirm && (
            <div
              className={`mt-4 flex items-start gap-2.5 rounded-2xl border p-3 text-xs ${
                highValueStep
                  ? "border-red-300 bg-red-50 text-red-900"
                  : "border-amber-300 bg-amber-50 text-amber-900"
              }`}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">
                  Order exceeds ₹2,000 ({formatINR(preview.pricing.total)})
                </p>
                <p className="mt-0.5">
                  {highValueStep
                    ? "Please click below to confirm again and place this high-value order."
                    : "For your protection, orders above ₹2,000 require a second explicit confirmation."}
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="mt-6 flex items-center justify-end gap-2.5">
            <Button variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={submitting}
              variant={highValueStep ? "destructive" : "default"}
              className="min-w-44"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Placing order...
                </>
              ) : highValueStep ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  Confirm & Place ({formatINR(preview.pricing.total)})
                </>
              ) : preview.highValueRequiresExtraConfirm ? (
                "Continue to Final Confirm"
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  Confirm & Place Order
                </>
              )}
            </Button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  ShieldCheck,
  Clock,
  Sparkles,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { OrderPreviewResponse } from "@/lib/types";
import { formatDietLabel, formatINR, formatSpiceDots } from "@/lib/utils";
import { useAuth, useToast } from "./providers";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/primitives";
import { CheckoutConfirmModal } from "./checkout-confirm-modal";

export function LiveCartPanel({
  compact = false,
  onSuggestSwap,
}: {
  compact?: boolean;
  onSuggestSwap?: (dishName: string) => void;
}) {
  const { token, user } = useAuth();
  const { push } = useToast();
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<OrderPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const { data: cart, isLoading, error } = useQuery({
    queryKey: ["cart"],
    queryFn: () => api.cart.get(),
    enabled: Boolean(token),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, quantity }: { id: string; quantity: number }) =>
      api.cart.updateItem(id, quantity),
    onSuccess: (next) => {
      queryClient.setQueryData(["cart"], next);
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Could not update cart",
        description: err instanceof ApiError ? err.message : "Try again.",
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => api.cart.removeItem(id),
    onSuccess: (next) => {
      queryClient.setQueryData(["cart"], next);
      push({ tone: "info", title: "Item removed from cart" });
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Remove failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      });
    },
  });

  const clearMutation = useMutation({
    mutationFn: () => api.cart.clear(),
    onSuccess: (next) => {
      queryClient.setQueryData(["cart"], next);
      push({ tone: "info", title: "Cart cleared" });
    },
  });

  const handlePreviewCheckout = async () => {
    setPreviewLoading(true);
    try {
      const p = await api.orders.preview({});
      setPreview(p);
    } catch (err) {
      push({
        tone: "error",
        title: "Preview failed",
        description:
          err instanceof ApiError ? err.message : "Could not preview order.",
      });
    } finally {
      setPreviewLoading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-3 p-4">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-5 text-center text-sm text-red-600">
        Unable to load cart. Check your connection and retry.
      </div>
    );
  }

  const isEmpty = !cart || cart.items.length === 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-surface-border px-4 py-3.5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand-600" />
          <h2 className="text-sm font-bold text-ink">Live Cart</h2>
          {cart && cart.totalUnits > 0 && (
            <Badge variant="brand">
              {cart.totalUnits} {cart.totalUnits === 1 ? "item" : "items"}
            </Badge>
          )}
        </div>
        {!isEmpty && (
          <button
            type="button"
            onClick={() => clearMutation.mutate()}
            disabled={clearMutation.isPending}
            className="text-xs font-medium text-ink-muted hover:text-red-600"
          >
            Clear
          </button>
        )}
      </div>

      {isEmpty ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
            <ShoppingBag className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-semibold text-ink">Your cart is empty</p>
          <p className="mt-1 text-xs text-ink-muted">
            Ask Genie for recommendations or browse restaurants to add dishes.
          </p>
          {!compact && (
            <Link href="/restaurants" className="mt-4">
              <Button size="sm">Browse Restaurants</Button>
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto p-4 scrollbar-thin">
            {cart.restaurant && (
              <div className="rounded-xl bg-surface-muted/70 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href={`/restaurants/${cart.restaurant.id}`}
                    className="truncate text-xs font-bold text-ink hover:text-brand-600"
                  >
                    {cart.restaurant.name}
                  </Link>
                  {cart.eta && (
                    <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-ink-secondary">
                      <Clock className="h-3 w-3 text-brand-600" />
                      {cart.eta.estimatedMinutes}m
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-ink-muted">
                  {cart.restaurant.cuisine} • {cart.restaurant.city}
                </p>
              </div>
            )}

            <div className="space-y-2.5">
              {cart.items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-surface-border bg-white p-3 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">
                        {item.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                        <span
                          className={
                            item.vegType === "veg"
                              ? "font-medium text-safe-700"
                              : item.vegType === "egg"
                                ? "font-medium text-amber-700"
                                : "font-medium text-red-700"
                          }
                        >
                          {formatDietLabel(item.vegType)}
                          {item.jainFriendly ? " • Jain" : ""}
                        </span>
                        <span>• {formatSpiceDots(item.spiceLevel)}</span>
                      </div>
                    </div>
                    <span className="shrink-0 text-sm font-bold text-ink">
                      {formatINR(item.lineTotal)}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-1 rounded-xl border border-surface-border bg-surface-bg p-0.5">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${item.name}`}
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: item.id,
                            quantity: item.quantity - 1,
                          })
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-white hover:text-ink"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-6 text-center text-xs font-bold text-ink">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${item.name}`}
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: item.id,
                            quantity: item.quantity + 1,
                          })
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-white hover:text-ink"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {onSuggestSwap && (
                        <button
                          type="button"
                          onClick={() => onSuggestSwap(item.name)}
                          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Swap
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${item.name}`}
                        disabled={removeMutation.isPending}
                        onClick={() => removeMutation.mutate(item.id)}
                        className="rounded-lg p-1.5 text-ink-muted hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-surface-border bg-white p-4">
            <div className="mb-3 flex flex-wrap gap-1.5">
              <Badge variant="safe">
                <ShieldCheck className="h-3 w-3" />
                {user ? formatDietLabel(user.diet) : "Verified"}
              </Badge>
              {user && user.allergens.length > 0 && (
                <Badge variant="warning">
                  No {user.allergens.map((a) => a.replaceAll("_", " ")).join(", ")}
                </Badge>
              )}
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-ink-secondary">
                <span>Subtotal</span>
                <span>{formatINR(cart.pricing.subtotal)}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Delivery</span>
                <span>{formatINR(cart.pricing.deliveryFee)}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Taxes (5% GST)</span>
                <span>{formatINR(cart.pricing.taxes)}</span>
              </div>
              <div className="flex justify-between border-t border-surface-border pt-2 text-sm font-bold text-ink">
                <span>Total</span>
                <span>{formatINR(cart.pricing.total)}</span>
              </div>
            </div>

            <Button
              onClick={handlePreviewCheckout}
              disabled={previewLoading}
              className="mt-3.5 w-full"
              size="lg"
            >
              {previewLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Validating cart...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Review & Checkout
                </>
              )}
            </Button>
          </div>
        </>
      )}

      {preview && (
        <CheckoutConfirmModal
          preview={preview}
          onClose={() => setPreview(null)}
          onOrderPlaced={() => {
            setPreview(null);
            // Optimistically zero the navbar cart badge immediately on order success
            queryClient.setQueryData(["cart"], (prev: any) =>
              prev
                ? {
                    ...prev,
                    restaurant: null,
                    items: [],
                    pricing: { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 },
                    eta: null,
                    totalUnits: 0,
                  }
                : prev
            );
            queryClient.invalidateQueries({ queryKey: ["cart"] });
            queryClient.invalidateQueries({ queryKey: ["orders"] });
          }}
        />
      )}
    </div>
  );
}

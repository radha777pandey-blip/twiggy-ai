"use client";

import { use, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Star,
  Clock,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  Flame,
  Plus,
  Loader2,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth, useToast } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/primitives";
import { LiveCartPanel } from "@/components/live-cart-panel";
import { formatDietLabel, formatINR, formatSpiceDots } from "@/lib/utils";
import { getCuisineImage, makeBlurDataUrl } from "@/lib/food-images";

export default function RestaurantMenuPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { token, user } = useAuth();
  const { push } = useToast();
  const queryClient = useQueryClient();
  const [safeOnly, setSafeOnly] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["menu", id, safeOnly],
    queryFn: () => api.restaurants.getMenu(id, { safeOnly: safeOnly || undefined }),
  });

  const addMutation = useMutation({
    mutationFn: (dishId: string) =>
      api.cart.mutate({ dishId, quantity: 1, action: "add" }),
    onMutate: (dishId) => setAddingId(dishId),
    onSuccess: (cart) => {
      queryClient.setQueryData(["cart"], cart);
      push({
        tone: "success",
        title: "Added to cart",
        description: `Cart total: ${formatINR(cart.pricing.total)}`,
      });
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Cannot add dish",
        description:
          err instanceof ApiError ? err.message : "Unable to add dish.",
      });
    },
    onSettled: () => setAddingId(null),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-32 w-full rounded-3xl" />
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-lg font-bold text-ink">Restaurant unavailable</p>
        <p className="mt-1 text-sm text-ink-secondary">
          {(error as Error)?.message ?? "Not found."}
        </p>
        <Link href="/restaurants" className="mt-5 inline-block">
          <Button variant="outline">Back to Restaurants</Button>
        </Link>
      </div>
    );
  }

  const { restaurant, dishes } = data;
  const heroImg = getCuisineImage(restaurant.cuisine, restaurant.id);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <Link
        href="/restaurants"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-brand-600"
      >
        <ArrowLeft className="h-4 w-4" />
        All Restaurants
      </Link>

      {/* Header card with cuisine hero banner */}
      <div className="mt-4 overflow-hidden rounded-3xl border border-surface-border bg-white shadow-soft">
        <div
          className="relative h-48 w-full sm:h-56"
          style={{ backgroundColor: heroImg.blurColor }}
        >
          <Image
            src={heroImg.src}
            alt={heroImg.alt}
            fill
            priority
            sizes="(max-width: 1280px) 100vw, 1280px"
            placeholder="blur"
            blurDataURL={makeBlurDataUrl(heroImg.blurColor)}
            className={`object-cover ${
              restaurant.availableNow ? "" : "grayscale-[65%] brightness-75"
            }`}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/20 to-transparent" />
          <div className="absolute bottom-4 left-6 right-6 flex flex-wrap items-end justify-between gap-3 text-white">
            <div>
              <span className="inline-flex items-center rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-ink backdrop-blur-sm">
                {restaurant.cuisine}
              </span>
              <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight sm:text-3xl">
                {restaurant.name}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              {restaurant.availableNow ? (
                <Badge variant="safe" className="shadow-sm">Open Now</Badge>
              ) : (
                <Badge variant="danger" className="shadow-sm">Closed</Badge>
              )}
              <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-0.5 text-xs font-bold text-ink shadow-sm">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                {restaurant.rating.toFixed(1)}
              </span>
            </div>
          </div>
        </div>

        <div className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm text-ink-secondary">
                {restaurant.cuisine} • {"₹".repeat(restaurant.priceBand)} •{" "}
                {restaurant.openHours} IST
              </p>
              {restaurant.safeDescription && (
                <p className="mt-2 max-w-2xl text-sm text-ink-muted">
                  {restaurant.safeDescription}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-ink-secondary">
                <span className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {restaurant.city} • {restaurant.distanceKm} km
                </span>
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-brand-600" />
                  Travel ~{restaurant.travelMinutes} min
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSafeOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                safeOnly
                  ? "border-safe-600 bg-safe-50 text-safe-700"
                  : "border-surface-border bg-white text-ink-secondary hover:bg-surface-muted"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {safeOnly ? "Showing safe dishes only" : "Filter safe dishes"}
            </button>
          </div>

          {!restaurant.availableNow && (
            <div className="mt-4 flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              This restaurant is currently closed and cannot accept orders.
            </div>
          )}
        </div>
      </div>

      {/* Menu + Live Cart */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Menu ({dishes.length} dishes)
          </p>

          <div className="grid gap-3.5 sm:grid-cols-2">
            {dishes.map((dish) => {
              const disabled =
                !restaurant.availableNow ||
                !dish.isSafeForUser ||
                addingId === dish.id;
              return (
                <div
                  key={dish.id}
                  className={`flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-sm transition-shadow hover:shadow-soft ${
                    !dish.isSafeForUser
                      ? "border-red-100 bg-red-50/20"
                      : "border-surface-border"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-ink">{dish.name}</h3>
                      <span className="shrink-0 text-sm font-extrabold text-ink">
                        {formatINR(dish.price)}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          dish.vegType === "veg"
                            ? "safe"
                            : dish.vegType === "egg"
                              ? "warning"
                              : "danger"
                        }
                      >
                        {formatDietLabel(dish.vegType)}
                      </Badge>
                      {dish.jainFriendly && <Badge variant="safe">Jain</Badge>}
                      <Badge variant="default">
                        <Flame className="h-3 w-3 text-brand-500" />
                        {formatSpiceDots(dish.spiceLevel)} ({dish.spiceLevel}/5)
                      </Badge>
                      <Badge variant="default">
                        <Clock className="h-3 w-3" />
                        {dish.estimatedEtaMinutes}m
                      </Badge>
                      <Badge variant="default">★ {dish.rating.toFixed(1)}</Badge>
                    </div>

                    {dish.allergens.length > 0 && (
                      <p className="mt-2 text-[11px] text-ink-muted">
                        Allergens:{" "}
                        {dish.allergens.map((a) => a.replaceAll("_", " ")).join(", ")}
                      </p>
                    )}

                    {!dish.isSafeForUser && dish.safetyWarning && (
                      <div className="mt-2 flex items-start gap-1.5 rounded-xl bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {dish.safetyWarning}
                      </div>
                    )}
                  </div>

                  <div className="mt-3.5 flex justify-end">
                    {!token ? (
                      <Link href="/login">
                        <Button size="sm" variant="outline">
                          Sign in to add
                        </Button>
                      </Link>
                    ) : (
                      <Button
                        size="sm"
                        disabled={disabled}
                        onClick={() => addMutation.mutate(dish.id)}
                      >
                        {addingId === dish.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        {!restaurant.availableNow
                          ? "Closed"
                          : !dish.isSafeForUser
                            ? "Blocked"
                            : "Add"}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <aside className="lg:col-span-4">
          <div className="sticky top-20 overflow-hidden rounded-3xl border border-surface-border bg-white shadow-soft lg:h-[calc(100vh-7rem)]">
            {user ? (
              <LiveCartPanel />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <p className="text-sm font-bold text-ink">Sign in to build your cart</p>
                <p className="mt-1 text-xs text-ink-muted">
                  Dietary and allergen safety checks run on your profile.
                </p>
                <Link href="/login" className="mt-4">
                  <Button size="sm">Log in</Button>
                </Link>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

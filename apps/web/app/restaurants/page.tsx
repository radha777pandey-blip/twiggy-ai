"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Search,
  Sparkles,
  AlertCircle,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input, Skeleton } from "@/components/ui/primitives";
import { RestaurantCard } from "@/components/restaurant-card";

const CITIES = ["", "Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const CUISINES = [
  "",
  "South Indian",
  "North Indian",
  "Biryani",
  "Chinese",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

export default function RestaurantsPage() {
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [city, setCity] = useState(user?.city ?? "");
  const [cuisine, setCuisine] = useState("");
  const [vegetarian, setVegetarian] = useState(false);
  const [jain, setJain] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState("");
  const [minRating, setMinRating] = useState("");
  const [maxEta, setMaxEta] = useState("");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [
      "restaurants",
      q,
      city,
      cuisine,
      vegetarian,
      jain,
      openOnly,
      maxPrice,
      minRating,
      maxEta,
    ],
    queryFn: () =>
      api.restaurants.list({
        q: q || undefined,
        city: city || undefined,
        cuisine: cuisine || undefined,
        vegetarian: vegetarian || undefined,
        jain: jain || undefined,
        openOnly: openOnly || undefined,
        maxPrice: maxPrice ? Number(maxPrice) : undefined,
        minRating: minRating ? Number(minRating) : undefined,
        maxEta: maxEta ? Number(maxEta) : undefined,
        limit: 40,
      }),
  });

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-ink">
            Explore Restaurants
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Real data from 120 kitchens • live IST availability & deterministic ETAs.
          </p>
        </div>
        <Link href="/genie">
          <Button>
            <Sparkles className="h-4 w-4" />
            Ask Genie Instead
          </Button>
        </Link>
      </div>

      {/* Filters bar */}
      <div className="mt-6 rounded-2xl border border-surface-border bg-white p-4 shadow-soft">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-muted" />
            <Input
              aria-label="Search restaurants or dishes"
              placeholder="Search dosa, biryani, restaurant..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="pl-9"
            />
          </div>
          <select
            aria-label="City"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="h-10 rounded-xl border border-surface-border bg-white px-3 text-sm text-ink md:col-span-2"
          >
            {CITIES.map((c) => (
              <option key={c || "all"} value={c}>
                {c || "All Cities"}
              </option>
            ))}
          </select>
          <select
            aria-label="Cuisine"
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="h-10 rounded-xl border border-surface-border bg-white px-3 text-sm text-ink md:col-span-2"
          >
            {CUISINES.map((c) => (
              <option key={c || "all"} value={c}>
                {c || "All Cuisines"}
              </option>
            ))}
          </select>
          <Input
            aria-label="Max price in INR"
            type="number"
            placeholder="Max ₹"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="md:col-span-1"
          />
          <Input
            aria-label="Minimum rating"
            type="number"
            step="0.1"
            min="0"
            max="5"
            placeholder="Min ★"
            value={minRating}
            onChange={(e) => setMinRating(e.target.value)}
            className="md:col-span-1"
          />
          <Input
            aria-label="Max delivery ETA minutes"
            type="number"
            placeholder="Max ETA"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            className="md:col-span-2"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-surface-border pt-3">
          <span className="flex items-center gap-1 text-xs font-semibold text-ink-muted">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Quick:
          </span>
          <button
            type="button"
            onClick={() => setVegetarian((v) => !v)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              vegetarian
                ? "border-safe-600 bg-safe-50 text-safe-700"
                : "border-surface-border bg-white text-ink-secondary"
            }`}
          >
            Vegetarian
          </button>
          <button
            type="button"
            onClick={() => setJain((v) => !v)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              jain
                ? "border-safe-600 bg-safe-50 text-safe-700"
                : "border-surface-border bg-white text-ink-secondary"
            }`}
          >
            Jain Friendly
          </button>
          <button
            type="button"
            onClick={() => setOpenOnly((v) => !v)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              openOnly
                ? "border-brand-600 bg-brand-50 text-brand-700"
                : "border-surface-border bg-white text-ink-secondary"
            }`}
          >
            Open Now Only
          </button>
          {data && (
            <span className="ml-auto text-xs text-ink-muted">
              Showing {data.restaurants.length} of {data.total} restaurants
            </span>
          )}
        </div>
      </div>

      {/* Results */}
      {isLoading ? (
        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="overflow-hidden rounded-2xl border border-surface-border bg-white shadow-soft"
            >
              <Skeleton className="aspect-[16/10] w-full rounded-none" />
              <div className="space-y-2.5 p-4">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="mt-4 h-3.5 w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-red-600" />
          <p className="mt-2 text-sm font-semibold text-red-800">
            Could not load restaurants
          </p>
          <p className="mt-1 text-xs text-red-700">{(error as Error).message}</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} className="mt-4">
            Retry
          </Button>
        </div>
      ) : !data || data.restaurants.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-surface-border bg-white p-10 text-center">
          <p className="text-base font-bold text-ink">No matching restaurants</p>
          <p className="mt-1 text-sm text-ink-secondary">
            Try relaxing your price, rating, or ETA filters.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.restaurants.map((r, index) => (
              <RestaurantCard
                key={r.id}
                restaurant={r}
                index={index}
                priority={index < 3}
              />
            ))}
          </div>
          <p className="mt-6 text-center text-[11px] text-ink-muted">
            Cuisine photographs are illustrative category visuals (original editorial renders &amp; CC-licensed photography) — ratings, prices, availability, and ETAs come directly from the TWIGGY AI dataset &amp; live backend.
          </p>
        </>
      )}
    </div>
  );
}

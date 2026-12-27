"use client";

import { memo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Star, Clock, MapPin, UtensilsCrossed } from "lucide-react";
import type { RestaurantSummary } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { formatINR } from "@/lib/utils";
import { getCuisineImage, makeBlurDataUrl } from "@/lib/food-images";

interface RestaurantCardProps {
  restaurant: RestaurantSummary;
  index: number;
  priority?: boolean;
}

export const RestaurantCard = memo(function RestaurantCard({
  restaurant: r,
  index,
  priority = false,
}: RestaurantCardProps) {
  const img = getCuisineImage(r.cuisine, r.id, index);
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <Link
      href={`/restaurants/${r.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-surface-border bg-white shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      {/* Large 16:10 appetizing cuisine photograph */}
      <div
        className="relative aspect-[16/10] w-full overflow-hidden bg-surface-muted"
        style={{ backgroundColor: img.blurColor }}
      >
        {!imgFailed ? (
          <Image
            src={img.src}
            alt={img.alt}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            priority={priority}
            loading={priority ? undefined : "lazy"}
            placeholder="blur"
            blurDataURL={makeBlurDataUrl(img.blurColor)}
            onError={() => setImgFailed(true)}
            className={`object-cover transition-transform duration-300 ease-out group-hover:scale-105 ${
              r.availableNow ? "" : "grayscale-[65%] brightness-75"
            }`}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-brand-50 via-amber-50 to-orange-100 text-brand-700">
            <UtensilsCrossed className="h-8 w-8 opacity-60" />
            <span className="mt-1.5 text-xs font-semibold tracking-wide">
              {r.cuisine}
            </span>
          </div>
        )}

        {/* Subtle bottom scrim for badge contrast */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/55 via-black/20 to-transparent" />

        {/* Top-left availability badge */}
        <div className="absolute left-3 top-3 flex items-center gap-1.5">
          {r.availableNow ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold text-safe-700 shadow-sm backdrop-blur-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-safe-600" />
              Open
            </span>
          ) : (
            <Badge variant="danger" className="shadow-sm">
              Closed
            </Badge>
          )}
        </div>

        {/* Top-right rating pill */}
        <div className="absolute right-3 top-3">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-sm backdrop-blur-sm ${
              r.rating >= 4.2
                ? "bg-safe-600 text-white"
                : "bg-ink/90 text-white"
            }`}
          >
            <Star className="h-3 w-3 fill-current" />
            {r.rating.toFixed(1)}
          </span>
        </div>

        {/* Bottom-left ETA & price band overlay */}
        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-semibold text-white">
          <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-0.5 backdrop-blur-sm">
            <Clock className="h-3 w-3 text-brand-300" />
            ~{r.estimatedEtaMinutes} min
          </span>
          {r.minDishPrice != null && (
            <span className="rounded-full bg-black/55 px-2.5 py-0.5 backdrop-blur-sm">
              From {formatINR(r.minDishPrice)}
            </span>
          )}
        </div>
      </div>

      {/* Card body */}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="truncate text-base font-bold text-ink transition-colors group-hover:text-brand-600">
            {r.name}
          </h2>
          <span className="shrink-0 text-xs font-semibold text-brand-700">
            {"₹".repeat(r.priceBand)}
          </span>
        </div>

        <p className="mt-0.5 truncate text-xs font-medium text-ink-secondary">
          {r.cuisine}
        </p>

        <div className="mt-auto flex items-center justify-between border-t border-surface-border pt-3 text-xs text-ink-muted mt-3.5">
          <span className="inline-flex items-center gap-1 truncate">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            {r.city} • {r.distanceKm} km
          </span>
          <span className="shrink-0 font-medium text-ink-secondary">
            {r.openHours} IST
          </span>
        </div>
      </div>
    </Link>
  );
});

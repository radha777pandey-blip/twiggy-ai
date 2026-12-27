import { COMMERCE_CONSTANTS } from "./schemas.js";

export interface GeoPoint {
  lat: number;
  lng: number;
}

/**
 * Canonical city center coordinates used strictly as default user delivery
 * reference points when a user has not supplied custom lat/lng coordinates.
 * Restaurant locations are ALWAYS taken directly from the dataset.
 */
export const CITY_DEFAULT_COORDINATES: Record<string, GeoPoint> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
  bengaluru: "Bengaluru",
  blr: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  ncr: "Delhi",
  hyderabad: "Hyderabad",
  hyd: "Hyderabad",
  pune: "Pune",
  chennai: "Chennai",
  madras: "Chennai",
};

export function normalizeCity(city: string): string {
  const key = city.trim().toLowerCase().replace(/\s+/g, " ");
  return CITY_ALIASES[key] ?? city.trim();
}

export function getDefaultCoordinatesForCity(city: string): GeoPoint {
  const normalized = normalizeCity(city);
  return CITY_DEFAULT_COORDINATES[normalized] ?? CITY_DEFAULT_COORDINATES.Bengaluru!;
}

/**
 * Deterministic Haversine great-circle distance in kilometers (rounded to 0.01 km / 10m).
 */
export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth mean radius in km
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const clamped = Math.min(1, Math.max(0, h));
  const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
  return Math.round(R * c * 100) / 100;
}

/**
 * Deterministic urban travel time model (document assumption: 22 km/h avg speed + 4m dispatch buffer):
 * travelMinutes = ceil((distanceKm / AVERAGE_DELIVERY_SPEED_KMH) * 60) + DISPATCH_BUFFER_MINUTES
 */
export function calculateTravelMinutes(distanceKm: number): number {
  const safeDistance = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : 0;
  const rideMinutes = Math.ceil(
    (safeDistance / COMMERCE_CONSTANTS.AVERAGE_DELIVERY_SPEED_KMH) * 60
  );
  return rideMinutes + COMMERCE_CONSTANTS.DISPATCH_BUFFER_MINUTES;
}

/**
 * Multi-dish preparation time aggregation rule:
 * Kitchens cook dishes mostly in parallel, so total prep time equals the
 * slowest dish's prepMinutes plus 2 minutes per additional unit beyond the
 * first (capped at 20 extra minutes to model batching).
 */
export function aggregatePrepMinutes(
  items: ReadonlyArray<{ prepMinutes: number; quantity: number }>
): number {
  if (items.length === 0) return 0;
  const maxPrep = Math.max(...items.map((item) => Math.max(0, item.prepMinutes)));
  const totalUnits = items.reduce((sum, item) => sum + Math.max(0, item.quantity), 0);
  const batchPenalty = Math.min(
    COMMERCE_CONSTANTS.MAX_EXTRA_PREP_MINUTES,
    Math.max(0, totalUnits - 1) * COMMERCE_CONSTANTS.EXTRA_DISH_PREP_MINUTES
  );
  return maxPrep + batchPenalty;
}

export interface EtaBreakdown {
  distanceKm: number;
  prepMinutes: number;
  travelMinutes: number;
  estimatedMinutes: number;
}

export function calculateOrderEta(
  restaurantLocation: GeoPoint,
  userLocation: GeoPoint,
  items: ReadonlyArray<{ prepMinutes: number; quantity: number }>
): EtaBreakdown {
  const distanceKm = haversineDistanceKm(restaurantLocation, userLocation);
  const prepMinutes = aggregatePrepMinutes(items);
  const travelMinutes = calculateTravelMinutes(distanceKm);
  return {
    distanceKm,
    prepMinutes,
    travelMinutes,
    estimatedMinutes: prepMinutes + travelMinutes,
  };
}

export interface PricingBreakdown {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
}

/**
 * Integer-only half-up rounding for positive fractions: round(numerator / denominator).
 */
function roundDivInt(numerator: number, denominator: number): number {
  const safeNum = Math.max(0, Math.trunc(numerator));
  const safeDen = Math.max(1, Math.trunc(denominator));
  return Math.floor((safeNum + Math.floor(safeDen / 2)) / safeDen);
}

/**
 * Authoritative server-side integer INR pricing calculation (zero floating-point money math).
 * - unitPrice and quantity must be integers (enforced via Math.trunc guard).
 * - GST uses basis points (500 bps = 5.00%).
 * - Delivery fee uses integer meters (rounded from km to nearest meter).
 */
export function calculateCartPricing(
  items: ReadonlyArray<{ unitPrice: number; quantity: number }>,
  distanceKm: number
): PricingBreakdown {
  let subtotal = 0;
  for (const item of items) {
    const unit = Math.trunc(item.unitPrice);
    const qty = Math.trunc(item.quantity);
    if (!Number.isSafeInteger(unit) || !Number.isSafeInteger(qty) || unit < 0 || qty < 0) {
      throw new RangeError("unitPrice and quantity must be non-negative safe integers");
    }
    subtotal += unit * qty;
  }

  if (subtotal <= 0) {
    return { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 };
  }

  const safeDistanceKm = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : 0;
  const distanceMeters = Math.round(safeDistanceKm * 1000);
  const distanceFee = roundDivInt(
    distanceMeters * COMMERCE_CONSTANTS.PER_KM_DELIVERY_FEE,
    1000
  );
  const deliveryFee = Math.min(
    COMMERCE_CONSTANTS.MAX_DELIVERY_FEE,
    COMMERCE_CONSTANTS.BASE_DELIVERY_FEE + distanceFee
  );
  const taxes = roundDivInt(subtotal * COMMERCE_CONSTANTS.TAX_RATE_BPS, 10000);

  return {
    subtotal,
    deliveryFee,
    taxes,
    total: subtotal + deliveryFee + taxes,
  };
}

export interface ParsedOpenHours {
  startMinutes: number;
  endMinutes: number;
  crossesMidnight: boolean;
  is24Hours: boolean;
}

const OPEN_HOURS_REGEX = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;

export function parseOpenHours(openHours: string): ParsedOpenHours | null {
  const match = OPEN_HOURS_REGEX.exec(openHours.trim());
  if (!match) return null;
  const startH = Number(match[1]);
  const startM = Number(match[2]);
  const endH = Number(match[3]);
  const endM = Number(match[4]);
  if (
    startH < 0 || startH > 24 || startM < 0 || startM > 59 ||
    endH < 0 || endH > 24 || endM < 0 || endM > 59
  ) {
    return null;
  }
  if (startH === 24 && startM > 0) return null;
  if (endH === 24 && endM > 0) return null;

  const startMinutes = (startH === 24 ? 0 : startH) * 60 + startM;
  const rawEndMinutes = endH * 60 + endM;

  if (
    (startMinutes === 0 && rawEndMinutes === 1440) ||
    startMinutes === rawEndMinutes
  ) {
    return { startMinutes: 0, endMinutes: 1440, crossesMidnight: false, is24Hours: true };
  }

  const endMinutes = rawEndMinutes === 1440 ? 1440 : rawEndMinutes;
  return {
    startMinutes,
    endMinutes,
    crossesMidnight: endMinutes < startMinutes,
    is24Hours: false,
  };
}

/**
 * Returns minutes since midnight (0..1439) for the given Date in the target IANA timezone.
 */
export function getMinutesInTimezone(
  at: Date,
  timeZone: string = COMMERCE_CONSTANTS.RESTAURANT_TIMEZONE
): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(at);

  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
  const minuteStr = parts.find((p) => p.type === "minute")?.value ?? "0";
  const hour = Number(hourStr) === 24 ? 0 : Number(hourStr);
  const minute = Number(minuteStr);
  return hour * 60 + minute;
}

/**
 * Evaluates whether `at` falls inside `openHours` (e.g. "10:00-23:00" or "18:00-02:00")
 * in Asia/Kolkata timezone, handling midnight crossing accurately.
 * Start minute is inclusive; end minute is exclusive (e.g. 23:00 is closed for 10:00-23:00).
 */
export function isWithinOpenHours(
  openHours: string,
  at: Date = new Date(),
  timeZone: string = COMMERCE_CONSTANTS.RESTAURANT_TIMEZONE
): boolean {
  const parsed = parseOpenHours(openHours);
  if (!parsed) return false;
  if (parsed.is24Hours) return true;

  const nowMinutes = getMinutesInTimezone(at, timeZone);
  if (parsed.crossesMidnight) {
    // e.g. 18:00-02:00 => open when [1080..1439] OR [0..119]
    return nowMinutes >= parsed.startMinutes || nowMinutes < parsed.endMinutes;
  }
  return nowMinutes >= parsed.startMinutes && nowMinutes < parsed.endMinutes;
}

export interface RestaurantAvailabilityResult {
  available: boolean;
  reason?: "RESTAURANT_MANUALLY_CLOSED" | "OUTSIDE_OPEN_HOURS";
  message?: string;
}

/**
 * Authoritative restaurant availability check:
 * 1. Explicitly closed restaurants (`isOpen: false`) can NEVER accept orders.
 * 2. When `enforceSchedule` is true (default), verifies `openHours` in Asia/Kolkata.
 */
export function evaluateRestaurantAvailability(
  restaurant: { name: string; isOpen: boolean; openHours: string },
  at: Date = new Date(),
  options: { enforceSchedule?: boolean; timeZone?: string } = {}
): RestaurantAvailabilityResult {
  if (!restaurant.isOpen) {
    return {
      available: false,
      reason: "RESTAURANT_MANUALLY_CLOSED",
      message: `"${restaurant.name}" is currently closed and cannot accept orders.`,
    };
  }
  const enforceSchedule = options.enforceSchedule ?? true;
  if (enforceSchedule) {
    const tz = options.timeZone ?? COMMERCE_CONSTANTS.RESTAURANT_TIMEZONE;
    if (!isWithinOpenHours(restaurant.openHours, at, tz)) {
      return {
        available: false,
        reason: "OUTSIDE_OPEN_HOURS",
        message: `"${restaurant.name}" is outside its operating hours (${restaurant.openHours} IST) and cannot accept orders right now.`,
      };
    }
  }
  return { available: true };
}

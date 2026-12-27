import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatINR(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function formatDietLabel(diet: string): string {
  switch (diet) {
    case "veg":
      return "Vegetarian";
    case "jain":
      return "Jain";
    case "eggetarian":
      return "Eggetarian";
    case "nonveg":
      return "Non-Veg";
    default:
      return diet;
  }
}

export function formatSpiceDots(level: number): string {
  if (level <= 0) return "None";
  if (level === 1) return "Mild";
  if (level === 2) return "Light";
  if (level === 3) return "Medium";
  if (level === 4) return "Spicy";
  return "Fiery";
}

export function cuisineEmoji(cuisine: string): string {
  const c = cuisine.toLowerCase();
  if (c.includes("south")) return "DOSA";
  if (c.includes("north")) return "THALI";
  if (c.includes("biryani")) return "BIRYANI";
  if (c.includes("chinese")) return "WOK";
  if (c.includes("dessert")) return "SWEET";
  if (c.includes("healthy")) return "FRESH";
  if (c.includes("street")) return "CHAAT";
  if (c.includes("sea")) return "COAST";
  return "CHEF";
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

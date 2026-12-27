import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        default: "bg-surface-muted text-ink-secondary",
        brand: "bg-brand-50 text-brand-700 border border-brand-200",
        safe: "bg-safe-50 text-safe-700 border border-safe-100",
        danger: "bg-red-50 text-red-700 border border-red-200",
        warning: "bg-amber-50 text-amber-800 border border-amber-200",
        dark: "bg-ink text-white",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

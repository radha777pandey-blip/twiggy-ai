"use client";

import { AuthGuard } from "@/components/auth-guard";
import { LiveCartPanel } from "@/components/live-cart-panel";

export default function CartPage() {
  return (
    <AuthGuard>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="mb-5 text-3xl font-extrabold tracking-tight text-ink">
          Your Cart
        </h1>
        <div className="overflow-hidden rounded-3xl border border-surface-border bg-white shadow-soft">
          <LiveCartPanel />
        </div>
      </div>
    </AuthGuard>
  );
}

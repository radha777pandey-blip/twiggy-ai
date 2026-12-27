"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  Sparkles,
  ShieldCheck,
  Clock,
  ArrowRight,
  Cpu,
  UtensilsCrossed,
  Flame,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/components/providers";

const FEATURES = [
  {
    icon: Sparkles,
    title: "Ask Genie in plain English or Hinglish",
    desc: "Say “spicy veg under ₹300 in 30 min” — Genie searches 120 real kitchens, filters safely, and builds your cart.",
  },
  {
    icon: ShieldCheck,
    title: "Deterministic Diet & Allergen Guardrails",
    desc: "Vegetarian, Jain, eggetarian, peanut, tree-nut, dairy, shellfish & unknown-allergen rules enforced in trusted backend code.",
  },
  {
    icon: Cpu,
    title: "Powered by Real Remote MCP",
    desc: "Genie calls the exact same 8 Streamable HTTP MCP tools exposed to Cursor, MCP Inspector, and external evaluators.",
  },
  {
    icon: Clock,
    title: "Transparent Confirmations & Tracking",
    desc: "Single-use confirmation IDs, extra confirmation above ₹2,000, and deterministic live order status tracking.",
  },
];

export default function LandingPage() {
  const { user } = useAuth();

  return (
    <div className="overflow-x-hidden">
      {/* Hero */}
      <section className="relative mx-auto max-w-7xl px-4 pb-20 pt-14 sm:px-6 lg:pt-20">
        <div className="pointer-events-none absolute -top-24 right-0 h-80 w-80 rounded-full bg-brand-200/40 blur-3xl" />
        <div className="pointer-events-none absolute left-10 top-40 h-64 w-64 rounded-full bg-safe-100/50 blur-3xl" />

        <div className="relative grid items-center gap-12 lg:grid-cols-12">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="lg:col-span-7"
          >
            <Badge variant="brand" className="mb-5 px-3 py-1 text-xs font-semibold">
              <Sparkles className="h-3.5 w-3.5" />
              MCP-Native AI Food Ordering
            </Badge>
            <h1 className="text-4xl font-extrabold leading-[1.08] tracking-tight text-ink sm:text-6xl">
              Order smarter with{" "}
              <span className="bg-gradient-to-r from-brand-600 to-amber-500 bg-clip-text text-transparent">
                GENIE
              </span>
              , your safety-first food AI.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-secondary">
              TWIGGY AI pairs 120 real kitchens and 3,000 dishes across 6 Indian
              cities with a conversational agent grounded in PostgreSQL, strict
              allergen guardrails, and verified two-step checkout.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link href={user ? "/genie" : "/signup"}>
                <Button size="lg" className="shadow-glow">
                  <Sparkles className="h-4 w-4" />
                  Chat with Genie
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/restaurants">
                <Button variant="outline" size="lg">
                  Explore 120 Restaurants
                </Button>
              </Link>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-ink-secondary">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-safe-600" />
                6 Cities • 3,000 Real Dishes
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-safe-600" />
                Live SSE Tool Trace
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-safe-600" />
                Zero Auto-Ordering
              </span>
            </div>
          </motion.div>

          {/* Interactive preview card */}
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.1 }}
            className="lg:col-span-5"
          >
            <div className="rounded-3xl border border-surface-border bg-white p-5 shadow-card">
              <div className="flex items-center justify-between border-b border-surface-border pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-ink">Genie Assistant</p>
                    <p className="text-[11px] text-safe-700 font-medium">
                      Connected to /mcp (8 tools)
                    </p>
                  </div>
                </div>
                <Badge variant="safe">
                  <ShieldCheck className="h-3 w-3" />
                  Veg • No Peanut
                </Badge>
              </div>

              <div className="mt-4 space-y-3">
                <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-md bg-ink px-4 py-2.5 text-sm text-white">
                  Spicy vegetarian under ₹350, no peanuts, fast delivery?
                </div>

                <div className="rounded-xl border border-surface-border bg-surface-bg px-3 py-2 font-mono text-[11px] text-ink-secondary">
                  <span className="font-semibold text-brand-700">search_restaurants</span>{" "}
                  • vegetarian, maxPrice=₹350, no peanut
                </div>

                <div className="rounded-2xl border border-surface-border bg-surface-bg/60 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-ink">
                        Mysore Masala Dosa
                      </p>
                      <p className="text-xs text-ink-secondary">
                        Chaat Hub 1 • South Indian
                      </p>
                    </div>
                    <span className="text-sm font-bold text-ink">₹343</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Badge variant="safe">Veg</Badge>
                    <Badge variant="brand">
                      <Flame className="h-3 w-3" /> Spicy 4/5
                    </Badge>
                    <Badge variant="default">★ 4.1</Badge>
                  </div>
                </div>

                <p className="text-xs text-ink-muted">
                  Genie always previews the final total and asks for your explicit
                  confirmation before calling <code className="font-mono">place_order</code>.
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="border-t border-surface-border bg-white py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-extrabold tracking-tight text-ink">
              Engineered for safety, speed, and real AI commerce
            </h2>
            <p className="mt-2.5 text-base text-ink-secondary">
              Every recommendation, cart edit, and order confirmation flows through
              verified PostgreSQL transactions and strict backend guardrails.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-2xl border border-surface-border bg-surface-bg p-6 transition-shadow hover:shadow-soft"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-base font-bold text-ink">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                  {desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-surface-border bg-surface-bg py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 text-xs text-ink-muted sm:flex-row sm:px-6">
          <div className="flex items-center gap-2 font-semibold text-ink">
            <UtensilsCrossed className="h-4 w-4 text-brand-600" />
            TWIGGY AI
          </div>
          <p>Next.js • Fastify • Prisma • Supabase PostgreSQL • MCP SDK • Gemini</p>
        </div>
      </footer>
    </div>
  );
}

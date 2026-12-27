"use client";

import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { Save, MapPin, Plus, Trash2, ShieldCheck, Loader2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { DietType } from "@/lib/types";
import { AuthGuard } from "@/components/auth-guard";
import { useAuth, useToast } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, Input } from "@/components/ui/primitives";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS: DietType[] = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

function ProfileEditor() {
  const { user, refreshProfile } = useAuth();
  const { push } = useToast();

  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("");

  const [addrLabel, setAddrLabel] = useState("Home");
  const [addrLine1, setAddrLine1] = useState("");
  const [addrCity, setAddrCity] = useState("Bengaluru");

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setCity(user.city);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setBudget(user.defaultBudget != null ? String(user.defaultBudget) : "");
    setAddrCity(user.city);
  }, [user]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.auth.updateProfile({
        name,
        city,
        diet,
        allergens,
        defaultBudget: budget.trim() ? Number(budget) : null,
      }),
    onSuccess: async () => {
      await refreshProfile();
      push({
        tone: "success",
        title: "Profile updated",
        description: "Guardrails synced with your new preferences.",
      });
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      });
    },
  });

  const addAddrMutation = useMutation({
    mutationFn: () =>
      api.auth.addAddress({
        label: addrLabel,
        line1: addrLine1,
        city: addrCity,
        isDefault: true,
      }),
    onSuccess: async () => {
      setAddrLine1("");
      await refreshProfile();
      push({ tone: "success", title: "Address added & set as default" });
    },
    onError: (err) => {
      push({
        tone: "error",
        title: "Could not add address",
        description: err instanceof ApiError ? err.message : "Check details.",
      });
    },
  });

  const deleteAddrMutation = useMutation({
    mutationFn: (id: string) => api.auth.deleteAddress(id),
    onSuccess: async () => {
      await refreshProfile();
      push({ tone: "info", title: "Address removed" });
    },
  });

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((item) => item !== a) : [...prev, a]
    );
  };

  if (!user) return null;

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-safe-600" />
          <h2 className="text-lg font-bold text-ink">Preferences & Safety Profile</h2>
        </div>
        <p className="mt-1 text-xs text-ink-secondary">
          Account-level dietary and allergen restrictions enforced on REST and MCP.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="p-name" className="mb-1.5 block text-xs font-semibold text-ink">
              Name
            </label>
            <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="p-city" className="mb-1.5 block text-xs font-semibold text-ink">
              City
            </label>
            <select
              id="p-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="h-10 w-full rounded-xl border border-surface-border bg-white px-3 text-sm text-ink"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4">
          <span className="mb-1.5 block text-xs font-semibold text-ink">Diet</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {DIETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDiet(d)}
                className={cn(
                  "rounded-xl border px-3 py-2 text-xs font-semibold capitalize",
                  diet === d
                    ? "border-brand-600 bg-brand-50 text-brand-700"
                    : "border-surface-border bg-white text-ink-secondary"
                )}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <span className="mb-1.5 block text-xs font-semibold text-ink">
            Declared allergens
          </span>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => toggleAllergen(a)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium capitalize",
                  allergens.includes(a)
                    ? "border-red-300 bg-red-50 text-red-700"
                    : "border-surface-border bg-white text-ink-secondary"
                )}
              >
                {a.replace("_", " ")}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 max-w-xs">
          <label htmlFor="p-budget" className="mb-1.5 block text-xs font-semibold text-ink">
            Default budget (₹ INR)
          </label>
          <Input
            id="p-budget"
            type="number"
            min={50}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            placeholder="500"
          />
        </div>

        <Button
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          className="mt-5"
        >
          {saveMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          Save Profile
        </Button>
      </Card>

      {/* Addresses */}
      <Card className="p-6">
        <div className="flex items-center gap-2">
          <MapPin className="h-5 w-5 text-brand-600" />
          <h2 className="text-lg font-bold text-ink">Saved Addresses</h2>
        </div>

        <div className="mt-4 space-y-2.5">
          {user.addresses.map((addr) => (
            <div
              key={addr.id}
              className="flex items-center justify-between rounded-2xl border border-surface-border bg-surface-bg px-4 py-3"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-ink">{addr.label}</span>
                  {addr.isDefault && <Badge variant="safe">Default</Badge>}
                </div>
                <p className="text-xs text-ink-secondary">
                  {addr.line1}, {addr.city}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Delete address ${addr.label}`}
                onClick={() => deleteAddrMutation.mutate(addr.id)}
                className="rounded-lg p-1.5 text-ink-muted hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (addrLine1.trim().length < 3) return;
            addAddrMutation.mutate();
          }}
          className="mt-5 grid gap-3 border-t border-surface-border pt-4 sm:grid-cols-12"
        >
          <Input
            placeholder="Label (Home/Work)"
            value={addrLabel}
            onChange={(e) => setAddrLabel(e.target.value)}
            className="sm:col-span-3"
          />
          <Input
            placeholder="Street address"
            value={addrLine1}
            onChange={(e) => setAddrLine1(e.target.value)}
            className="sm:col-span-5"
          />
          <select
            value={addrCity}
            onChange={(e) => setAddrCity(e.target.value)}
            className="h-10 rounded-xl border border-surface-border bg-white px-3 text-sm sm:col-span-2"
          >
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <Button
            type="submit"
            disabled={addAddrMutation.isPending}
            className="sm:col-span-2"
          >
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </form>
      </Card>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <AuthGuard>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="mb-6 text-3xl font-extrabold tracking-tight text-ink">
          Your Profile
        </h1>
        <ProfileEditor />
      </div>
    </AuthGuard>
  );
}

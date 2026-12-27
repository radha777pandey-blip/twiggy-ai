"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useState } from "react";
import { Loader2, ShieldCheck, ArrowRight } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { DietType } from "@/lib/types";
import { useAuth, useToast } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS: Array<{ value: DietType; label: string }> = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-Veg" },
];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

const SignupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters."),
  email: z.string().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
  city: z.string().min(2),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  defaultBudget: z.string().optional(),
});

type SignupFormInput = z.infer<typeof SignupSchema>;

export default function SignupPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const { push } = useToast();
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<SignupFormInput>({
    resolver: zodResolver(SignupSchema),
    defaultValues: {
      city: "Bengaluru",
      diet: "veg",
      defaultBudget: "500",
    },
  });

  const activeDiet = watch("diet");

  const toggleAllergen = (a: string) => {
    setSelectedAllergens((prev) =>
      prev.includes(a) ? prev.filter((item) => item !== a) : [...prev, a]
    );
  };

  const onSubmit = async (values: SignupFormInput) => {
    setServerError(null);
    const budgetNum =
      values.defaultBudget && values.defaultBudget.trim()
        ? Number(values.defaultBudget)
        : null;
    if (budgetNum != null && (!Number.isInteger(budgetNum) || budgetNum <= 0)) {
      setServerError("Default budget must be a positive whole number in INR.");
      return;
    }

    try {
      const { token, user } = await api.auth.signup({
        name: values.name,
        email: values.email,
        password: values.password,
        city: values.city,
        diet: values.diet,
        allergens: selectedAllergens,
        defaultBudget: budgetNum,
      });
      setSession(token, user);
      push({
        tone: "success",
        title: "Account created!",
        description: "Your diet and allergen guardrails are now active.",
      });
      router.push("/genie");
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : "Could not create account."
      );
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-xl items-center px-4 py-10">
      <Card className="w-full p-7 shadow-card">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-safe-50 text-safe-700">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-ink">
          Create your TWIGGY AI account
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Your dietary and allergen preferences are enforced server-side on every order.
        </p>

        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="name" className="mb-1.5 block text-xs font-semibold text-ink">
                Full name
              </label>
              <Input id="name" placeholder="Aarav Sharma" {...register("name")} />
              {errors.name && (
                <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="city" className="mb-1.5 block text-xs font-semibold text-ink">
                City
              </label>
              <select
                id="city"
                {...register("city")}
                className="flex h-10 w-full rounded-xl border border-surface-border bg-white px-3 text-sm text-ink focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-xs font-semibold text-ink">
                Email
              </label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                {...register("email")}
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs font-semibold text-ink">
                Password (min 8 chars)
              </label>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                {...register("password")}
              />
              {errors.password && (
                <p className="mt-1 text-xs text-red-600">{errors.password.message}</p>
              )}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-semibold text-ink">
              Dietary preference
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DIETS.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => setValue("diet", d.value)}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-xs font-semibold transition-all",
                    activeDiet === d.value
                      ? "border-brand-600 bg-brand-50 text-brand-700"
                      : "border-surface-border bg-white text-ink-secondary hover:bg-surface-muted"
                  )}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-semibold text-ink">
              Allergens to block (optional)
            </span>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map((a) => {
                const selected = selectedAllergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium capitalize transition-colors",
                      selected
                        ? "border-red-300 bg-red-50 text-red-700"
                        : "border-surface-border bg-white text-ink-secondary hover:bg-surface-muted"
                    )}
                  >
                    {a.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="defaultBudget" className="mb-1.5 block text-xs font-semibold text-ink">
              Default meal budget (₹ INR, optional)
            </label>
            <Input
              id="defaultBudget"
              type="number"
              min={50}
              max={100000}
              placeholder="500"
              {...register("defaultBudget")}
            />
          </div>

          {serverError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {serverError}
            </div>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Creating account...
              </>
            ) : (
              <>
                Create account & launch Genie
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-ink-secondary">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-brand-600 hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}

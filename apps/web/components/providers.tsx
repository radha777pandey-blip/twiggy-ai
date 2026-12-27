"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, AlertTriangle, Info, X } from "lucide-react";
import {
  api,
  getStoredToken,
  onUnauthorized,
  setStoredToken,
} from "@/lib/api";
import type { UserProfile } from "@/lib/types";

interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: "success" | "error" | "info";
}

interface ToastContextValue {
  push: (toast: Omit<ToastItem, "id">) => void;
}

const ToastContext = createContext<ToastContextValue>({ push: () => {} });
export function useToast() {
  return useContext(ToastContext);
}

interface AuthContextValue {
  user: UserProfile | null;
  token: string | null;
  loading: boolean;
  setSession: (token: string, user: UserProfile) => void;
  refreshProfile: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  token: null,
  loading: true,
  setSession: () => {},
  refreshProfile: async () => {},
  logout: () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 20_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const push = useCallback((toast: Omit<ToastItem, "id">) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const logout = useCallback(() => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  const setSession = useCallback(
    (nextToken: string, nextUser: UserProfile) => {
      setStoredToken(nextToken);
      setToken(nextToken);
      setUser(nextUser);
      queryClient.invalidateQueries();
    },
    [queryClient]
  );

  const refreshProfile = useCallback(async () => {
    const existing = getStoredToken();
    if (!existing) {
      setUser(null);
      setToken(null);
      return;
    }
    const profile = await api.auth.profile();
    setUser(profile);
    setToken(existing);
  }, []);

  useEffect(() => {
    onUnauthorized(() => {
      logout();
      push({
        tone: "info",
        title: "Session expired",
        description: "Please sign in again to continue.",
      });
    });

    const existing = getStoredToken();
    if (!existing) {
      setLoading(false);
      return;
    }
    setToken(existing);
    api.auth
      .profile()
      .then((profile) => setUser(profile))
      .catch(() => {
        setStoredToken(null);
        setToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));

    return () => onUnauthorized(null);
  }, [logout, push]);

  return (
    <QueryClientProvider client={queryClient}>
      <ToastContext.Provider value={{ push }}>
        <AuthContext.Provider
          value={{ user, token, loading, setSession, refreshProfile, logout }}
        >
          {children}
          {/* Toast viewport */}
          <div
            aria-live="polite"
            className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
          >
            <AnimatePresence>
              {toasts.map((t) => (
                <motion.div
                  key={t.id}
                  initial={{ opacity: 0, y: 12, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.96 }}
                  className="pointer-events-auto flex items-start gap-3 rounded-2xl border border-surface-border bg-white p-3.5 shadow-card"
                >
                  {t.tone === "success" && (
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-safe-600" />
                  )}
                  {t.tone === "error" && (
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                  )}
                  {t.tone === "info" && (
                    <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">{t.title}</p>
                    {t.description && (
                      <p className="mt-0.5 text-xs text-ink-secondary">
                        {t.description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={() =>
                      setToasts((prev) => prev.filter((item) => item.id !== t.id))
                    }
                    className="rounded-lg p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </AuthContext.Provider>
      </ToastContext.Provider>
    </QueryClientProvider>
  );
}

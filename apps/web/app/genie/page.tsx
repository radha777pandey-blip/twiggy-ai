"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Sparkles,
  Plus,
  Send,
  Trash2,
  MessageSquare,
  ShoppingBag,
  ShieldCheck,
  Loader2,
  Square,
  CheckCircle2,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type {
  ConversationMessage,
  GenieState,
  ToolExecutionTrace,
} from "@/lib/types";
import { AuthGuard } from "@/components/auth-guard";
import { useAuth, useToast } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ToolTraceCard } from "@/components/tool-trace-card";
import { LiveCartPanel } from "@/components/live-cart-panel";
import { cn, formatDietLabel, formatINR } from "@/lib/utils";

const SUGGESTED_PROMPTS = [
  "Find spicy vegetarian food under ₹300 arriving in 30 minutes",
  "Suggest a highly rated meal in my city",
  "Show me my current cart",
  "I want something mild and healthy",
];

/**
 * Safe zero-XSS inline markdown renderer for **bold** and `code` tokens
 * (never uses dangerouslySetInnerHTML).
 */
function renderSafeInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[12px] text-brand-700"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function GenieWorkspace() {
  const { user, token } = useAuth();
  const { push } = useToast();
  const queryClient = useQueryClient();

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [activeState, setActiveState] = useState<GenieState | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string>("Connecting to Genie...");
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [streamText, setStreamText] = useState("");
  const [streamTraces, setStreamTraces] = useState<ToolExecutionTrace[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<"chats" | "chat" | "cart">("chat");

  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const skipNextLoadForRef = useRef<string | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);
  const streamingRef = useRef(false);
  useEffect(() => {
    streamingRef.current = streaming;
  }, [streaming]);

  const { data: convList, isLoading: listLoading } = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api.chat.listConversations(),
    enabled: Boolean(token),
  });

  const { data: cartData } = useQuery({
    queryKey: ["cart"],
    queryFn: () => api.cart.get(),
    enabled: Boolean(token),
  });

  // Auto-select latest conversation on first load
  useEffect(() => {
    if (!activeConvId && convList?.conversations && convList.conversations.length > 0) {
      setActiveConvId(convList.conversations[0]!.id);
    }
  }, [activeConvId, convList]);

  // Load selected conversation details (skipping fetch for conversations just created mid-send)
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      setActiveState(null);
      return;
    }
    if (skipNextLoadForRef.current === activeConvId) {
      skipNextLoadForRef.current = null;
      return;
    }
    let cancelled = false;
    api.chat
      .getConversation(activeConvId)
      .then((detail) => {
        if (cancelled || streamingRef.current) return;
        setMessages((prev) =>
          detail.messages.length === 0 && prev.length > 0 ? prev : detail.messages
        );
        setActiveState(detail.state);
      })
      .catch((err) => {
        if (cancelled) return;
        push({
          tone: "error",
          title: "Could not load conversation",
          description: err instanceof ApiError ? err.message : "Try again.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activeConvId, push]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamText, streamTraces]);

  useEffect(() => {
    if (!streaming) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec((Date.now() - started) / 1000);
    }, 200);
    return () => window.clearInterval(id);
  }, [streaming]);

  const createConvMutation = useMutation({
    mutationFn: () => api.chat.createConversation(),
    onSuccess: (conv) => {
      skipNextLoadForRef.current = conv.id;
      activeConvIdRef.current = conv.id;
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      setActiveConvId(conv.id);
      setMessages([]);
      setActiveState(conv.state);
      setStreamError(null);
      setMobileTab("chat");
    },
  });

  const deleteConvMutation = useMutation({
    mutationFn: (id: string) => api.chat.deleteConversation(id),
    onSuccess: (_res, deletedId) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      if (activeConvId === deletedId) {
        setActiveConvId(null);
        setMessages([]);
        setActiveState(null);
      }
      push({ tone: "info", title: "Conversation deleted" });
    },
  });

  const stopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const sendMessage = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || streaming || createConvMutation.isPending) return;

    setInput("");
    setStreamError(null);
    setMobileTab("chat");

    let convId = activeConvId;
    if (!convId) {
      try {
        const created = await api.chat.createConversation();
        convId = created.id;
        skipNextLoadForRef.current = created.id;
        activeConvIdRef.current = created.id;
        setActiveConvId(convId);
        setActiveState(created.state);
        queryClient.invalidateQueries({ queryKey: ["conversations"] });
      } catch (err) {
        push({
          tone: "error",
          title: "Could not start chat",
          description: err instanceof ApiError ? err.message : "Try again.",
        });
        return;
      }
    }

    const optimisticUserMsg: ConversationMessage = {
      id: `local_u_${Date.now()}`,
      role: "user",
      content: text,
      toolCalls: null,
      metadata: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);
    setStreaming(true);
    setStreamStatus("Connecting to Genie...");
    setElapsedSec(0);
    setStreamText("");
    setStreamTraces([]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let accumulatedText = "";
      const accumulatedTraces: ToolExecutionTrace[] = [];

      await api.chat.streamMessage(
        convId,
        text,
        (event) => {
          // Ignore stale stream events if user switched conversations
          if (activeConvIdRef.current !== convId) return;

          if (event.type === "status") {
            setStreamStatus(event.label);
          } else if (event.type === "tool-trace") {
            accumulatedTraces.push(event.trace);
            setStreamTraces([...accumulatedTraces]);
            // Keep live cart synchronized after mutating MCP tools
            if (
              event.trace.toolName === "add_to_cart" ||
              event.trace.toolName === "place_order" ||
              event.trace.toolName === "cancel_order"
            ) {
              queryClient.invalidateQueries({ queryKey: ["cart"] });
              queryClient.invalidateQueries({ queryKey: ["orders"] });
            }
          } else if (event.type === "text-delta") {
            accumulatedText += event.delta;
            setStreamText(accumulatedText);
          } else if (event.type === "state") {
            setActiveState(event.state);
          } else if (event.type === "done") {
            const assistantMsg: ConversationMessage = {
              id: `local_a_${Date.now()}`,
              role: "assistant",
              content: event.text || accumulatedText,
              toolCalls: event.toolTraces,
              metadata: { latencyMs: event.latencyMs, usage: event.usage },
              createdAt: new Date().toISOString(),
            };
            setMessages((prev) => [...prev, assistantMsg]);
            setStreamText("");
            setStreamTraces([]);
            setActiveState(event.state);
            queryClient.invalidateQueries({ queryKey: ["cart"] });
            queryClient.invalidateQueries({ queryKey: ["orders"] });
            queryClient.invalidateQueries({ queryKey: ["conversations"] });
          } else if (event.type === "error") {
            setStreamError(event.message);
          }
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        const msg =
          err instanceof ApiError ? err.message : "Genie failed to respond.";
        setStreamError(msg);
        push({ tone: "error", title: "Genie error", description: msg });
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col bg-surface-bg">
      {/* Mobile Tab Switcher */}
      <div className="flex border-b border-surface-border bg-white px-2 py-2 lg:hidden">
        {(
          [
            { id: "chats", label: "Chats", icon: MessageSquare },
            { id: "chat", label: "Genie", icon: Sparkles },
            {
              id: "cart",
              label: `Cart (${cartData?.totalUnits ?? 0})`,
              icon: ShoppingBag,
            },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setMobileTab(id)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors",
              mobileTab === id
                ? "bg-brand-50 text-brand-700"
                : "text-ink-secondary"
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* 3-Panel Desktop Workspace */}
      <div className="grid min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden lg:grid-cols-12">
        {/* LEFT PANEL — Conversations */}
        <aside
          className={cn(
            "min-h-0 min-w-0 flex-col border-r border-surface-border bg-white lg:col-span-3 lg:flex",
            mobileTab === "chats" ? "flex" : "hidden"
          )}
        >
          <div className="flex items-center justify-between border-b border-surface-border p-3.5">
            <h2 className="text-sm font-bold text-ink">Conversations</h2>
            <Button
              size="sm"
              onClick={() => createConvMutation.mutate()}
              disabled={createConvMutation.isPending}
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </Button>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5 scrollbar-thin">
            {listLoading ? (
              <p className="p-3 text-xs text-ink-muted">Loading chats...</p>
            ) : !convList || convList.conversations.length === 0 ? (
              <div className="p-4 text-center text-xs text-ink-muted">
                No conversations yet. Start chatting with Genie!
              </div>
            ) : (
              convList.conversations.map((c) => (
                <div
                  key={c.id}
                  className={cn(
                    "group flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm transition-colors",
                    activeConvId === c.id
                      ? "bg-brand-50 text-brand-800"
                      : "text-ink-secondary hover:bg-surface-muted"
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveConvId(c.id);
                      setMobileTab("chat");
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-semibold">{c.title}</p>
                    <p className="text-[10px] text-ink-muted">
                      {c._count?.messages ?? 0} messages
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete conversation ${c.title}`}
                    onClick={() => deleteConvMutation.mutate(c.id)}
                    className="rounded-lg p-1 text-ink-muted opacity-0 transition-opacity hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* CENTER PANEL — Streaming Genie Chat */}
        <section
          className={cn(
            "min-h-0 min-w-0 max-w-full flex-col overflow-x-hidden bg-surface-bg lg:col-span-6 lg:flex",
            mobileTab === "chat" ? "flex" : "hidden"
          )}
        >
          {/* Context strip */}
          <div className="flex flex-wrap items-center gap-2 border-b border-surface-border bg-white/80 px-4 py-2.5 text-xs">
            <Badge variant="safe">
              <ShieldCheck className="h-3 w-3" />
              {user ? formatDietLabel(activeState?.dietOverride ?? user.diet) : "Veg"}
            </Badge>
            {user && user.allergens.length > 0 && (
              <Badge variant="warning">
                No {user.allergens.map((a) => a.replaceAll("_", " ")).join(", ")}
              </Badge>
            )}
            {activeState?.budgetConstraint && (
              <Badge variant="brand">Budget ≤ {formatINR(activeState.budgetConstraint)}</Badge>
            )}
            {activeState?.maxEtaMinutes && (
              <Badge variant="default">ETA ≤ {activeState.maxEtaMinutes}m</Badge>
            )}
            {activeState?.pendingConfirmationId && (
              <Badge variant="dark">
                <CheckCircle2 className="h-3 w-3 text-safe-100" />
                Awaiting confirmation ({formatINR(activeState.pendingOrderTotal ?? 0)})
              </Badge>
            )}
          </div>

          {/* Messages */}
          <div className="min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 scrollbar-thin sm:p-6">
            {messages.length === 0 && !streaming && (
              <div className="mx-auto max-w-lg py-6 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-glow">
                  <Sparkles className="h-7 w-7" />
                </div>
                <h1 className="mt-4 text-xl font-extrabold text-ink">
                  Hi {user?.name?.split(" ")[0] ?? "there"}, I&apos;m Genie
                </h1>
                <p className="mt-1.5 text-sm text-ink-secondary">
                  Tell me what you&apos;re craving in English or Hinglish. I&apos;ll search
                  real kitchens, enforce your diet &amp; allergies, and always confirm
                  before ordering.
                </p>
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {SUGGESTED_PROMPTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => sendMessage(p)}
                      className="rounded-2xl border border-surface-border bg-white p-3 text-left text-xs font-medium text-ink shadow-sm transition-all hover:border-brand-300 hover:bg-brand-50/40"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <motion.div
                key={m.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className={cn(
                  "flex w-full min-w-0 flex-col gap-1.5",
                  m.role === "user" ? "items-end" : "items-start"
                )}
              >
                {m.role === "assistant" &&
                  Array.isArray(m.toolCalls) &&
                  m.toolCalls.length > 0 && (
                    <div className="w-full max-w-[92%] space-y-1.5">
                      {m.toolCalls.map((trace, idx) => (
                        <ToolTraceCard
                          key={`${trace.toolCallId}_${idx}`}
                          trace={trace}
                        />
                      ))}
                    </div>
                  )}

                {m.role === "assistant" ? (
                  <div className="flex w-full max-w-[94%] items-start gap-2.5">
                    <div
                      aria-hidden="true"
                      className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-sm"
                    >
                      <Sparkles className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1 break-words whitespace-pre-wrap rounded-2xl rounded-tl-md border border-surface-border bg-white px-4 py-3 text-sm leading-relaxed text-ink shadow-sm">
                      {renderSafeInlineMarkdown(m.content)}
                    </div>
                  </div>
                ) : (
                  <div className="max-w-[92%] break-words whitespace-pre-wrap rounded-2xl rounded-tr-md bg-ink px-4 py-3 text-sm leading-relaxed text-white shadow-sm">
                    {m.content}
                  </div>
                )}
              </motion.div>
            ))}

            {/* Live streaming turn */}
            {streaming && (
              <div className="flex flex-col items-start gap-2">
                {streamTraces.length > 0 && (
                  <div className="w-full max-w-[92%] space-y-1.5">
                    {streamTraces.map((trace, idx) => (
                      <ToolTraceCard
                        key={`live_${trace.toolCallId}_${idx}`}
                        trace={trace}
                      />
                    ))}
                  </div>
                )}

                <div className="flex w-full max-w-[94%] items-start gap-2.5">
                  <div
                    aria-hidden="true"
                    className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-sm"
                  >
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1 break-words whitespace-pre-wrap rounded-2xl rounded-tl-md border border-surface-border bg-white px-4 py-3 text-sm leading-relaxed text-ink shadow-sm">
                    {streamText ? (
                      renderSafeInlineMarkdown(streamText)
                    ) : (
                      <span className="inline-flex items-center gap-2 text-ink-muted">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-600" />
                        <span>{streamStatus}</span>
                        {elapsedSec >= 0.5 && (
                          <span className="font-mono text-[11px] text-ink-muted/70">
                            {elapsedSec.toFixed(1)}s
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {streamError && (
              <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                {streamError}
              </div>
            )}

            {/* Quick explicit confirmation action when backend confirmation is pending */}
            {activeState?.pendingConfirmationId && !streaming && (
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3">
                <p className="flex-1 text-xs font-medium text-brand-900">
                  {activeState.pendingHighValueConfirm
                    ? `High-value order (${formatINR(activeState.pendingOrderTotal ?? 0)}) requires explicit confirmation.`
                    : `Ready to place your order (${formatINR(activeState.pendingOrderTotal ?? 0)})?`}
                </p>
                <Button
                  size="sm"
                  onClick={() => sendMessage("Yes, place my order.")}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Yes, place my order
                </Button>
              </div>
            )}

            <div ref={endRef} />
          </div>

          {/* Input composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="w-full min-w-0 max-w-full border-t border-surface-border bg-white p-3 sm:p-4"
          >
            <div className="flex w-full min-w-0 items-center gap-2 rounded-2xl border border-surface-border bg-surface-bg p-1.5 pl-3 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100 sm:pl-4">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={streaming || createConvMutation.isPending}
                placeholder="Ask Genie... e.g. 'spicy veg under ₹300'"
                aria-label="Message Genie"
                className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
              />
              {streaming ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={stopStreaming}
                >
                  <Square className="h-3.5 w-3.5" />
                  Stop
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  disabled={!input.trim() || createConvMutation.isPending}
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </Button>
              )}
            </div>
          </form>
        </section>

        {/* RIGHT PANEL — Live Cart */}
        <aside
          className={cn(
            "min-h-0 min-w-0 max-w-full flex-col overflow-x-hidden border-l border-surface-border bg-white lg:col-span-3 lg:flex",
            mobileTab === "cart" ? "flex" : "hidden"
          )}
        >
          <LiveCartPanel
            compact
            onSuggestSwap={(dishName) =>
              sendMessage(`Swap ${dishName} for something less spicy or cheaper`)
            }
          />
        </aside>
      </div>
    </div>
  );
}

export default function GeniePage() {
  return (
    <AuthGuard>
      <GenieWorkspace />
    </AuthGuard>
  );
}

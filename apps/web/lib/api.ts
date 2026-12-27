import type {
  Address,
  CartResponse,
  ConversationDetail,
  ConversationSummary,
  DietType,
  GenieStreamEvent,
  MenuResponse,
  OrderPreviewResponse,
  OrderResponse,
  RestaurantSummary,
  UserProfile,
} from "./types";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/$/, "");

const TOKEN_STORAGE_KEY = "twiggy_ai_token";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "Unable to reach the TWIGGY AI API. Make sure the backend server is running."
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } })
      .error;
    if (res.status === 401 && !options.skipAuthRedirect) {
      setStoredToken(null);
      unauthorizedHandler?.();
    }
    throw new ApiError(
      res.status,
      err?.code ?? "REQUEST_FAILED",
      err?.message ?? `Request failed (${res.status})`,
      err?.details
    );
  }

  return data as T;
}

export const api = {
  auth: {
    signup: (payload: {
      name: string;
      email: string;
      password: string;
      diet: DietType;
      allergens: string[];
      city: string;
      defaultBudget?: number | null;
    }) =>
      apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify(payload),
        skipAuthRedirect: true,
      }),
    login: (payload: { email: string; password: string }) =>
      apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
        skipAuthRedirect: true,
      }),
    profile: () => apiFetch<UserProfile>("/api/profile"),
    updateProfile: (payload: {
      name?: string;
      diet?: DietType;
      allergens?: string[];
      city?: string;
      defaultBudget?: number | null;
      defaultAddressId?: string | null;
    }) =>
      apiFetch<UserProfile>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    addAddress: (payload: {
      label: string;
      line1: string;
      line2?: string;
      city: string;
      pincode?: string;
      isDefault?: boolean;
    }) =>
      apiFetch<Address>("/api/addresses", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    deleteAddress: (id: string) =>
      apiFetch<void>(`/api/addresses/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  },

  restaurants: {
    list: (params: Record<string, string | number | boolean | undefined> = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== "" && v !== false) {
          qs.set(k, String(v));
        }
      }
      const query = qs.toString();
      return apiFetch<{
        restaurants: RestaurantSummary[];
        total: number;
        appliedFilters: Record<string, unknown>;
      }>(`/api/restaurants${query ? `?${query}` : ""}`);
    },
    getMenu: (
      restaurantId: string,
      params: Record<string, string | number | boolean | undefined> = {}
    ) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== "" && v !== false) {
          qs.set(k, String(v));
        }
      }
      const query = qs.toString();
      return apiFetch<MenuResponse>(
        `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${query ? `?${query}` : ""}`
      );
    },
  },

  cart: {
    get: () => apiFetch<CartResponse>("/api/cart"),
    mutate: (payload: {
      dishId: string;
      quantity?: number;
      action?: "add" | "set" | "remove";
      replaceDishId?: string;
    }) =>
      apiFetch<CartResponse>("/api/cart/items", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    updateItem: (cartItemId: string, quantity: number) =>
      apiFetch<CartResponse>(`/api/cart/items/${encodeURIComponent(cartItemId)}`, {
        method: "PATCH",
        body: JSON.stringify({ quantity }),
      }),
    removeItem: (cartItemId: string) =>
      apiFetch<CartResponse>(`/api/cart/items/${encodeURIComponent(cartItemId)}`, {
        method: "DELETE",
      }),
    clear: () =>
      apiFetch<CartResponse>("/api/cart", {
        method: "DELETE",
      }),
  },

  orders: {
    preview: (payload: { addressId?: string; budgetLimit?: number } = {}) =>
      apiFetch<OrderPreviewResponse>("/api/orders/preview", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    place: (payload: {
      confirmationId: string;
      addressId?: string;
      highValueConfirmed?: boolean;
      idempotencyKey?: string;
    }) =>
      apiFetch<OrderResponse>("/api/orders", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    list: () => apiFetch<{ orders: OrderResponse[] }>("/api/orders"),
    get: (id: string) =>
      apiFetch<OrderResponse>(`/api/orders/${encodeURIComponent(id)}`),
    cancel: (id: string, reason?: string) =>
      apiFetch<OrderResponse>(`/api/orders/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    advance: (id: string) =>
      apiFetch<{ event: unknown; order: OrderResponse }>(
        `/api/orders/${encodeURIComponent(id)}/advance`,
        { method: "POST" }
      ),
    /**
     * Authenticated SSE stream consumer for GET /api/orders/:id/stream.
     * Delivers persisted `snapshot` and live `order-update` events using fetch()
     * so the Bearer JWT never appears in a query string.
     */
    async streamOrder(
      orderId: string,
      handlers: {
        onSnapshot: (order: OrderResponse) => void;
        onUpdate: (order: OrderResponse) => void;
      },
      signal?: AbortSignal
    ): Promise<void> {
      const token = getStoredToken();
      const res = await fetch(
        `${API_BASE_URL}/api/orders/${encodeURIComponent(orderId)}/stream`,
        {
          method: "GET",
          headers: {
            Accept: "text/event-stream",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal,
        }
      );

      if (!res.ok) {
        if (res.status === 401) {
          setStoredToken(null);
          unauthorizedHandler?.();
        }
        throw new ApiError(res.status, "ORDER_STREAM_FAILED", `Order stream failed (${res.status})`);
      }
      if (!res.body) {
        throw new ApiError(500, "EMPTY_STREAM", "Empty order tracking stream.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          if (frame.startsWith(":")) continue; // keepalive comment
          const lines = frame.split(/\r?\n/);
          let eventType = "";
          let dataRaw = "";
          for (const line of lines) {
            if (line.startsWith("event:")) eventType = line.slice(6).trim();
            else if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          try {
            const parsed = JSON.parse(dataRaw);
            if (eventType === "snapshot" && parsed?.id) {
              handlers.onSnapshot(parsed as OrderResponse);
            } else if (eventType === "order-update" && parsed?.order?.id) {
              handlers.onUpdate(parsed.order as OrderResponse);
            }
          } catch {
            // Skip malformed frame safely
          }
        }
      }
    },
  },

  chat: {
    listConversations: () =>
      apiFetch<{ conversations: ConversationSummary[] }>("/api/chat/conversations"),
    createConversation: (title?: string) =>
      apiFetch<ConversationSummary>("/api/chat/conversations", {
        method: "POST",
        body: JSON.stringify({ title }),
      }),
    getConversation: (id: string) =>
      apiFetch<ConversationDetail>(`/api/chat/conversations/${encodeURIComponent(id)}`),
    deleteConversation: (id: string) =>
      apiFetch<void>(`/api/chat/conversations/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    /**
     * Real SSE stream consumer for POST /api/chat/conversations/:id/stream.
     * Parses `event: <type>` and `data: <json>` frames verbatim from the Fastify server.
     */
    async streamMessage(
      conversationId: string,
      message: string,
      onEvent: (event: GenieStreamEvent) => void,
      signal?: AbortSignal
    ): Promise<void> {
      const token = getStoredToken();
      let res: Response;
      try {
        res = await fetch(
          `${API_BASE_URL}/api/chat/conversations/${encodeURIComponent(conversationId)}/stream`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "text/event-stream",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ message }),
            signal,
          }
        );
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err;
        throw new ApiError(
          0,
          "NETWORK_ERROR",
          "Could not connect to Genie streaming service."
        );
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const err = (data as { error?: { code?: string; message?: string } }).error;
        if (res.status === 401) {
          setStoredToken(null);
          unauthorizedHandler?.();
        }
        throw new ApiError(
          res.status,
          err?.code ?? "STREAM_FAILED",
          err?.message ?? `Genie stream failed (${res.status})`
        );
      }

      if (!res.body) {
        throw new ApiError(500, "EMPTY_STREAM", "Empty response stream from Genie.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // SSE frames are separated by double newline (\n\n)
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split(/\r?\n/);
          let eventType = "";
          let dataRaw = "";
          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataRaw += line.slice(5).trim();
            }
          }
          if (!dataRaw) continue;
          try {
            const parsed = JSON.parse(dataRaw) as Record<string, unknown>;
            if (!parsed.type && eventType) {
              onEvent({ ...parsed, type: eventType } as GenieStreamEvent);
            } else {
              onEvent(parsed as unknown as GenieStreamEvent);
            }
          } catch {
            // Skip malformed heartbeat frames safely
          }
        }
      }
    },
  },
};

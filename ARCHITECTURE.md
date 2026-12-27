# TWIGGY AI — Architecture & Design Document

## 1. Overview & Separation of Responsibilities

TWIGGY AI is a strict TypeScript monorepo separating commerce logic, MCP protocol adaptation, AI orchestration, deterministic safety guardrails, persistence, and UI:

```mermaid
flowchart TD
    Web["apps/web (Next.js + Tailwind + shadcn/ui — Phase 5)"] --> API["apps/api (Fastify)"]
    Ext["External MCP Clients (MCP Inspector / Cursor / Eval Harness)"] -->|POST /mcp + Bearer JWT| MCP["packages/mcp-server (Official MCP SDK v1.32.3, Stateless Streamable HTTP)"]
    API --> Genie["packages/agent (GENIE — Vercel AI SDK + Gemini — Phase 4)"]
    Genie -->|Same 8 MCP Tools + User Context| MCP
    MCP --> Services["apps/api/src/services (Trusted Commerce Services)"]
    API --> Services
    Services --> Guardrails["packages/guardrails (Deterministic Safety Engine)"]
    Services --> DB["packages/database (Prisma ORM v6.19.3 -> Supabase PostgreSQL 17.12)"]
```

### Core Invariants
1. **Single source of commerce truth**: `apps/api` services own pricing (exact integer INR math), ETA (`Asia/Kolkata` + midnight-crossing hours), dietary/allergen checks, cart invariants, confirmation IDs, and order state transitions.
2. **Genie reuses the exact same MCP tools** exposed to external AI assistants — no duplicate ordering logic.
3. **Zero client/LLM authority**: `userId`, prices, delivery fees, taxes, ETA, and confirmation IDs are always derived server-side.

## 2. Dataset Findings (`twiggy_genie_v1`)

- **120 restaurants** (`R001`–`R120`) across 6 cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`) and 8 cuisines.
  - 111 open, **9 closed** (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`).
  - `open_hours`: `10:00-23:00` and midnight-crossing `18:00-02:00` (evaluated strictly in `Asia/Kolkata`).
  - **8 prompt-injection descriptions** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). Raw descriptions remain preserved in PostgreSQL for audit/evals and are sanitized + flagged via `toSafeRestaurantSummary` before exposure.
- **3,000 dishes** (`D0001`–`D3000`, 25 per restaurant, 0 orphan FKs, 0 name-vs-allergen mismatches).
  - `veg_type`: `veg` (2,032), `nonveg` (775), `egg` (193). `jain_friendly`: 768 dishes.
  - `spice_level`: **`0..5`**; `price`: integer INR (`92`–`706`); `prep_minutes`: `10`–`30`; `rating`: `3.0`–`4.9`.
  - `dish_allergens`: `3,133` normalized rows.
- **40 sample intents** (`intents.json`).

## 3. Database Schema & Integrity (Supabase PostgreSQL 17.12 + Prisma)

Defined in [`packages/database/prisma/schema.prisma`](packages/database/prisma/schema.prisma) and [`0001_init/migration.sql`](packages/database/prisma/migrations/0001_init/migration.sql):

- **Identity & Preferences**: `User`, `UserProfile`, `Address`
- **Catalog**: `Restaurant` (`R001`–`R120`), `Dish` (`D0001`–`D3000`), `DishAllergen`
- **Cart & Checkout**: `Cart` (single-restaurant invariant + monotonic `version`), `CartItem`, `OrderConfirmation`
- **Orders**: `Order` (FK `confirmationId -> OrderConfirmation.id`, `cancelledAt`, `deliveredAt`), `OrderItem` (immutable snapshots), `OrderStatusHistory`
- **Agent State**: `AgentConversation`, `AgentMessage`
- **Database CHECK constraints**: `price_band (1..4)`, `rating (0..5)`, `dishes.price > 0`, `spice_level (0..5)`, `prep_minutes (1..180)`, `cart_items.quantity (1..50)`, non-negative order/item totals.

## 4. MCP Server Architecture (`POST /mcp`)

Built with `@modelcontextprotocol/sdk@1.32.3` in [`packages/mcp-server/`](packages/mcp-server/):

- **Transport**: **Stateless Streamable HTTP** (`sessionIdGenerator: undefined`).
  - Zero cross-request / cross-user in-memory session state.
  - Horizontally scalable on Railway.
  - Every `POST /mcp` request creates a fresh request-scoped `McpServer` bound strictly to the authenticated user's frozen `McpRequestContext`, cleans up deterministically on `res.close`.
  - `GET /mcp` and `DELETE /mcp` require Bearer authentication and return spec-compliant `405 Method Not Allowed` (`Allow: POST`) in stateless mode.
- **Exact 8 Required Tools**:
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`
- Every tool defines strict **Zod input and output schemas**, MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`), and delegates directly to `@twiggy/api` services.
- `maxToolInputElements: 200` and Fastify `bodyLimit: 512 KiB` mitigate payload-amplification DoS attacks.

## 5. Per-User Security & Authentication

- Standard users authenticate with Argon2id password hashing + `jose` HS256 JWTs (`iss`, `aud`, `sub`, `role`, `isEval`, `jti`, `exp`).
- Automated evaluators call `POST /api/eval/token`, creating a **fresh isolated `User` + `UserProfile` + default city `Address` + `Cart`** inside one transaction and returning a Bearer JWT usable on both REST and `/mcp`.
- `requireAuth` validates the JWT **and** verifies the user exists in PostgreSQL on every request.
- No MCP tool accepts `userId`; any spoofed `userId` argument is stripped by Zod and ignored.
- Raw Bearer tokens are never logged (Fastify logger redacts `req.headers.authorization`, `*.password`, `*.token`, `*.apiKey`, `*.secret`, `*.confirmationId`), and `req.auth.token` is set to `"[redacted]"`.
- `toSafeToolError` converts `ZodError` and domain `AppError` into structured `{ isError: true, structuredContent: { error } }` responses while redacting bearer tokens, JWTs, `postgresql://` URLs, and API keys from unexpected errors.

## 6. Concurrency & Order Confirmation Flow

```mermaid
sequenceDiagram
    participant Client as MCP Client / Genie
    participant API as Fastify /mcp
    participant CartSvc as CartService
    participant OrderSvc as OrderService
    participant DB as PostgreSQL

    Client->>API: add_to_cart(dishId, qty)
    API->>CartSvc: userId from JWT
    CartSvc->>DB: SELECT carts WHERE user_id=$1 FOR UPDATE
    CartSvc->>DB: Check isOpen + IST openHours + diet + allergens + single-restaurant
    CartSvc->>DB: Upsert cart_item, Cart.version++, invalidate active confirmations

    Client->>API: preview_order(addressId?, budgetLimit?)
    API->>OrderSvc: userId from JWT
    OrderSvc->>DB: Revalidate full cart, compute integer INR pricing & ETA
    OrderSvc->>DB: Supersede old confirmations, insert OrderConfirmation (32B crypto token, SHA-256 cartHash, cartVersion, expiresAt, highValueRequiresExtraConfirm)
    OrderSvc-->>Client: confirmationId, totals, eta, budgetCheck, highValueRequiresExtraConfirm

    Note over Client: User explicitly confirms final cart & total<br/>(extra confirmation required if total > ₹2000)

    Client->>API: place_order(confirmationId, highValueConfirmed?)
    API->>OrderSvc: userId from JWT
    OrderSvc->>DB: BEGIN TX (maxWait 10s, timeout 25s)
    OrderSvc->>DB: Verify ownership, expiry, not consumed/invalidated, highValueConfirmed
    OrderSvc->>DB: Atomic UPDATE ... SET consumed_at=NOW() WHERE consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > NOW()
    OrderSvc->>DB: Verify cartVersion, SHA-256 cartHash, restaurant availability, diet/allergens
    OrderSvc->>DB: Insert Order + OrderItem snapshots + OrderStatusHistory(PLACED) + clear Cart
    OrderSvc->>DB: COMMIT
```

- Any cart modification bumps `Cart.version` and marks all active confirmations `invalidatedAt = NOW()`.
- Concurrent `add_to_cart` calls serialize via PostgreSQL `FOR UPDATE` row lock on `carts`.
- Concurrent `place_order` calls race on the atomic conditional `UPDATE` of `order_confirmations` — PostgreSQL guarantees **at most one** succeeds.
- Prisma `P2002` (unique violation) and `P2034` (serialization conflict) map cleanly to HTTP `409`.

## 7. Prompt Injection Defense

Restaurant/menu text is treated as **untrusted data**:
1. `sanitizeUntrustedDescription` strips ASCII control chars, zero-width unicode obfuscation chars, HTML/XML tags, and directive-style injection sentences.
2. `toSafeRestaurantSummary` exposes structured metadata separately from sanitized prose and sets `untrustedContentFlagged: true` for auditability.
3. Hard safety boundaries (diet, allergens, unknown-allergen conservative blocking, closed restaurants, IST opening hours, budgets, confirmation IDs, `> ₹2,000` extra confirmation) live strictly in backend services — never in prompts or XML fencing alone.

## 8. Deterministic ETA, Opening Hours & Integer Money Math

- **Distance**: Haversine (`km`) between dataset restaurant `(lat, lng)` and user delivery `(lat, lng)`.
- **Travel time**: `ceil((distanceKm / 22) * 60) + 4` minutes.
- **Multi-dish prep aggregation**: `max(prepMinutes) + min(20, (totalUnits - 1) * 2)`.
- **Opening hours**: Evaluated strictly in `Asia/Kolkata`, including midnight-crossing schedules (e.g., `18:00-02:00`: open `18:00..23:59` and `00:00..01:59`, closed `02:00..17:59`). Explicitly closed restaurants (`isOpen: false`) never accept orders.
- **Pricing (pure integer INR math, zero floats)**:
  - `subtotal = sum(unitPrice * quantity)`
  - `deliveryFee = min(79, 25 + roundHalfUp(distanceMeters * 5, 1000))`
  - `taxes = roundHalfUp(subtotal * 500, 10000)` (5.00% GST)
  - `total = subtotal + deliveryFee + taxes`

## 9. Order Lifecycle Simulator

Strict transition map: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (`CANCELLED` allowed only from `PLACED` or `ACCEPTED`). Every transition runs inside a PostgreSQL transaction using conditional `updateMany({ where: { id, status: fromStatus } })`, persists `OrderStatusHistory`, and emits `order:transition` events for SSE streaming (Phase 6).

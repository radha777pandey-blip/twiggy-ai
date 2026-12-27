# ==========================================
# TWIGGY AI API + Remote MCP Server (Railway)
# Multi-stage production Dockerfile for npm workspaces
# ==========================================
FROM node:22-slim AS builder

WORKDIR /app

# System libs required by Prisma engine + native argon2 fallback
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Copy workspace manifests first for layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/guardrails/package.json packages/guardrails/
COPY packages/database/package.json packages/database/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY packages/agent/package.json packages/agent/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN npm ci --no-audit --no-fund

# Copy source trees & Prisma schema
COPY packages ./packages
COPY apps/api ./apps/api

# Generate Prisma Client (build-time placeholder URLs not baked into output)
RUN DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/db" \
    DIRECT_URL="postgresql://placeholder:placeholder@localhost:5432/db" \
    npm run db:generate

# Build backend workspaces in dependency order
RUN npm --workspace=@twiggy/shared run build \
 && npm --workspace=@twiggy/guardrails run build \
 && npm --workspace=@twiggy/database run build \
 && npm --workspace=@twiggy/mcp-server run build \
 && npm --workspace=@twiggy/agent run build \
 && npm --workspace=@twiggy/api run build

# ==========================================
# Runtime stage
# ==========================================
FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd -r twiggy && useradd -r -g twiggy twiggy

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/guardrails/package.json ./packages/guardrails/
COPY --from=builder /app/packages/guardrails/dist ./packages/guardrails/dist
COPY --from=builder /app/packages/database/package.json ./packages/database/
COPY --from=builder /app/packages/database/dist ./packages/database/dist
COPY --from=builder /app/packages/database/generated ./packages/database/generated
COPY --from=builder /app/packages/database/prisma ./packages/database/prisma
COPY --from=builder /app/packages/mcp-server/package.json ./packages/mcp-server/
COPY --from=builder /app/packages/mcp-server/dist ./packages/mcp-server/dist
COPY --from=builder /app/packages/agent/package.json ./packages/agent/
COPY --from=builder /app/packages/agent/dist ./packages/agent/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/
COPY --from=builder /app/apps/api/dist ./apps/api/dist

USER twiggy
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/index.js"]

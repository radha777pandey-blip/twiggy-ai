# ==========================================
# TWIGGY AI Frontend — Next.js (@twiggy/web)
# Build context MUST be the repository root (/)
# Dockerfile path: apps/web/Dockerfile
# ==========================================
FROM node:22-slim AS builder

WORKDIR /app

# Copy monorepo root config + all workspace manifests so `npm ci` validates package-lock.json
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/guardrails/package.json packages/guardrails/
COPY packages/database/package.json packages/database/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY packages/agent/package.json packages/agent/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# Install only @twiggy/web dependencies (skips heavy backend deps like prisma/argon2/fastify)
# Note: @twiggy/web has zero @twiggy/* workspace package dependencies.
RUN npm ci --workspace=@twiggy/web --no-audit --no-fund

# Copy frontend source tree
COPY apps/web ./apps/web

# Next.js inlines NEXT_PUBLIC_* into the client bundle at build time.
# Railway automatically passes service variables as Docker build args when declared with ARG.
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build standalone Next.js production bundle (outputs apps/web/.next/standalone)
RUN npm --workspace=@twiggy/web run build

# ==========================================
# Runtime stage (minimal standalone server)
# ==========================================
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# Reuse the official node:22-slim built-in non-root user/group `node` (UID 1000, GID 1000)
# instead of running groupadd/useradd with hardcoded --system UID/GID 1001.
# Copy traced standalone server + static chunks + public cuisine assets
COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Explicitly force HOSTNAME=0.0.0.0 so container-ID HOSTNAME never breaks Railway routing,
# and forward Railway's dynamic PORT (default 3000). exec keeps node as PID 1 for SIGTERM.
CMD ["sh", "-c", "HOSTNAME=0.0.0.0 PORT=${PORT:-3000} exec node apps/web/server.js"]

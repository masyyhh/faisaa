# ==============================================================================
# FAISAA — MULTI-STAGE PRODUCTION DOCKERFILE
# ==============================================================================
# Unified full-stack image serving both compiled React frontend & Express API
# Base: Node 20 Alpine (lightweight, minimal attack surface, non-root user)
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Dependency Installation & Compilation
# ------------------------------------------------------------------------------
FROM node:20-alpine AS builder
WORKDIR /app

# Install native dependencies required for Prisma & build tooling
RUN apk add --no-cache openssl python3 make g++

# Copy package manifests across monorepo structure
COPY package*.json ./
COPY server/package*.json ./server/
COPY client/package*.json ./client/

# Install all dependencies (including devDependencies needed for build)
RUN npm ci

# Copy full application source
COPY . .

# Generate Prisma Client & compile both server (tsc) and client (Vite bundle)
RUN npm run build

# ------------------------------------------------------------------------------
# Stage 2: Production Execution Environment
# ------------------------------------------------------------------------------
FROM node:20-alpine AS runner
WORKDIR /app

# Install lightweight init system and curl for Docker healthchecks
RUN apk add --no-cache openssl dumb-init curl

ENV NODE_ENV=production
ENV PORT=5001

# Copy root manifests
COPY --chown=node:node package*.json ./

# Copy backend distribution, schema, manifests and runtime dependencies
COPY --chown=node:node --from=builder /app/server/package*.json ./server/
COPY --chown=node:node --from=builder /app/server/dist ./server/dist
COPY --chown=node:node --from=builder /app/server/prisma ./server/prisma
COPY --chown=node:node --from=builder /app/server/node_modules ./server/node_modules
COPY --chown=node:node --from=builder /app/node_modules ./node_modules

# Copy compiled frontend distribution to /app/client/dist for static serving
COPY --chown=node:node --from=builder /app/client/dist ./client/dist

# Expose HTTP port
EXPOSE 5001

# Run as non-privileged system user for hardened container security
USER node

# Health check probing Express health endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:5001/api/health || exit 1

# dumb-init handles PID 1 signal forwarding (SIGTERM / SIGINT) for graceful shutdown
ENTRYPOINT ["dumb-init", "--"]

# Run server with automated Prisma client schema sync if needed
CMD ["node", "server/dist/index.js"]

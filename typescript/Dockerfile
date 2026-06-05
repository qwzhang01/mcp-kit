# ─── Build stage ──────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Install pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy package files
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy source
COPY tsconfig.json ./
COPY src/ ./src/

# Build
RUN pnpm build

# ─── Production stage ─────────────────────────────────────────────────────────
FROM node:20-alpine AS production

WORKDIR /app

# Install pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy package files and install production deps only
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

# Copy built artifacts
COPY --from=builder /app/dist ./dist

# Create non-root user for security
RUN addgroup -g 1001 -S mcpkit && \
    adduser -S mcpkit -u 1001 -G mcpkit

# Set ownership
RUN chown -R mcpkit:mcpkit /app

USER mcpkit

# Health check (for HTTP transport mode)
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:${PORT:-8080}/healthz', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

# Default environment
ENV NODE_ENV=production \
    PORT=8080 \
    LOG_LEVEL=info

# Expose HTTP port (for streamable_http transport)
EXPOSE 8080

# Default command: run with stdio transport
CMD ["node", "dist/index.js"]

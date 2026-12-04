FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --workspace=packages/shared --workspace=apps/web --include-workspace-root || npm install --workspace=packages/shared --workspace=apps/web --include-workspace-root

COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

RUN npm --workspace=packages/shared run build && npm --workspace=apps/web run build

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0

RUN apk add --no-cache curl

COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD sh -c 'curl -fsS http://127.0.0.1:${PORT:-3000}/login || exit 1'

CMD ["sh", "-c", "PORT=${PORT:-3000} HOSTNAME=0.0.0.0 node apps/web/server.js"]

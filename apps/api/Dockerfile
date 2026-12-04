FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache curl

COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --workspace=packages/shared --workspace=apps/api --include-workspace-root || npm install --workspace=packages/shared --workspace=apps/api --include-workspace-root

COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY docs/api ./docs/api

RUN npm --workspace=packages/shared run build && npm --workspace=apps/api run build

WORKDIR /app/apps/api
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'curl -fsS http://127.0.0.1:${PORT:-4000}/health || exit 1'

CMD ["node", "dist/server.js"]

FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Build-time placeholders only. Live credentials are injected at runtime.
ENV APP_MODE=synthetic \
    DATABASE_URL=postgresql://iris_app:build_only@127.0.0.1:5432/iris_demo \
    DIRECT_DATABASE_URL=postgresql://iris_owner:build_only@127.0.0.1:5432/iris_demo
RUN npm run db:generate && npm run build

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/.local /app/.next/cache && chown -R node:node /app/.local /app/.next/cache
USER node
EXPOSE 8790
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "8790"]

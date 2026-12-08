FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.web.json vite.config.ts ./
COPY src ./src
COPY drizzle ./drizzle
COPY docs/02-system-analysis/openapi.yaml ./docs/02-system-analysis/openapi.yaml

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/docs/02-system-analysis/openapi.yaml ./docs/02-system-analysis/openapi.yaml

EXPOSE 3000
CMD ["sh", "-c", "node dist/infrastructure/persistence/migrate.js && node dist/infrastructure/persistence/seed.js && node dist/server.js"]

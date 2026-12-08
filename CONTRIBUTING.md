# Contributing to b2b-invoice-approval-engine

Thank you for contributing to this project. Follow the setup, architecture, and verification guidelines below before you open a pull request.

## Before you begin

Install the following tools on your workstation:

- **Node.js `>= 22.0.0`** and `npm`
- **Docker** and **Docker Compose** (for PostgreSQL 16 and full-stack container builds)
- **Git**

## Set up a local development environment

1. Clone the repository and enter the project directory:

   ```bash
   git clone https://github.com/zallfm/b2b-invoice-approval-engine.git
   cd b2b-invoice-approval-engine
   ```

2. Install dependencies and create your local environment file:

   ```bash
   npm install
   cp .env.example .env
   ```

3. Start the PostgreSQL 16 container on host port `5435`:

   ```bash
   docker compose up -d db
   ```

4. Apply all SQL migrations (`0001_initial.sql` and `0002_mvp_v2.sql`) and load deterministic seed data:

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

5. Confirm that the local build and all 47 unit and integration tests pass:

   ```bash
   npm run typecheck && npm run build && npm test
   ```

## Clean Architecture rules

Every backend change must obey the inward Dependency Rule, enforced automatically by `./tests/unit/architecture.test.ts`:

- **Domain layer (`./src/domain/`):** Contains pure TypeScript financial logic (`money.ts`, `matching-engine.ts`, `approval-router.ts`, `state-machine.ts`, `aging.ts`, `roles.ts`, `errors.ts`, `pdf-fixture.ts`). Files in `./src/domain/` must have **zero** imports outside `./src/domain/`.
- **Application layer (`./src/application/`):** Contains ports (`./src/application/ports/`) and use cases (`./src/application/use-cases/`). Files in `./src/application/` may import only from `./src/domain/` and `./src/application/`. Imports from `fastify`, `pg`, `drizzle-orm`, `zod`, `yaml`, `node:*`, `infrastructure/`, or `interfaces/` fail the architecture test.
- **Infrastructure and HTTP interfaces (`./src/infrastructure/`, `./src/interfaces/http/`):** Implement ports (`PgTenantUnitOfWork`, `ScryptPasswordHasher`, `HmacJwtService`, `HttpWebhookDispatcher`) and transport routing. Wire adapters and use cases exclusively in `./src/container.ts`.

## Coding and documentation standards

- **Monetary precision:** Represent all money as integer `BIGINT` cents and tolerances as integer basis points (`bps`). Never use floating-point arithmetic for currency totals.
- **Database migrations:** Never edit `./drizzle/0001_initial.sql` or already-applied migrations. Add additive, idempotent SQL files under `./drizzle/` so `./src/infrastructure/persistence/migrate.ts` applies them in alphabetical order.
- **Small, focused functions:** Extract cohesive helpers rather than duplicating logic, keep nesting shallow, and handle variants uniformly.
- **OpenAPI synchronization:** When you add or modify any endpoint, request parameter, or schema under `./src/interfaces/http/`, update `./docs/02-system-analysis/openapi.yaml` to match so `/docs` stays accurate.
- **No placeholders:** Do not commit `TODO`, `FIXME`, or stub implementations.

## Verify before opening a pull request

Run the full check suite against a running PostgreSQL 16 database before pushing:

```bash
npm run typecheck && npm run build && npm test
```

Verify the full container stack builds and starts cleanly:

```bash
docker compose down -v && docker compose up --build -d
curl -sf http://localhost:3000/health
```

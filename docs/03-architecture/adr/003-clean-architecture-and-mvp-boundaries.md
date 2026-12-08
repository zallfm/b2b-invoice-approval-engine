# ADR-003: Clean Architecture Boundaries, Dependency Rule & Commercial MVP Trade-offs

- **Status**: Accepted
- **Date**: 2026-12-08
- **Deciders**: Platform Architecture & Backend Engineering

## Context

In v1.0, route handlers and database/HTTP concerns lived closely coupled under `src/api/` and `src/db/`. Expanding into Commercial MVP v2.0—adding 6-role scrypt authentication, vendor master governance, PO & Goods Receipt intake, out-of-order Re-Match, cumulative double-billing checks, binary PDF/image attachments, RFC-4180 ERP batch exports, and HMAC-signed webhooks—requires strict structural boundaries so business rules stay fast to test, framework-agnostic, and free of accidental coupling.

Simultaneously, the platform must preserve single-command deployment (`docker compose up --build`) without introducing unnecessary external infrastructure (such as S3/MinIO, Redis, or external auth providers) in the MVP runtime.

## Decision

We adopt **Clean Architecture (Concentric Dependency Rule)** paired with pragmatic, zero-external-service infrastructure adapters for the v2.0 Commercial MVP:

### 1. Strict Concentric Layering & Dependency Rule
- **`src/domain/` (Innermost Ring — Zero External Imports)**:
  - Pure TypeScript modules (`errors.ts`, `roles.ts`, `money.ts`, `approval-router.ts`, `matching-engine.ts`, `state-machine.ts`, `aging.ts`, `pdf-fixture.ts`).
  - Forbidden from importing any npm dependency or Node built-in module. All domain rules run synchronously in memory in sub-millisecond unit tests.
- **`src/application/` (Use Cases & Ports — Zero Framework/DB Imports)**:
  - Defines clean interfaces in `src/application/ports/` (`TenantUnitOfWork`, repository ports, `PasswordHasher`, `JwtService`, `WebhookDispatcher`).
  - Implements use cases (`auth`, `admin`, `vendor`, `procurement`, `invoice`, `payout`, `audit`) importing **only `src/domain/*` and `src/application/*`**.
  - Forbidden from importing `fastify`, `pg`, `drizzle-orm`, `zod`, `node:*`, `infrastructure/`, or `interfaces/`.
- **`src/infrastructure/` & `src/interfaces/http/` (Outer Rings)**:
  - Infrastructure implements ports (`PgUnitOfWork`, Drizzle repositories, `ScryptPasswordHasher`, `HmacJwtService`, `HttpWebhookDispatcher`).
  - HTTP interfaces (`Fastify` routes, Zod schemas, auth middleware, error handler) translate HTTP/JSON/binary requests into use-case calls.
- **`src/container.ts` (Composition Root)**:
  - Single location instantiating concrete adapters and injecting them into use cases and route registrars.

### 2. `TenantUnitOfWork` Abstraction for Transactional RLS
- Rather than leaking `pg.PoolClient` or Drizzle transaction handles into use cases, `TenantUnitOfWork.withTenant(tenantId, fn)` supplies a `TenantRepositories` bundle bound to an active PostgreSQL transaction where `app.current_tenant_id` is already configured.
- Multi-step operations (idempotent invoice creation + attachment + approval steps + audit log; GRN intake + PO status update; batch CSV export + invoice transitions) execute atomically behind a clean port interface.

### 3. PostgreSQL `BYTEA` Attachment Storage vs. S3/MinIO (MVP Trade-off)
- Invoice PDF/PNG/JPEG attachments (`<= 5 MB`, verified via magic bytes `%PDF-`, PNG `89 50 4E 47`, JPEG `FF D8 FF`) are stored in `invoice_attachments.content_bytea` under the same `FORCE ROW LEVEL SECURITY` and ACID transaction as the invoice itself.
- *Rationale*: Eliminates separate object-storage containers, signed-URL credential management, and orphan-file cleanup races in the single-command MVP while keeping a clean repository port (`AttachmentRepository`) so migrating to S3/GCS later requires replacing only one infrastructure adapter.

### 4. Stdlib `node:crypto` Security (`scrypt` + HMAC-SHA256)
- Password hashing uses Node's built-in `crypto.scryptSync` with per-user random salts and `crypto.timingSafeEqual` verification; JWTs and outbound webhook signatures (`X-Webhook-Signature`) use `node:crypto` HMAC-SHA256.
- *Rationale*: Zero native C++ addon build failures (`bcrypt`) across Alpine Docker images and zero third-party JWT dependency surface.

### 5. Non-Blocking Outbound Webhook Dispatch
- Domain state transitions commit first inside PostgreSQL; `HttpWebhookDispatcher` then dispatches HMAC-signed `POST` notifications asynchronously without blocking API latency or rolling back committed financial state on third-party endpoint downtime, recording outcomes in `webhook_deliveries`.

## Alternatives Considered

1. **Keep Flat Service Architecture (`src/api/` + `src/db/`)**:
   - *Rejected*: Mixing Fastify/Drizzle directly into 7+ new v2.0 workflows leads to monolithic service files, harder unit testing, and leakage of SQL/HTTP concerns into financial rules.
2. **Add MinIO (S3) + Redis BullMQ Containers to Docker Compose**:
   - *Rejected for MVP*: Triples container memory footprint and operational complexity when PostgreSQL `BYTEA` (capped at 5 MB) and non-blocking `fetch` dispatch cleanly satisfy v2.0 requirements behind replaceable application ports.

## Consequences

### Positive
- **Automated architectural enforcement**: Static import tests verify `src/domain/*` has zero external imports and `src/application/*` has zero framework/DB/Node imports.
- **Swappable adapters**: Moving attachment storage to S3 or webhook delivery to a queue worker later touches only `src/infrastructure/` and `src/container.ts`.
- **Single-command reliability**: `docker compose up --build` still launches only 2 containers (`app` + `db`).

### Negative & Mitigations
- **Upfront interface boilerplate**: Defining repository ports and DTOs adds files compared to direct Drizzle calls in routes; mitigated by grouping cohesive ports (`pg-core-repos`, `pg-procurement-repos`, `pg-invoice-repos`) and keeping every function small and single-purpose.
- **Database size under heavy attachment volume**: Storing binaries in `BYTEA` increases PG backup size over time; mitigated by strict 5 MB upload limits and port isolation for future S3 offloading.

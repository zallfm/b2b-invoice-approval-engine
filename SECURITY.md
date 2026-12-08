# Security policy

## Supported versions

The following table lists the release versions of this project that receive security updates:

| Version | Supported |
| :--- | :--- |
| `2.0.x` | Yes |
| `< 2.0.0` | No |

## Report a vulnerability

Do not open public GitHub issues for suspected security vulnerabilities.

To report a vulnerability privately:

1. Open a [GitHub Security Advisory](../../security/advisories/new) in this repository, or email the repository maintainer listed in [package.json](./package.json) with `[SECURITY]` in the subject line.
2. Include the affected endpoint, file path, reproduction steps, and potential impact.
3. Allow up to 72 hours for an initial response and coordination before public disclosure.

## Built-in security controls

This application enforces financial and tenant boundaries across both the Hypertext Transfer Protocol (HTTP) layer and PostgreSQL 16:

- **Multi-tenant Row-Level Security (RLS):** Every request to a protected `/api/v1/*` endpoint validates that the `X-Tenant-ID` Universally Unique Identifier (UUID) header matches the `tenantId` claim inside the signed JSON Web Token (JWT). Database operations execute inside `PgTenantUnitOfWork.runInTenantTx` (`./src/infrastructure/persistence/pg-unit-of-work.ts`), which connects as the non-superuser role `invoice_app` (`NOBYPASSRLS`) and sets transaction-local `app.current_tenant_id`. PostgreSQL enforces `FORCE ROW LEVEL SECURITY` on all 16 tenant-scoped tables.
- **Password hashing and token verification:** User credentials stored in `users.password_hash` use Node.js `scryptSync` with per-user salts and constant-time `timingSafeEqual` verification (`./src/infrastructure/crypto/scrypt-password-hasher.ts`). JWTs use Hash-based Message Authentication Code SHA-256 (HMAC-SHA256) signatures (`./src/infrastructure/crypto/hmac-jwt-service.ts`).
- **Segregation of Duties (SoD):** Pure domain rules (`./src/domain/state-machine.ts`) and use cases block non-finance roles (`TENANT_ADMIN`, `SUBMITTER`, `WAREHOUSE`) from approving, rejecting, escalating, exporting, or marking invoices paid. Sequential approval rules block out-of-order sign-offs.
- **Payload-fingerprinted idempotency:** `POST /api/v1/invoices` hashes the canonical JSON request body with SHA-256 and checks `(tenant_id, idempotency_key)` to prevent duplicate creation on network retries while rejecting payload tampering with `409 Conflict`.
- **Magic-byte attachment validation:** Invoice attachments (`./src/interfaces/http/schemas.ts`) allow only `application/pdf`, `image/png`, and `image/jpeg` payloads up to 5 MiB and verify binary file signatures (`%PDF-`, PNG `89 50 4E 47`, JPEG `FF D8 FF`).
- **Immutable audit trail:** PostgreSQL trigger `prevent_audit_log_mutation()` (`./drizzle/0001_initial.sql`) rejects `UPDATE` and `DELETE` statements on `audit_logs` with `ERRCODE 42501`, and `invoice_app` holds `SELECT` and `INSERT` privileges only.
- **Signed outbound webhooks:** Webhook payloads include an HMAC-SHA256 `X-Webhook-Signature` header computed with the configured endpoint secret (`./src/infrastructure/webhooks/http-webhook-dispatcher.ts`).

## Production hardening checklist

Before you deploy this application beyond local evaluation, complete every item in this list:

1. **Disable demo authentication:** Set `ENABLE_DEMO_AUTH=false` in the runtime environment to disable `POST /api/v1/auth/mock-token`.
2. **Replace the JWT secret:** Set `JWT_SECRET` to a cryptographically random secret of at least 32 bytes (never use the local fallback value from `.env.example`).
3. **Rotate database credentials:** Replace the default `postgres` superuser password and the `invoice_app` role password in PostgreSQL and in `MIGRATION_DATABASE_URL` / `DATABASE_URL`.
4. **Rotate or deactivate seeded demo accounts:** Deactivate or change passwords for all seeded `@acme-mfg.com` and `@globex-logistics.com` accounts (`DemoPass123!`) before exposing the environment to users.
5. **Enforce Transport Layer Security (TLS):** Terminate HTTPS at a reverse proxy or load balancer in front of Fastify and restrict Cross-Origin Resource Sharing (CORS) origins to trusted hostnames.
6. **Protect database migration credentials:** Keep `MIGRATION_DATABASE_URL` restricted to deployment pipelines and grant runtime containers access only via `DATABASE_URL` (`invoice_app`).

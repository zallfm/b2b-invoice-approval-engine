# B2B Invoice Reconciliation and Multi-Level Approval Engine

This repository provides a multi-tenant Business-to-Business (B2B) Accounts Payable (AP) control plane built for backend engineers, full-stack developers, and finance systems teams. When you run the stack, you get a deterministic 3-way reconciliation engine (`Purchase Order` vs. aggregated `Goods Receipt Notes` vs. `Invoice`), a 6-role Segregation of Duties (SoD) approval workflow, RFC-4180 Comma-Separated Values (CSV) Enterprise Resource Planning (ERP) payout batch exports, and PostgreSQL 16 Row-Level Security (RLS).

> **Non-scope:** This system does not perform optical character recognition (OCR) PDF scraping, execute direct Automated Clearing House (ACH) bank transfers, host an external vendor portal, or provide a drag-and-drop workflow builder. See [Product Requirements Document](./docs/01-product-business/prd.md) for the v3.0 roadmap and excluded capabilities.

---

## Positioning and value themes

> **Positioning statement:** Stop over-billing and double-billing at the gate. Reconcile, approve, and batch-pay B2B invoices with database-enforced audit integrity.

1. **Stop leakage and double-billing at the gate:** Synchronous 9-check integer-cent (`BIGINT`) reconciliation tracks cumulative `alreadyInvoicedBySku` quantities, flags duplicate invoices (`DUPLICATE_SUSPECTED`), rejects blocked vendors (`BLOCKED`), and lets warehouse and finance teams promote late-receipt holds with `Re-Match`.
2. **Compress approval-to-payout cycles:** Six-role Role-Based Access Control (RBAC) and SoD routing (`FINANCE_L1 -> FINANCE_L2 -> CFO`), invoice aging alerts (`OVERDUE` and `DUE_SOON`), side-by-side PDF review, 1-click RFC-4180 CSV payout batches (`EXPORTED`), and payment settlement (`PAID`) replace manual email threads and spreadsheet batching.
3. **Cryptographic multi-tenancy and immutable audit trails:** Every protected request matches the `X-Tenant-ID` Universally Unique Identifier (UUID) header against the signed JSON Web Token (JWT) `tenantId` claim, executes inside PostgreSQL `FORCE ROW LEVEL SECURITY` under the non-superuser role `invoice_app`, and records state changes in an append-only `audit_logs` table protected by trigger `ERRCODE 42501`.

For the quantified AS-IS versus TO-BE process flows and 3-year Return on Investment (ROI) model, read the [Business Case](./docs/01-product-business/business-case.md).

---

## Start the stack with Docker Compose

### Before you begin

Verify that your machine has:

- **Docker** and **Docker Compose** installed and running.
- Free local TCP ports **`3000`** (for the web application and Application Programming Interface (API)) and **`5435`** (for PostgreSQL 16).

### Launch steps

1. Clone the repository and open the root directory:

   ```bash
   git clone https://github.com/zallfm/b2b-invoice-approval-engine.git
   cd b2b-invoice-approval-engine
   ```

2. Build and start PostgreSQL 16, run migrations (`0001_initial.sql` and `0002_mvp_v2.sql`), load deterministic seed data, and start Fastify v5:

   ```bash
   docker compose up --build
   ```

3. Confirm that the stack is healthy:

   ```bash
   curl -sf http://localhost:3000/health
   ```

   Confirm that `curl` returns `{"status":"ok","database":"connected"}` and open the following URLs in your browser:

   - **Workbench Single-Page Application (SPA):** `http://localhost:3000`
   - **Interactive OpenAPI 3.1 Swagger UI:** `http://localhost:3000/docs`

> **Production note:** Before deploying beyond local evaluation, follow the hardening steps in [SECURITY.md](./SECURITY.md) (`ENABLE_DEMO_AUTH=false`, strong `JWT_SECRET`, and credential rotation).

---

## Workbench interface and visual overview

The React 19 and Tailwind CSS v4 frontend uses a persistent Workspace Sidebar organized into three navigation groups:

- **`OPERATIONS`:** `Invoices`, `POs & Receiving`, `Vendors`
- **`GOVERNANCE`:** `Audit Trail`
- **`WORKSPACE SETTINGS`:** `Approval Policies`, `Members & Roles`, `Webhooks & ERP`, `Workspaces`

Every tabular screen renders a shared `<DataTable />` component featuring debounced search (keyboard shortcut `/`), facet filters, sortable `ASC`/`DESC` column headers, `5`/`10`/`25`/`50` page-size controls, and a `Compact`/`Comfortable` row density toggle.

![Invoices workbench with workspace sidebar](./docs/assets/invoices-workbench.png)

In **Invoices**, you inspect KPI cards (`Action Required`, `Discrepancy Holds`, `Overdue / Due Soon`, `Ready to Export`), filter by status or aging bucket, export approved invoices into an RFC-4180 CSV batch, and open any row in the split-view detail drawer for side-by-side PDF inspection, `Re-Match`, approval, escalation, rejection, or `Mark Paid` settlement.

![Expandable POs and receiving table with GRN history](./docs/assets/pos-receiving-table.png)

In **POs & Receiving**, expanding any Purchase Order (PO) row reveals SKU-level `Ordered`, `GR Received`, `Invoiced`, and `Remaining Billable` quantities alongside recorded Goods Receipt Notes (GRNs), so warehouse and finance teams coordinate partial shipments without manual reconciliation.

![Multi-tenant workspace settings view](./docs/assets/workspace-settings.png)

In **Workspace Settings**, administrators and the Chief Financial Officer (CFO) tune basis-point (`bps`) matching tolerances, approval dollar thresholds (`L1`, `L1 + L2`, `L1 + L2 + CFO`), tenant members, Hash-based Message Authentication Code (HMAC) webhook endpoints, and isolated workspaces.

![Interactive OpenAPI 3.1 Swagger UI documentation](./docs/assets/swagger-openapi.png)

Swagger UI at `/docs` compiles directly from [openapi.yaml](./docs/02-system-analysis/openapi.yaml) (28 paths, 36 operations in OpenAPI `3.1.0`).

---

## Clean Architecture layers

Backend dependencies point strictly inward, verified automatically by [architecture.test.ts](./tests/unit/architecture.test.ts):

- **Domain layer (`./src/domain/`):** Pure TypeScript modules (`aging.ts`, `approval-router.ts`, `errors.ts`, `matching-engine.ts`, `money.ts`, `pdf-fixture.ts`, `roles.ts`, `state-machine.ts`) with zero external imports.
- **Application layer (`./src/application/`):** Port interfaces (`./src/application/ports/`) and 7 use cases (`./src/application/use-cases/`) importing only from `./src/domain/` and `./src/application/` (zero Fastify, `pg`, Drizzle, Zod, YAML, or `node:*` imports).
- **Infrastructure layer (`./src/infrastructure/`):** PostgreSQL/Drizzle repositories, `PgTenantUnitOfWork`, `ScryptPasswordHasher`, `HmacJwtService`, and `HttpWebhookDispatcher`.
- **Interface layer (`./src/interfaces/http/`):** Fastify v5 route plugins, Zod v3 request schemas, JWT/tenant pre-handler middleware, and error mapping.
- **Composition root (`./src/container.ts`):** Instantiates infrastructure adapters and injects them into application use cases.

```mermaid
flowchart TB
    UI["React 19 + Tailwind v4 Workbench"] -->|"HTTPS + X-Tenant-ID + Bearer JWT"| HTTP["Interfaces: Fastify v5 + Zod v3 (src/interfaces/http)"]
    Docs["Swagger UI (/docs)"] -.->|"Reads OpenAPI 3.1"| Spec["docs/02-system-analysis/openapi.yaml"]
    Root["Composition Root (src/container.ts)"] --> HTTP
    Root --> UC["Application: Ports & 7 Use Cases (src/application)"]
    Root --> Infra["Infrastructure: Drizzle/pg, scrypt, HMAC-JWT, Webhooks (src/infrastructure)"]
    HTTP --> UC
    UC --> Domain["Domain: Pure TS (Match, Aging, Router, State Machine, Money, Roles)"]
    Infra -->|"Implements Ports"| UC
    Infra -->|"withTenantTx + set_config('app.current_tenant_id')"| DB[("PostgreSQL 16 (17 Tables, 16 FORCE RLS, invoice_app)")]
    Infra -.->|"HMAC-SHA256 Signed Events"| Ext["External ERP / Webhook Consumer"]
    DB -->|"BEFORE UPDATE/DELETE Trigger 42501"| Audit[("Append-Only audit_logs")]
```

For full C4 views, Entity-Relationship Diagrams (ERD), sequence flows, and Architecture Decision Records (ADRs), see [C4 Architecture](./docs/03-architecture/c4-architecture.md), [ERD](./docs/02-system-analysis/erd.md), [Sequence Diagrams](./docs/02-system-analysis/sequence-diagrams.md), [ADR-001](./docs/03-architecture/adr/001-database-and-tenancy.md), [ADR-002](./docs/03-architecture/adr/002-idempotency-and-audit-trail.md), and [ADR-003](./docs/03-architecture/adr/003-clean-architecture-and-mvp-boundaries.md).

---

## Role-based access control and segregation of duties

Authenticate with email and password via `POST /api/v1/auth/login` (verified with `scryptSync` and `timingSafeEqual`), or switch roles in local development via `POST /api/v1/auth/mock-token` when `ENABLE_DEMO_AUTH=true`.

| Role | Permitted operations | SoD restrictions | Seeded Acme email | Seeded Globex email |
| :--- | :--- | :--- | :--- | :--- |
| **`TENANT_ADMIN`** | Edit policies (`PUT /api/v1/policies`), manage users and roles, manage vendors and webhooks, create POs, record GRNs, provision workspaces | Blocked from approving, rejecting, escalating, exporting, or marking invoices paid | `admin@acme-mfg.com` | `admin@globex-logistics.com` |
| **`SUBMITTER`** | Submit invoices (`Idempotency-Key`), upload PDF/PNG/JPEG attachments, trigger `Re-Match` | Blocked from approving, rejecting, escalating, exporting, paying invoices, or creating POs | `submitter@acme-mfg.com` | `submitter@globex-logistics.com` |
| **`WAREHOUSE`** | Create POs and record Goods Receipts (GRNs) | Blocked from invoice decisions, vendor management, and user admin | `warehouse@acme-mfg.com` | `warehouse@globex-logistics.com` |
| **`FINANCE_L1`** | Create POs, manage vendors, approve `< $5,000` (L1), escalate or reject holds, trigger `Re-Match`, export RFC-4180 CSV batches (`APPROVED -> EXPORTED`) | Blocked from L2/CFO approvals and `Mark Paid` | `finance_l1@acme-mfg.com` | `finance_l1@globex-logistics.com` |
| **`FINANCE_L2`** | Create POs, manage vendors, approve `$5,000–$25,000` (L2) and escalations, escalate or reject holds, trigger `Re-Match`, export CSV, mark `EXPORTED -> PAID` | Blocked from out-of-order L1/CFO steps and policy editing | `finance_l2@acme-mfg.com` | `finance_l2@globex-logistics.com` |
| **`CFO`** | Create POs, record GRNs, edit tolerances and thresholds (`PUT /api/v1/policies`), manage vendors and webhooks, approve `> $25,000` (L3) and escalations, reject holds, trigger `Re-Match`, export CSV, mark `PAID` | Blocked from acting out of sequence on pending L1/L2 steps | `cfo@acme-mfg.com` | `cfo@globex-logistics.com` |

- **Seeded password for all demo accounts:** `DemoPass123!`
- **Seeded tenant UUIDs:** Acme Manufacturing Corp (`11111111-1111-4111-8111-111111111111`, slug `acme-mfg`) and Globex Logistics Group (`22222222-2222-4222-8222-222222222222`, slug `globex-logistics`).

---

## Feature matrix

| Capability | Control summary | Code files | Tests |
| :--- | :--- | :--- | :--- |
| **Multi-tenant RLS** | `X-Tenant-ID` matches JWT `tenantId`; 16 tenant tables enforce `FORCE ROW LEVEL SECURITY` via `invoice_app` | [auth-middleware.ts](./src/interfaces/http/auth-middleware.ts), [pg-unit-of-work.ts](./src/infrastructure/persistence/pg-unit-of-work.ts), [0001_initial.sql](./drizzle/0001_initial.sql), [0002_mvp_v2.sql](./drizzle/0002_mvp_v2.sql) | [api.test.ts](./tests/integration/api.test.ts) |
| **Clean Architecture** | Pure domain, framework-free use cases, single composition root | [container.ts](./src/container.ts), [ports](./src/application/ports/repositories.ts), [use-cases](./src/application/use-cases/invoice.use-case.ts) | [architecture.test.ts](./tests/unit/architecture.test.ts), [use-cases.test.ts](./tests/unit/use-cases.test.ts) |
| **9-check 3-way match** | Integer-cent `BIGINT` & `bps` checks including `OVER_INVOICED_CUMULATIVE`, `DUPLICATE_SUSPECTED`, and `Re-Match` | [matching-engine.ts](./src/domain/matching-engine.ts), [money.ts](./src/domain/money.ts), [procurement.use-case.ts](./src/application/use-cases/procurement.use-case.ts) | [matching-engine.test.ts](./tests/unit/matching-engine.test.ts), [api.test.ts](./tests/integration/api.test.ts) |
| **Approval routing & SoD** | `< $5k` L1, `$5k–$25k` L1+L2, `> $25k` L1+L2+CFO; `APPROVED -> EXPORTED -> PAID`; `409` on invalid transitions | [approval-router.ts](./src/domain/approval-router.ts), [state-machine.ts](./src/domain/state-machine.ts) | [approval-router.test.ts](./tests/unit/approval-router.test.ts), [state-machine.test.ts](./tests/unit/state-machine.test.ts) |
| **Vendor Master & PDFs** | `ACTIVE`/`BLOCKED` vendor gating; magic-byte validated (`%PDF-`/PNG/JPEG `<= 5 MiB`) attachments | [vendor.use-case.ts](./src/application/use-cases/vendor.use-case.ts), [schemas.ts](./src/interfaces/http/schemas.ts), [pdf-fixture.ts](./src/domain/pdf-fixture.ts) | [api.test.ts](./tests/integration/api.test.ts) |
| **Idempotency & audit trail** | SHA-256 `Idempotency-Key` (`201` replay / `409` conflict); trigger `42501` immutable `audit_logs`; JSON/CSV audit export | [invoice.use-case.ts](./src/application/use-cases/invoice.use-case.ts), [audit.use-case.ts](./src/application/use-cases/audit.use-case.ts) | [api.test.ts](./tests/integration/api.test.ts) |
| **Payouts, aging & webhooks** | RFC-4180 CSV payout batches, `Mark Paid`, `OVERDUE`/`DUE_SOON` aging, HMAC-SHA256 webhooks | [payout.use-case.ts](./src/application/use-cases/payout.use-case.ts), [aging.ts](./src/domain/aging.ts), [http-webhook-dispatcher.ts](./src/infrastructure/webhooks/http-webhook-dispatcher.ts) | [aging.test.ts](./tests/unit/aging.test.ts), [api.test.ts](./tests/integration/api.test.ts) |

---

## API quick reference

All protected endpoints require both headers below:

```http
Authorization: Bearer BEARER_TOKEN
X-Tenant-ID: TENANT_UUID
```

- `BEARER_TOKEN`: HS256 JWT returned by `POST /api/v1/auth/login` or `POST /api/v1/auth/mock-token`.
- `TENANT_UUID`: Workspace UUID matching the `tenantId` claim inside `BEARER_TOKEN`.

| Group | Endpoints |
| :--- | :--- |
| **Public and auth** | `GET /health`, `GET /api/v1/tenants`, `POST /api/v1/tenants`, `POST /api/v1/auth/login`, `POST /api/v1/auth/mock-token`, `GET /api/v1/auth/me` |
| **Admin and policies** | `GET /api/v1/policies`, `PUT /api/v1/policies`, `GET /api/v1/users`, `POST /api/v1/users`, `PATCH /api/v1/users/:id` |
| **Vendors and procurement** | `GET /api/v1/vendors`, `POST /api/v1/vendors`, `PATCH /api/v1/vendors/:id`, `GET /api/v1/purchase-orders`, `POST /api/v1/purchase-orders`, `GET /api/v1/purchase-orders/:id`, `POST /api/v1/purchase-orders/:id/goods-receipts` |
| **Invoices and attachments** | `GET /api/v1/invoices`, `POST /api/v1/invoices` (requires `Idempotency-Key: IDEMPOTENCY_KEY`), `GET /api/v1/invoices/:id`, `POST /api/v1/invoices/:id/attachment`, `GET /api/v1/invoices/:id/attachment` |
| **Decisions and payouts** | `POST /api/v1/invoices/:id/rematch`, `POST /api/v1/invoices/:id/approve`, `POST /api/v1/invoices/:id/reject`, `POST /api/v1/invoices/:id/escalate`, `POST /api/v1/invoices/export`, `GET /api/v1/payment-batches`, `POST /api/v1/invoices/:id/mark-paid` |
| **Audit and webhooks** | `GET /api/v1/invoices/:id/audit-logs`, `GET /api/v1/audit-logs`, `GET /api/v1/webhooks`, `POST /api/v1/webhooks`, `DELETE /api/v1/webhooks/:id`, `GET /api/v1/webhooks/deliveries` |

---

## Run tests and local development

### Before you begin

Install **Node.js `>= 22.0.0`** and start the PostgreSQL 16 service if you run integration tests locally.

### Verification steps

1. Start PostgreSQL 16 and install dependencies:

   ```bash
   docker compose up -d db
   npm install
   cp .env.example .env
   ```

2. Apply migrations and seed both demo workspaces:

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

3. Run static typechecks, build both the Fastify API and Vite SPA, and execute all 47 unit and integration tests:

   ```bash
   npm run typecheck && npm run build && npm test
   ```

   Confirm that Vitest reports all 7 test files and 47 tests passing with zero failures.

---

## Contributing, security, and license

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.
- Review [SECURITY.md](./SECURITY.md) for vulnerability reporting and production hardening requirements.
- Track release history in [CHANGELOG.md](./CHANGELOG.md).
- Released under the [MIT License](./LICENSE).

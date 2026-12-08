# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- PRD v3.0 planned roadmap items: Delegation of Authority (out-of-office backup approvers), Service Level Agreement (SLA) escalation timers, inline invoice discussion threads, bulk L1 approvals, and credit notes.

## [2.0.0] - 2026-12-08

### Added

- **Clean Architecture backend:** Separated domain logic (`src/domain/` with zero external dependencies), application ports and use cases (`src/application/` with zero framework, database, or Node imports), infrastructure adapters (`src/infrastructure/`), HTTP transport (`src/interfaces/http/`), and composition root (`src/container.ts`).
- **Database schema v2 (`drizzle/0002_mvp_v2.sql`):** Added `users`, `vendors`, `invoice_attachments`, `payment_batches`, `webhooks`, and `webhook_deliveries` tables with `FORCE ROW LEVEL SECURITY`, bringing the schema to 17 total tables (16 tenant-scoped RLS tables).
- **Real authentication and 6-role RBAC:** Added `POST /api/v1/auth/login` (`scryptSync` + `timingSafeEqual`), `GET /api/v1/auth/me`, workspace provisioning (`POST /api/v1/tenants`), `ENABLE_DEMO_AUTH` toggle for mock tokens, and roles `TENANT_ADMIN`, `SUBMITTER`, `WAREHOUSE`, `FINANCE_L1`, `FINANCE_L2`, and `CFO`.
- **Admin Console APIs:** Added `GET/POST/PATCH /api/v1/users` with self-deactivation and self-demotion guards, plus `GET/POST/DELETE /api/v1/webhooks` and `GET /api/v1/webhooks/deliveries`.
- **PO, GRN, and out-of-order `Re-Match`:** Added `POST /api/v1/purchase-orders`, `POST /api/v1/purchase-orders/:id/goods-receipts`, and `POST /api/v1/invoices/:id/rematch` to promote `DISCREPANCY_HOLD` invoices once warehouse Goods Receipt Notes arrive.
- **Cumulative anti-double-billing and duplicate checks:** Added `OVER_INVOICED_CUMULATIVE` tracking (`alreadyInvoicedBySku` and `remainingInvoicableQty`) and `DUPLICATE_SUSPECTED` cross-invoice detection in `src/domain/matching-engine.ts`.
- **Vendor Master:** Added `GET/POST/PATCH /api/v1/vendors` with `ACTIVE` and `BLOCKED` enforcement on POs and invoices.
- **Magic-byte PDF and image attachments:** Added `POST/GET /api/v1/invoices/:id/attachment` validating `%PDF-`, PNG, and JPEG headers up to 5 MiB, plus generated PDF fixtures for seeded invoices.
- **ERP CSV payout batches and settlement:** Added `POST /api/v1/invoices/export` (RFC-4180 CSV batch transitioning `APPROVED -> EXPORTED`), `GET /api/v1/payment-batches`, `POST /api/v1/invoices/:id/mark-paid` (`EXPORTED -> PAID`), and non-blocking HMAC-SHA256 webhook delivery.
- **Aging, search, pagination, and Global Audit Explorer:** Added `OVERDUE`, `DUE_SOON`, `ON_TRACK`, and `SETTLED` aging buckets, `q`, `overdueOnly`, `sortBy` (including `vendorName` and `status`), `sortDir`, `page`/`pageSize`, and `GET /api/v1/audit-logs?format=json|csv`.
- **Workspace Sidebar UI and reusable `DataTable`:** Refactored the React 19 + Tailwind CSS v4 frontend into a Workspace Sidebar shell with `Invoices`, `POs & Receiving` (expandable rows), `Vendors`, `Audit Trail`, `Approval Policies`, `Members & Roles`, `Webhooks & ERP`, and `Workspaces` views, plus side-by-side attachment preview.
- **Automated architecture and domain tests:** Expanded Vitest coverage to 47 tests across 7 unit and integration files (`tests/unit/architecture.test.ts`, `aging.test.ts`, `use-cases.test.ts`, plus expanded `state-machine.test.ts`, `matching-engine.test.ts`, and `api.test.ts`).
- **Open-source governance files:** Added `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, and `.github` issue and pull request templates.

### Changed

- Updated `package.json` scripts (`db:migrate`, `db:seed`, `start`) to target `src/infrastructure/persistence/*` and bumped package version to `2.0.0`.
- Updated `docs/02-system-analysis/openapi.yaml` to 28 paths and 36 operations in OpenAPI `3.1.0`, and updated architecture diagrams (`docs/03-architecture/c4-architecture.md`, `docs/03-architecture/adr/003-clean-architecture-and-mvp-boundaries.md`).

### Removed

- Removed legacy `src/api/` and `src/db/` modules after migrating all logic into Clean Architecture layers.

### Security

- Enforced `FORCE ROW LEVEL SECURITY` on all 6 v2 tables and added `audit_logs` entity types with trigger `ERRCODE 42501` immutability preserved.

## [1.0.0] - 2026-12-08

### Added

- Initial multi-tenant B2B invoice 3-way reconciliation engine (`PO` vs. aggregated `GRN` vs. `Invoice`) using integer `BIGINT` cents and basis-point (`bps`) tolerances.
- PostgreSQL 16 schema (`drizzle/0001_initial.sql`) with 11 tables, `FORCE ROW LEVEL SECURITY` via non-superuser role `invoice_app`, composite tenant foreign keys, SHA-256 idempotency keys, and `ERRCODE 42501` append-only `audit_logs`.
- Fastify v5 + Zod v3 REST API, OpenAPI 3.1 Swagger UI at `/docs`, React 19 + Vite 6 + Tailwind CSS v4 workbench, and Docker Compose single-command deployment.

# ADR-002: Payload-Fingerprinted Idempotency & Append-Only Audit Trail

- **Status**: Accepted (Updated for v2.0 Commercial MVP)
- **Date**: 2026-12-08
- **Deciders**: Platform Architecture & Backend Engineering

## Context

B2B invoice ingestion (`POST /api/v1/invoices`) triggers critical state changes: storing invoice headers/lines and binary attachments, running 9 deterministic 3-way and cumulative checks, creating approval chains, and emitting audit/webhook events. Client retries or network timeouts must never double-bill a Purchase Order, nor silently return a cached `201` if a caller reuses an `Idempotency-Key` with an altered payload.

Furthermore, v2.0 expands compliance scope from invoice/policy actions to full procure-to-pay governance across **6 RBAC roles** (`TENANT_ADMIN`, `SUBMITTER`, `WAREHOUSE`, `FINANCE_L1`, `FINANCE_L2`, `CFO`) and **9 auditable entity types** (`INVOICE`, `APPROVAL_STEP`, `POLICY`, `USER`, `VENDOR`, `PURCHASE_ORDER`, `GOODS_RECEIPT`, `PAYMENT_BATCH`, `WEBHOOK`). Auditors require proof that historical records cannot be modified or erased.

## Decision

We implement **transactional SHA-256 payload-fingerprinted idempotency** on `POST /api/v1/invoices` and **two-layer database-enforced immutability** on `audit_logs` across all 9 entity types.

### 1. SHA-256 Payload-Fingerprinted Idempotency (`idempotency_keys`)
- **Required Header**: `POST /api/v1/invoices` requires `Idempotency-Key` (8–128 characters).
- **Composite Primary Key**: `(tenant_id, idempotency_key)` scopes keys strictly per tenant under `FORCE ROW LEVEL SECURITY`.
- **Canonical Request Digest**: Before executing business logic, the use case hashes a deterministic canonical representation (`purchaseOrderId`, `invoiceNumber`, `vendorName`, `currency`, `invoiceDate`, `dueDate`, normalized `lines`, and attachment metadata/digest when supplied) using SHA-256 (`CHAR(64)`).
- **Transactional Lock & Resolution**: Inside `TenantUnitOfWork.withTenant`, `idempotency_keys` is queried with `FOR UPDATE`:
  - **Exact Replay (`request_hash` matches)**: Returns the stored `201` `response_body` with header `Idempotent-Replayed: true` and writes zero duplicate rows.
  - **Payload Mismatch (`request_hash` differs)**: Aborts the transaction and returns `409 Conflict` (`IDEMPOTENCY_KEY_MISMATCH`).
  - **Fresh Key**: Executes matching, attachment persistence, approval routing, and audit logging, then persists the serialized `201` payload into `idempotency_keys` in the **same ACID transaction**.

### 2. Append-Only Immutable Audit Trail (`audit_logs`)
- **Expanded Entity Coverage (v2.0)**: `audit_logs.entity_type` records `INVOICE`, `APPROVAL_STEP`, `POLICY`, `USER`, `VENDOR`, `PURCHASE_ORDER`, `GOODS_RECEIPT`, `PAYMENT_BATCH`, and `WEBHOOK`, enabling both per-invoice audit views (`GET /api/v1/invoices/:id/audit-logs`) and tenant-wide JSON/CSV compliance exports (`GET /api/v1/audit-logs`).
- **Dual-Layer Immutability**:
  1. **PostgreSQL Privilege Restriction**: `invoice_app` receives only `SELECT, INSERT ON audit_logs` and `USAGE, SELECT ON SEQUENCE audit_logs_id_seq`. `UPDATE` and `DELETE` are withheld.
  2. **Trigger Guard (`prevent_audit_log_mutation()`)**: A `BEFORE UPDATE OR DELETE` trigger on `audit_logs` raises SQLSTATE `42501` (`insufficient_privilege`), blocking mutations even from privileged maintenance connections.

## Alternatives Considered

1. **Redis Idempotency Cache without Payload Fingerprinting**:
   - *Rejected*: Introduces a separate stateful datastore outside PostgreSQL's ACID boundary, risking dual-write inconsistency and failing to detect modified retry payloads.
2. **Application-Only Audit Trail Enforcement**:
   - *Rejected*: ORM-level conventions do not protect financial history from direct SQL mutations or compromised credentials; trigger `ERRCODE 42501` provides verifiable database-level enforcement.

## Consequences

### Positive
- **Atomic consistency**: Invoices, attachments, approval steps, audit logs, and idempotency cache entries commit or roll back together.
- **Tamper-evident full P2P ledger**: Every user provisioning, vendor block/unblock, GRN intake, re-match, approval, CSV batch export, and payout settlement is permanently recorded.
- **Compliance export ready**: `GET /api/v1/audit-logs?format=csv` serves auditable history directly from the immutable table.

### Negative & Mitigations
- **Monotonic storage growth**: `idempotency_keys` and `audit_logs` grow append-only over time. In production beyond MVP, expired `idempotency_keys` (>30 days) can be purged by scheduled maintenance, while `audit_logs` can be range-partitioned by `created_at` without modifying application code.

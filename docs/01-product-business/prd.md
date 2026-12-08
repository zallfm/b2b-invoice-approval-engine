# Product Requirements Document (PRD): B2B Invoice Reconciliation & Multi-Level Approval Engine (v2.0 & v3.0 Roadmap)

## 1. Product Positioning (April Dunford — Obviously Awesome)

### 10-Row Positioning Canvas

| Component | Definition |
| :--- | :--- |
| **1. Competitive Alternatives** | 1. Spreadsheets + email/Slack approval threads ("do nothing" status quo)<br>2. Heavy legacy ERP AP modules (slow UI, multi-month SI rollout, expensive per-seat licenses)<br>3. Generic workflow/form builders lacking 3-way cumulative math, SoD, or ERP batch settlement |
| **2. Unique Attributes** | 1. Clean Architecture core (`src/domain/` 0 external deps, `src/application/` 0 framework/DB imports) backed by PostgreSQL 16 `FORCE ROW LEVEL SECURITY` across 16 tenant-scoped tables<br>2. 9-check synchronous `BIGINT`-cent 3-way match including `OVER_INVOICED_CUMULATIVE`, `DUPLICATE_SUSPECTED`, Vendor Master `BLOCKED` gating, and out-of-order `Re-Match`<br>3. Real `scryptSync` auth across 6 RBAC/SoD roles, SHA-256 idempotency, magic-byte-verified PDF side-by-side viewer, RFC-4180 CSV payout batches, HMAC-signed webhooks, and `ERRCODE 42501` immutable `audit_logs` |
| **3. Value Themes** | 1. **Stop Leakage & Double-Billing at the Gate:** Catch short-ships, blocked vendors, price creep, and cumulative split-invoice over-billing synchronously—then promote late-GRN holds cleanly with `Re-Match`.<br>2. **Compress Approval-to-Payout from 11 Days to < 2 Days:** 6-role SoD workbench with aging alerts, side-by-side PDF review, 1-click ERP CSV batch export, and payment settlement tracking.<br>3. **Audit-Proof Multi-Tenant Integrity:** Database-enforced RLS, immutable `audit_logs` exportable in JSON/CSV, and zero-trust tenant scoping. |
| **4. Best-Fit Customers** | Mid-market B2B distributors, manufacturers, and multi-entity wholesalers (100–500 employees, 500–5,000 PO-backed invoices/month) operating 2+ subsidiaries or business units who have outgrown email/spreadsheets but reject 9-month ERP AP overhauls. |
| **5. Market Category** | **Multi-Tenant B2B AP Control Plane** (Subcategory of Accounts Payable & Spend Governance Software). |
| **6. Relevant Trends** | Multi-entity M&A consolidation, tighter SOC/SOX internal control scrutiny on B2B payables, and API/webhook-first composable ERP architectures replacing monolithic suites. |
| **7. Positioning Statement** | For multi-entity mid-market finance teams buried in manual PO/GRN spreadsheets, **b2b-invoice-approval-engine** is the **Multi-Tenant B2B AP Control Plane** that reconciles POs, Goods Receipts, cumulative invoices, and source PDFs—then drives SoD approvals to ERP CSV settlement—without a 9-month ERP overhaul. |
| **8. Key Proof Points** | - 9 deterministic match checks in `BIGINT` cents preventing cumulative & duplicate over-billing<br>- Direct SQL `UPDATE`/`DELETE` on `audit_logs` blocked by PostgreSQL `ERRCODE 42501`<br>- Unscoped `invoice_app` queries without `app.current_tenant_id` return `0` rows across all 16 RLS tables<br>- Full Clean Architecture unit + integration + Docker stack runnable in 1 command (`http://localhost:3000` & `/docs`) |
| **9. Sales Narrative** | **Problem:** Manual AP leaks 0.25%+ to duplicates, split-delivery over-billing, and late-GRN confusion while taking 11 days to pay.<br>**Old Way:** Email PDFs + spreadsheets (zero controls) or legacy ERP modules (high cost, hated UI).<br>**New Way:** Gate every vendor, PO, GRN, PDF, and invoice through a Clean Architecture control plane from intake to `PAID` settlement.<br>**Our Solution:** Ship a 5-tab commercial AP workbench + OpenAPI 3.1 + HMAC webhook engine in days.<br>**Proof:** 2.1-month steady-state payback and 589.6% 3-year ROI on a 1,500-invoice/month baseline. |
| **10. External Messaging** | **"Stop over-billing and double-billing at the gate. Reconcile, approve, and batch-pay B2B invoices with database-enforced audit integrity."** |

### Positioning Self-Assessment (Obviously Awesome Rubric)

- **Current Score: 9 / 10 (Exceptional — Commercial MVP Complete)**
  - **Passed:** Every unique attribute passes the "only we" architectural test (`FORCE RLS`, `42501` trigger, `BIGINT` cumulative 3-way match, out-of-order `Re-Match`, `scryptSync` + 6-role SoD, RFC-4180 CSV payout batches, HMAC webhooks); value themes map directly to financial outcomes; best-fit target is actionable prior to outreach; market subcategory avoids new-category education tax.
  - **Gap to 10 / 10:** Incorporate 3+ live customer case studies measuring 90-day post-deployment discrepancy capture rates and cycle-time compression.

---

## 2. Release Scope & Explicit Boundaries (v2.0 MVP, v3.0 Roadmap, Tier 3 Deferred)

**The One Thing:** *Reconcile PO, Goods Receipt, cumulative billing, and source PDF in <= 3 clicks per role—from intake to `PAID` ERP settlement—with zero illegal state transitions.*

### Release Tiers Overview

| Tier | Scope | Status |
| :--- | :--- | :--- |
| **PRD v2.0 (Tier 1)** | Commercial MVP: Clean Architecture refactor + 8 full-stack capabilities (Admin Console, Real Auth & 6-Role RBAC/SoD, PO/GRN + `Re-Match`, Cumulative Anti-Double-Billing & Duplicate Warning, Vendor Master, Magic-Byte PDF/Image Side-by-Side Viewer, ERP CSV Batch Export + `Mark Paid` + HMAC Webhooks, Aging/Search/Pagination/Global Audit Explorer) | **Shipped (Live in v2.0)** |
| **PRD v3.0 (Tier 2)** | Operational Scale: Delegation of Authority (Out-of-Office backup approvers with *"on behalf of"* audit stamp), SLA Timers & Email/Slack Escalation Alerts, Inline Invoice Discussion Threads, Bulk L1 Approval & Credit Notes | **Planned Roadmap (v3.0)** |
| **Tier 3 (Deferred / Out of Scope)** | Steve Jobs Explicit "No List": AI/LLM OCR PDF scraping, Direct Bank/ACH Payment Rails, Vendor Self-Service Portal, Visual Drag-and-Drop Workflow Builder (plus floating-point currency & admin soft-bypass permanently banned) | **Explicitly Excluded** |

### Tier 3 Explicit "No List" Rationale

| Excluded Capability | Why We Said "No" |
| :--- | :--- |
| **AI/LLM OCR PDF Scraping** | Probabilistic OCR guesses introduce silent numerical errors into financial controls. Structured API/line submission + side-by-side human visual PDF inspection guarantees deterministic `BIGINT` cent verification. |
| **Direct Bank / ACH Payment Rails** | Moving funds directly multiplies regulatory scope (NACHA/KYC/PCI/banking integrations). RFC-4180 CSV Payment Batches (`EXPORTED`) + `Mark Paid` (`PAID`) cleanly bridge into existing corporate treasury rails. |
| **Vendor Self-Service Portal** | External supplier onboarding, password resets, and support tickets double product surface area without improving internal AP control. Outbound HMAC webhooks notify external systems cleanly. |
| **Visual Drag-and-Drop Workflow Builder** | Arbitrary rule trees create un-auditable spaghetti routing. CFO-configured numeric tolerances and 3 delegation tiers (`L1`, `L1+L2`, `L1+L2+CFO`) cover corporate DoA matrices deterministically. |
| **Floating-Point Money & Admin Bypass** | IEEE-754 floats corrupt cent totals; admin force-approve destroys SoD. Both remain permanently prohibited. |

---

## 3. User Personas (6 RBAC Roles)

| Persona / Role | Context & Motivation | Primary Pain Points | Permitted Actions & SoD Boundaries |
| :--- | :--- | :--- | :--- |
| **1. Tenant Administrator (`TENANT_ADMIN`)**<br>*IT / Finance Systems Owner* | Provisions tenant workspaces, manages user accounts/roles, tunes tenant policies, and wires ERP webhook endpoints | Shared admin logins, orphaned accounts, and blind webhook integration failures | Workspace provisioning (`POST /api/v1/tenants`), Policy updates (`PUT /api/v1/policies`), User CRUD (`GET/POST/PATCH /api/v1/users`, guarded against self-deactivation/demotion), Webhooks (`GET/POST/DELETE`, delivery logs). **Cannot** approve, reject, escalate, export, or mark invoices paid (SoD). |
| **2. AP Submitter (`SUBMITTER`)**<br>*AP Intake Specialist* | Submits supplier invoices with PDF/image attachments against open POs | Accidental duplicate submissions, blocked vendors, and guessing remaining billable quantities | Creates POs, submits invoices (`POST /api/v1/invoices` with `Idempotency-Key` & attachment), triggers `Re-Match`, uploads attachments. **Cannot** approve, reject, escalate, export, or mark paid. |
| **3. Warehouse Receiver (`WAREHOUSE`)**<br>*Receiving / Inventory Lead* | Records physical Goods Receipts (GRNs) as shipments arrive at the dock | Invoices arriving before dock receipt gets logged, stalling AP without visibility | Posts Goods Receipts (`POST /api/v1/purchase-orders/:id/goods-receipts`) and views POs/receiving status. **Cannot** submit invoices or approve/reject/escalate/export/pay. |
| **4. Finance Reviewer L1 (`FINANCE_L1`)**<br>*Staff Accountant / AP Lead* | Triages incoming invoices, verifies source PDFs against 3-way match, clears `< $5,000` bills, and batches approved payouts | Manual line checking, overdue bills slipping, and chasing missing GRNs | Approves L1 step, rejects/escalates, triggers `Re-Match`, exports approved CSV batches (`APPROVED -> EXPORTED`), manages Vendor Master (`POST/PATCH /api/v1/vendors`). **Cannot** approve L2/CFO steps or `Mark Paid`. |
| **5. Finance Controller (`FINANCE_L2`)**<br>*Regional / Corporate Controller* | Reviews `$5,000–$25,000` spend, resolves escalated holds, and confirms bank settlement | Reviewing invoices before L1 vetting; stale payment status after ERP batch upload | Approves L2 step, rejects/escalates, manages Vendors, exports CSV batches, executes `Mark Paid` (`EXPORTED -> PAID` with `paymentReference`). **Cannot** act out of sequence before L1. |
| **6. Chief Financial Officer (`CFO`)**<br>*Executive Financial Decision-Maker* | Owns tolerances, approval thresholds, `> $25,000` sign-offs, settlement oversight, and audit readiness | Tolerance drift, slow executive approvals, and fragmented audit trails | Updates tenant policy (`PUT /api/v1/policies`), approves L3/escalated invoices, rejects, exports CSV, executes `Mark Paid`, manages Vendors, exports global audit logs. **Cannot** bypass L1/L2 on standard chains. |

---

## 4. MoSCoW Prioritization (v2.0 MVP & v3.0 Roadmap)

| Release | Priority | Requirement | Rationale |
| :--- | :--- | :--- | :--- |
| **v2.0** | **Must Have** | Clean Architecture layers (`src/domain/` 0 deps; `src/application/` 0 framework/DB deps; `src/container.ts`) | Keeps core financial math and SoD testable and framework-independent |
| **v2.0** | **Must Have** | Multi-tenant RLS (`FORCE ROW LEVEL SECURITY` on 16 tenant tables via `invoice_app`) + `X-Tenant-ID` / JWT verification | Cryptographic & DB-level tenant isolation |
| **v2.0** | **Must Have** | Real `scryptSync` + `timingSafeEqual` Auth (`POST /api/v1/auth/login`, `/me`) & 6-role RBAC/SoD + `ENABLE_DEMO_AUTH` | Production authentication with toggleable demo switcher |
| **v2.0** | **Must Have** | 9-check 3-way match (`OVER_INVOICED_CUMULATIVE`, `DUPLICATE_SUSPECTED`, 7 core checks) + PO/GRN intake + `Re-Match` | Eliminates split-delivery double-billing and unblocks late-GRN holds |
| **v2.0** | **Must Have** | Vendor Master (`ACTIVE` / `BLOCKED` gate), Magic-byte PDF/PNG/JPEG attachment upload & side-by-side viewer | Prevents payouts to blocked vendors and preserves source document evidence |
| **v2.0** | **Must Have** | ERP RFC-4180 CSV batch export (`APPROVED -> EXPORTED`), `Mark Paid` (`EXPORTED -> PAID`), HMAC-SHA256 webhooks | Closes the loop from approval to treasury settlement and ERP sync |
| **v2.0** | **Must Have** | Aging (`OVERDUE`, `DUE_SOON`, `ON_TRACK`, `SETTLED`), search (`q`), sort, pagination, Global Audit Explorer (`JSON`/`CSV`), `ERRCODE 42501` | Operational triage at scale and instant external audit exports |
| **v2.0** | **Must Have** | Admin Console (Policy Editor, User CRUD with self-protection guard, Webhooks + Delivery Logs, Create Workspace) | Self-contained multi-tenant administration |
| **v3.0** | **Should Have** | Delegation of Authority (Out-of-Office backup approvers with *"on behalf of"* audit stamp) | Prevents approval stalls during approver PTO without breaking SoD |
| **v3.0** | **Should Have** | SLA Timers & Email/Slack Escalation Alerts | Proactively surfaces aging `PENDING_APPROVAL` and `DISCREPANCY_HOLD` items |
| **v3.0** | **Could Have** | Inline Invoice Discussion Threads, Bulk L1 Approval & Credit Notes | High-volume productivity accelerators for large AP teams |
| **Tier 3** | **Won't Have** | AI/LLM OCR PDF scraping, Direct Bank/ACH Rails, Vendor Self-Service Portal, Visual Workflow Builder | Excluded to preserve determinism, low compliance surface, and simplicity |

---

## 5. User Stories & Acceptance Criteria (Gherkin)

### Core Controls (Multi-Tenancy, Idempotency, State Machine, Audit Immutability)

```gherkin
Feature: Core Multi-Tenancy, Idempotency, and Audit Controls
  Scenario: Cross-tenant isolation via API and PostgreSQL FORCE RLS
    Given an invoice exists under Tenant A ("11111111-1111-4111-8111-111111111111")
    When Tenant B ("22222222-2222-4222-8222-222222222222") requests GET /api/v1/invoices/:id
    Then the API responds with HTTP 404 Not Found
    And an unscoped SQL query by "invoice_app" without "app.current_tenant_id" returns 0 rows across all 16 RLS tables

  Scenario: Strict SHA-256 payload-fingerprinted idempotency on POST /api/v1/invoices
    Given a SUBMITTER created an invoice using "Idempotency-Key: key-123"
    When the SUBMITTER replays the exact same JSON body with "Idempotency-Key: key-123"
    Then the API returns HTTP 201 Created with header "Idempotent-Replayed: true" and no duplicate DB row
    When the SUBMITTER sends a modified payload with "Idempotency-Key: key-123"
    Then the API returns HTTP 409 Conflict

  Scenario: Append-only audit_logs immutability
    Given an audit record exists in "audit_logs"
    When any SQL session executes UPDATE or DELETE on "audit_logs"
    Then PostgreSQL aborts with ERRCODE 42501
```

### Capability 1: Admin Console (Policies, User CRUD, Webhooks, Workspace Provisioning)

```gherkin
Feature: Admin Console & Tenant Governance
  Scenario: Tenant provisioning creates workspace, default policy, and initial admin
    When a request posts slug, name, adminEmail, adminName, and adminPassword to POST /api/v1/tenants
    Then the API creates the tenant, default tenant_policies row, and scrypt-hashed TENANT_ADMIN user

  Scenario: Self-deactivation and self-demotion protection
    Given a TENANT_ADMIN is authenticated as user U1
    When U1 calls PATCH /api/v1/users/U1 setting isActive=false or role="SUBMITTER"
    Then the API rejects the mutation with HTTP 400 or 409 to prevent tenant lockout

  Scenario: Only CFO or TENANT_ADMIN can update tenant tolerances and approval brackets
    Given a user with role "FINANCE_L1" or "FINANCE_L2"
    When the user calls PUT /api/v1/policies
    Then the API responds with HTTP 403 Forbidden
    When a "CFO" or "TENANT_ADMIN" calls PUT /api/v1/policies with l2MaxCents > l1MaxCents
    Then the API responds with HTTP 200 OK and appends a POLICY audit log entry
```

### Capability 2: Real Authentication & 6-Role RBAC / SoD

```gherkin
Feature: Scrypt Authentication and 6-Role Segregation of Duties
  Scenario: Valid email/password login issues scoped HS256 JWT
    Given a seeded active user with password "DemoPass123!" in Acme Manufacturing Corp
    When the user posts tenantId, email, and password to POST /api/v1/auth/login
    Then the password is verified with scryptSync + timingSafeEqual
    And the API returns a signed JWT containing userId, tenantId, and role

  Scenario: Demo mock-token endpoint respects ENABLE_DEMO_AUTH flag
    Given ENABLE_DEMO_AUTH is "false"
    When a client calls POST /api/v1/auth/mock-token
    Then the API responds with HTTP 403 or 404

  Scenario: Non-approver roles cannot decide or settle invoices
    Given a user authenticated as "SUBMITTER", "WAREHOUSE", or "TENANT_ADMIN"
    When the user calls /approve, /reject, /escalate, /export, or /mark-paid
    Then the API responds with HTTP 403 Forbidden (FORBIDDEN_SOD)
```

### Capability 3: PO & GRN Management + Out-of-Order `Re-Match`

```gherkin
Feature: PO Creation, Warehouse GRN Intake, and Out-of-Order Re-Match
  Scenario: Late Goods Receipt followed by Re-Match promotes DISCREPANCY_HOLD to PENDING_APPROVAL
    Given PO-2026-1004 has 200 ordered units, 150 received units, and INV-ACME-9004 is in "DISCREPANCY_HOLD"
    When a WAREHOUSE user posts a Goods Receipt for the remaining 50 units via POST /api/v1/purchase-orders/:id/goods-receipts
    And a SUBMITTER or FINANCE role triggers POST /api/v1/invoices/:id/rematch (with updated matching lines or matching PO/GR state)
    Then the matching engine re-evaluates against totalReceivedBySku = 200
    And if all checks pass, status transitions from "DISCREPANCY_HOLD" to "PENDING_APPROVAL" with generated approval_steps
```

### Capability 4: Cumulative Multi-Invoice Anti-Double-Billing & Duplicate Detection

```gherkin
Feature: Cumulative Anti-Double-Billing and Cross-Invoice Duplicate Warning
  Scenario: Second invoice exceeding remaining billable quantity triggers OVER_INVOICED_CUMULATIVE
    Given PO-100 has ordered and received 100 units of SKU-A
    And an active non-rejected invoice already billed 60 units of SKU-A (remainingInvoicableQty = 40)
    When a SUBMITTER submits a second invoice for 50 units of SKU-A (60 + 50 > 100)
    Then "matchStatus" is "VARIANCE_DETECTED" and "status" is "DISCREPANCY_HOLD"
    And "matchSummary.discrepancies" contains "OVER_INVOICED_CUMULATIVE"

  Scenario: Matching vendor, totalCents, and invoiceDate triggers DUPLICATE_SUSPECTED
    Given an active non-rejected invoice exists for "Apex Industrial Valves", totalCents 150000, invoiceDate "2026-12-01"
    When a SUBMITTER submits a new invoice number with the same vendor, totalCents, and invoiceDate
    Then "matchSummary.discrepancies" flags "DUPLICATE_SUSPECTED" and routes the invoice to "DISCREPANCY_HOLD"
```

### Capability 5: Vendor Master (`ACTIVE` / `BLOCKED` Gate)

```gherkin
Feature: Vendor Master Governance
  Scenario: Blocked vendor prevents new PO and invoice creation
    Given vendor "Shady Shell Supplies LLC" ("VND-BLK-99") has status "BLOCKED"
    When a user attempts to create a PO or submit an invoice linked to that vendor
    Then the API rejects the request with HTTP 409 or 422 before creating records
```

### Capability 6: Magic-Byte Validated PDF/Image Attachment & Side-by-Side Viewer

```gherkin
Feature: Invoice Attachment Upload and Side-by-Side Viewing
  Scenario: Valid PDF attachment uploads and renders securely
    Given a valid PDF payload starting with magic bytes "%PDF-" under 5 MB
    When uploaded via POST /api/v1/invoices/:id/attachment or inline on POST /api/v1/invoices
    Then the attachment is persisted in "invoice_attachments" and returned with Content-Type "application/pdf" on GET /api/v1/invoices/:id/attachment

  Scenario: Spoofed MIME type fails magic-byte verification
    Given a payload labeled "application/pdf" whose binary header is plain text or an executable
    When uploaded to POST /api/v1/invoices/:id/attachment
    Then the API rejects the upload with HTTP 400 or 422
```

### Capability 7: ERP Payment Batch CSV Export, `Mark Paid` Settlement & HMAC Webhooks

```gherkin
Feature: Payment Batch Export, Settlement, and Outbound Webhooks
  Scenario: Approved invoices export to RFC-4180 CSV and transition to EXPORTED
    Given one or more invoices are in status "APPROVED"
    When FINANCE_L1, FINANCE_L2, or CFO calls POST /api/v1/invoices/export
    Then a "payment_batches" record with valid RFC-4180 CSV is created
    And exported invoices transition from "APPROVED" to "EXPORTED" with "paymentBatchId" set

  Scenario: Finance L2 or CFO settles exported invoice as PAID
    Given an invoice is in status "EXPORTED"
    When FINANCE_L2 or CFO calls POST /api/v1/invoices/:id/mark-paid with paymentReference "ACH-2026-999"
    Then status transitions to "PAID" (terminal) with "paymentReference" and "paidAt" recorded
    And active tenant webhooks receive an HMAC-SHA256 signed event logged in "webhook_deliveries"
```

### Capability 8: Aging, Search, Pagination & Global Audit Explorer

```gherkin
Feature: Aging Triage, Querying, and Global Audit Export
  Scenario: Invoices compute aging buckets and support search, sort, and pagination
    When a user queries GET /api/v1/invoices?q=Acme&overdueOnly=true&sortBy=dueDate&sortDir=asc&page=1&pageSize=10
    Then the API returns matching tenant invoices with "agingBucket" ("OVERDUE", "DUE_SOON", "ON_TRACK", or "SETTLED"), "pagination", and "summary" counts

  Scenario: Global Audit Explorer exports filtered tenant audit trail as JSON or CSV
    When a user calls GET /api/v1/audit-logs?entityType=INVOICE&format=csv
    Then the API returns RFC-4180 CSV rows filtered to the caller's RLS-scoped tenant
```

### Planned PRD v3.0 (Tier 2 Operational Scale) User Stories

```gherkin
Feature: PRD v3.0 Planned Operational Scale Capabilities
  Scenario: Delegation of Authority (Out-of-Office Backup Approver)
    Given FINANCE_L2 user A configures an active Out-of-Office delegation window to FINANCE_L2 user B
    When user B approves an L2 step on user A's behalf
    Then the approval succeeds and "audit_logs" records both actor_id = B and metadata.delegatedFrom = A ("on behalf of")

  Scenario: SLA Timer and Escalation Alert
    Given an invoice remains in "PENDING_APPROVAL" or "DISCREPANCY_HOLD" beyond the tenant SLA hours
    When the SLA sweep runs
    Then an alert is dispatched to Slack/Email and logged without mutating approval state illegally

  Scenario: Inline Invoice Discussion Threads and Bulk L1 / Credit Notes
    Given multiple L1-eligible matched invoices under $5,000
    When FINANCE_L1 posts an inline comment thread or executes a bulk L1 approval batch (or applies a Credit Note against a PO)
    Then each invoice receives its own independent audit log entry and state-machine validation
```

---

## 6. North Star & Operational KPIs

- **North Star Metric:** **Clean Straight-Through Cycle Time (Median Hours from Submission to `PAID`)** — Target: **< 48 hours** (down from 11-day / 264-hour manual baseline).

| KPI | Definition | Target | Source of Truth |
| :--- | :--- | :--- | :--- |
| **1st-Pass 3-Way Match Rate** | % of submitted invoices achieving `MATCHED -> PENDING_APPROVAL` automatically | `>= 80%` | `invoices.match_status` |
| **Cumulative & Duplicate Leakage Catch** | % of over-billed, cumulative double-billed, blocked-vendor, or replayed invoices stopped before payout | `100%` | `invoices.status` + `idempotency_keys` |
| **Out-of-Order `Re-Match` Recovery** | % of late-GRN `DISCREPANCY_HOLD` invoices promoted via `Re-Match` without manual re-entry | `>= 90%` | `audit_logs` (`REMATCH`) |
| **On-Time Settlement Rate** | % of invoices settled (`PAID`) before `dueDate` (`OVERDUE` rate `< 5%`) | `>= 95%` | `invoices.due_date` + `paid_at` |
| **Audit Completeness & RLS Integrity** | % of mutations with immutable `audit_logs` + `0` unscoped `invoice_app` rows | `100%` / `0 rows` | `audit_logs` + Postgres RLS |

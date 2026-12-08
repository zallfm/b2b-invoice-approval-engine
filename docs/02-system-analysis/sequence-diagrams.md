# System Sequence Diagrams (v2.0 Commercial MVP)

This document details the four primary end-to-end flows of the **v2.0 Commercial MVP**, highlighting Clean Architecture layer boundaries (`HTTP Interfaces -> Application Use Cases -> Domain Core -> PostgreSQL RLS UnitOfWork`), real password authentication, cumulative anti-double-billing, out-of-order GRN re-matching, and ERP payout settlement with HMAC-signed webhooks.

## 1. Real Password Authentication & Self-Service Workspace Provisioning

`POST /api/v1/tenants` provisions an isolated organization, and `POST /api/v1/auth/login` verifies `scrypt` password hashes inside a tenant-scoped RLS transaction before issuing an HS256 JWT.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Workspace Admin / User
    participant HTTP as AuthRoutes (Fastify)
    participant UC as AuthUseCase (Application)
    participant Hasher as ScryptPasswordHasher
    participant JWT as HmacJwtService
    participant UoW as PgUnitOfWork (PostgreSQL RLS)

    alt Self-Service Workspace Provisioning
        Admin->>HTTP: POST /api/v1/tenants<br/>{ slug, name, adminEmail, adminName, adminPassword }
        HTTP->>UC: createTenant(input)
        UC->>Hasher: hash(adminPassword)
        Hasher-->>UC: "scryptSalt:derivedKey"
        UC->>UoW: runSystemTx / withTenantTx(newTenantId)
        UoW->>UoW: INSERT INTO tenants + tenant_policies + users (TENANT_ADMIN)
        UoW->>UoW: INSERT INTO audit_logs (USER_CREATED)
        UoW-->>UC: { tenant, adminUser }
        UC-->>HTTP: ProvisionedTenantResponse
        HTTP-->>Admin: 201 Created
    end

    Admin->>HTTP: POST /api/v1/auth/login<br/>{ tenantId, email, password }
    HTTP->>UC: login(tenantId, email, password)
    UC->>UoW: withTenantTx(tenantId)
    UoW->>UoW: set_config('app.current_tenant_id', tenantId, true)
    UoW->>UoW: SELECT * FROM users WHERE email = $1 AND is_active = true
    UoW-->>UC: User record (or null)
    UC->>Hasher: verify(password, user.passwordHash) [timingSafeEqual]
    Hasher-->>UC: true
    UC->>JWT: sign({ sub, email, name, role, tenantId })
    JWT-->>UC: HS256 token
    UC-->>HTTP: { token, user, expiresIn }
    HTTP-->>Admin: 200 OK
```

## 2. Invoice Submission, Cumulative Anti-Double-Billing & Binary Attachment

`POST /api/v1/invoices` enforces idempotency, blocks `BLOCKED` vendors, prevents cumulative over-billing across partial invoices, detects duplicate amounts/dates, and stores magic-byte-verified PDF/PNG/JPEG attachments atomically.

```mermaid
sequenceDiagram
    autonumber
    actor Submitter as AP Submitter (SUBMITTER)
    participant HTTP as InvoiceRoutes (Fastify)
    participant UC as InvoiceUseCase (Application)
    participant Domain as MatchingEngine + ApprovalRouter
    participant UoW as PgUnitOfWork (PostgreSQL RLS)
    participant WH as HttpWebhookDispatcher

    Submitter->>HTTP: POST /api/v1/invoices<br/>Idempotency-Key + optional attachment (base64)
    HTTP->>UC: submitInvoice(actor, idempotencyKey, payload)
    UC->>UC: Compute canonical SHA-256 request_hash
    UC->>UoW: withTenantTx(tenantId)
    UoW->>UoW: SELECT * FROM idempotency_keys FOR UPDATE

    alt Exact Idempotency Replay
        UoW-->>UC: Stored 201 response_body
        UC-->>HTTP: { invoiceDetail, replayed: true }
        HTTP-->>Submitter: 201 Created + Idempotent-Replayed: true
    else Idempotency Key Reused with Different Payload
        UC-->>HTTP: ConflictError (IDEMPOTENCY_KEY_MISMATCH)
        HTTP-->>Submitter: 409 Conflict
    else Fresh Submission
        UoW->>UoW: Load PO, PO lines, aggregated GRs, Vendor, Policy
        UC->>UC: Check Vendor status !== BLOCKED (else 409)
        UC->>UC: Validate attachment MIME & magic bytes (%PDF- / PNG / JPEG <= 5MB)
        UoW->>UoW: Aggregate alreadyInvoicedBySku + active invoice signatures
        UC->>Domain: evaluateThreeWayMatch({ ..., alreadyInvoicedBySku, existingActiveSignatures })
        Domain-->>UC: MatchResult (incl. OVER_INVOICED_CUMULATIVE & DUPLICATE_SUSPECTED)

        alt Zero Discrepancies (MATCHED)
            UC->>Domain: resolveApprovalChain(totalCents, policy)
            UoW->>UoW: INSERT invoice (PENDING_APPROVAL), lines, approval_steps, attachment, audit_logs, idempotency_keys
        else Variance Detected (VARIANCE_DETECTED)
            UoW->>UoW: INSERT invoice (DISCREPANCY_HOLD), lines, attachment, audit_logs, idempotency_keys
        end

        UoW-->>UC: COMMIT -> InvoiceDetail
        UC->>WH: dispatch('invoice.submitted' / 'invoice.discrepancy_hold', payload) [non-blocking]
        UC-->>HTTP: { invoiceDetail, replayed: false }
        HTTP-->>Submitter: 201 Created
    end
```

## 3. Out-of-Order Goods Receipt Intake & Re-Match Promotion

When an invoice arrives before warehouse receiving completes, it lands on `DISCREPANCY_HOLD`. Once the warehouse team records the missing Goods Receipt Note (GRN), clicking **Re-Match** re-evaluates the 3-way match and promotes the invoice cleanly to `PENDING_APPROVAL`.

```mermaid
sequenceDiagram
    autonumber
    actor Warehouse as Warehouse Clerk (WAREHOUSE)
    actor Finance as Finance Reviewer (FINANCE_L1)
    participant HTTP as Procurement & Invoice Routes
    participant UC as ProcurementUseCase / InvoiceUseCase
    participant Domain as MatchingEngine + StateMachine + Router
    participant UoW as PgUnitOfWork (PostgreSQL RLS)

    Note over Warehouse,UoW: Invoice INV-ACME-9004 is on DISCREPANCY_HOLD<br/>(Invoiced 200 units vs GR 150 units on PO-2026-1004)

    Warehouse->>HTTP: POST /api/v1/purchase-orders/:id/goods-receipts<br/>{ receiptNumber: "GR-1004-B", lines: [{ sku, receivedQty: 50 }] }
    HTTP->>UC: recordGoodsReceipt(actor, poId, input)
    UC->>UoW: withTenantTx(tenantId)
    UoW->>UoW: INSERT goods_receipts + goods_receipt_lines
    UoW->>UoW: UPDATE purchase_orders SET status = 'RECEIVED'
    UoW->>UoW: INSERT audit_logs (GOODS_RECEIPT_RECORDED)
    UoW-->>HTTP: 201 Created (Updated PurchaseOrderDetail: 200/200 received)

    Finance->>HTTP: POST /api/v1/invoices/:id/rematch
    HTTP->>UC: rematchInvoice(actor, invoiceId)
    UC->>UoW: withTenantTx(tenantId)
    UC->>Domain: validateInvoiceAction(invoice, actor, 'REMATCH')
    UoW->>UoW: Fetch updated aggregated GRs (200) & alreadyInvoicedBySku
    UC->>Domain: evaluateThreeWayMatch(...)
    Domain-->>UC: { matched: true, discrepancies: [] }
    UC->>Domain: resolveApprovalChain(invoice.totalCents, policy)
    UoW->>UoW: UPDATE invoices SET status='PENDING_APPROVAL', match_status='MATCHED', current_approval_level='FINANCE_L1'
    UoW->>UoW: INSERT approval_steps + audit_logs (INVOICE_REMATCHED)
    UoW-->>HTTP: 200 OK (InvoiceDetail promoted to PENDING_APPROVAL)
```

## 4. Multi-Level Approval, ERP CSV Batch Export & Payment Settlement

After all required approval steps (`FINANCE_L1 -> FINANCE_L2 -> CFO`) complete, Finance exports `APPROVED` invoices into an immutable RFC-4180 CSV `payment_batches` record (`EXPORTED`) and records bank settlement (`PAID`), firing HMAC-SHA256 webhooks at each milestone.

```mermaid
sequenceDiagram
    autonumber
    actor L1 as Finance L1
    actor L2 as Finance L2
    participant HTTP as Invoice & Payout Routes
    participant UC as InvoiceUseCase / PayoutUseCase
    participant Domain as StateMachine
    participant UoW as PgUnitOfWork (PostgreSQL RLS)
    participant WH as HttpWebhookDispatcher
    participant ERP as External ERP Webhook Endpoint

    L1->>HTTP: POST /api/v1/invoices/:id/approve
    HTTP->>UC: approveInvoice(actor=L1, id)
    UC->>Domain: validateInvoiceAction(invoice, L1, 'APPROVE')
    UC->>UoW: Advance step 1 APPROVED; if last step -> status='APPROVED'
    UC->>WH: dispatch('invoice.approved', ...)
    WH->>ERP: POST webhook + X-Webhook-Signature (HMAC-SHA256)
    WH->>UoW: INSERT INTO webhook_deliveries (DELIVERED/FAILED)
    HTTP-->>L1: 200 OK

    L1->>HTTP: POST /api/v1/invoices/export { invoiceIds }
    HTTP->>UC: exportPaymentBatch(actor=L1, invoiceIds)
    UC->>UoW: withTenantTx(tenantId)
    UC->>Domain: validateInvoiceAction(eachInvoice, L1, 'EXPORT')
    UC->>UC: Build RFC-4180 CSV content + totalCents
    UoW->>UoW: INSERT INTO payment_batches (batchNumber, csvContent)
    UoW->>UoW: UPDATE invoices SET status='EXPORTED', payment_batch_id=batch.id
    UoW->>UoW: INSERT audit_logs (PAYMENT_BATCH_EXPORTED)
    UC->>WH: dispatch('invoice.exported', ...)
    HTTP-->>L1: 200 OK (PaymentBatch with downloadable csvContent)

    L2->>HTTP: POST /api/v1/invoices/:id/mark-paid { paymentReference: "ACH-2026-9901" }
    HTTP->>UC: markPaid(actor=L2, id, paymentReference)
    UC->>Domain: validateInvoiceAction(invoice, L2, 'MARK_PAID')
    UC->>UoW: UPDATE invoices SET status='PAID', payment_reference, paid_at
    UoW->>UoW: INSERT audit_logs (INVOICE_PAID)
    UC->>WH: dispatch('invoice.paid', ...)
    HTTP-->>L2: 200 OK (status=PAID, terminal)
```

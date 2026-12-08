# Business Case: B2B Invoice Reconciliation & Multi-Level Approval Engine (v2.0)

## Executive Summary

A mid-market B2B distributor processing **1,500 supplier invoices per month** ($45M annual accounts-payable spend) loses substantial working capital and finance capacity to manual 3-way matching, email approval chasing, cumulative over-billing on split deliveries, manual ERP payment batching, and audit reconstruction. Deploying the **v2.0 Commercial MVP Control Plane** replaces ad-hoc spreadsheets with Vendor Master gating, Warehouse GRN intake, deterministic 9-check 3-way reconciliation (with out-of-order `Re-Match`), strict 6-role Segregation of Duties (SoD), one-click RFC-4180 CSV ERP payment batch export, and payment settlement tracking—delivering a projected **$1,185,000 net 3-year benefit**, **589.6% 3-year ROI**, and a **2.1-month steady-state payback period** (3.1 months including Month-1 deployment ramp).

---

## Quantified Operational Pain Points (AS-IS)

| Pain Area | Operational Failure Mode | Quantified Impact (200-Person Distributor, 1,500 Inv/Mo) |
| :--- | :--- | :--- |
| **Duplicate & Cumulative Over-Billing** | Suppliers re-send PDFs, network retries double-submit invoices, and split-delivery invoices cumulatively exceed received quantities without `alreadyInvoicedBySku` tracking | ~0.15% of $45M spend paid twice or over-billed across partial deliveries = **$67,500/yr** net unrecovered loss |
| **Unreceived Goods & Blocked Vendor Leakage** | Invoices clear PO totals without summing warehouse Goods Receipts (`GRN`), or orders go to suspended/unverified vendors | ~0.10% of $45M spend paid for short-shipped goods or blocked-vendor orders = **$45,000/yr** net leakage |
| **11-Day Approval-to-Payout Cycle** | Email chasing across `SUBMITTER`, `WAREHOUSE`, `FINANCE_L1`, `FINANCE_L2`, and `CFO` plus manual ERP CSV batch re-keying takes 21 min/invoice and 11 calendar days | **$378,000/yr** in manual AP/receiving/approver labor (6,300 hrs/yr @ $60/hr) + missed 2/10 net 30 discounts & late fees (**$48,000/yr**) |
| **Audit Trail, Attachment & SoD Gaps** | Mutable spreadsheets lack source PDF side-by-side retention, allow role/SoD bypasses, and require manual evidence assembly per entity | **320 hrs/yr** (@ $75/hr = **$24,000/yr**) reconstructing audit packs across operating entities |

---

## AS-IS vs. TO-BE Process Flows

### AS-IS: Manual Spreadsheet, Email & Re-Keyed ERP Batch Process (11-Day Cycle)

```mermaid
flowchart TD
    subgraph Submitter["Vendor / Submitter"]
        A1["Receives supplier PDF via email"] --> A2["Keys invoice into spreadsheet & emails AP"]
    end
    subgraph Warehouse["Warehouse & AP (L1)"]
        A2 --> B1["AP emails warehouse for paper/email GRN"]
        B1 --> B2["Checks PO total manually (misses cumulative split-invoice qty)"]
        B2 --> B3{"Matches by eye?"}
        B3 -->|"Missed partial GR, blocked vendor, or duplicate"| B4["Leakage / double-billing risk"]
        B3 -->|"Out-of-order GRN"| B5["Invoice stuck in email limbo until manually re-checked"]
        B3 -->|"Looks ok"| B6["Forwards PDF to L2/CFO by email"]
    end
    subgraph Approvers["L2 / CFO & Treasury"]
        B6 --> C1["Sits in inbox 5-9 days (no aging alert)"]
        C1 --> C2["Replies 'Approved' in email"]
        C2 --> C3["AP manually re-keys approved list into ERP CSV"]
    end
    subgraph Audit["Audit & Close"]
        C3 --> D1["Mutable tracker updated; PDFs scattered in folders"]
        B4 --> D1
        D1 --> D2["320 hrs/yr manual audit reconstruction"]
    end
```

### TO-BE: Clean Architecture v2.0 Control Plane (< 2-Day Cycle)

```mermaid
flowchart TD
    subgraph Intake["Vendors, POs & Warehouse GRN"]
        P1["Admin/Finance verifies ACTIVE Vendor Master"] --> P2["SUBMITTER/L1 creates PO"]
        P2 --> P3["WAREHOUSE posts Goods Receipt (GRN)"]
    end
    subgraph Gate["API Gate, Attachment & 9-Check Match"]
        P3 --> T1["SUBMITTER posts invoice + PDF/Image + Idempotency-Key"]
        T1 --> T2["Verify scrypt/JWT tenantId == X-Tenant-ID & SHA-256 key"]
        T2 --> T3["Run 9-Check Match (incl. OVER_INVOICED_CUMULATIVE & DUPLICATE_SUSPECTED)"]
        T3 -->|"Missing GR / Variance"| M3["Status = DISCREPANCY_HOLD (Direct approval blocked 409)"]
        M3 -->|"Late GRN arrives"| M4["WAREHOUSE posts GRN -> Click Re-Match -> PENDING_APPROVAL"]
        T3 -->|"Clean match"| M5["Status = PENDING_APPROVAL + Route L1 / L2 / CFO"]
    end
    subgraph Payout["SoD Approval, Batch Export & Settlement"]
        M5 --> D1["Sequential L1 -> L2 -> CFO (Side-by-Side PDF + Aging Badges)"]
        M4 --> D1
        D1 --> D2["Status = APPROVED -> 1-Click RFC-4180 CSV Export (EXPORTED)"]
        D2 --> D3["FINANCE_L2 / CFO marks paid with paymentReference (PAID)"]
        D3 --> D4["HMAC-SHA256 Webhooks + Append-Only audit_logs (42501)"]
    end
```

---

## 3-Year ROI & Payback Analysis

### Transparent Baseline Assumptions

- **Company Profile:** 200-person B2B wholesale/manufacturing distributor operating 2 tenant entities.
- **Invoice Volume & Spend:** 1,500 invoices/month (**18,000 invoices/year**); average invoice value = $2,500 (**$45,000,000/year** total AP spend).
- **Labor Rate:** $60/hour fully loaded for AP, warehouse receiving coordination, and operational approvers; $75/hour for senior finance/audit preparation.
- **Processing Time Reduction:** AS-IS averages 21 min/invoice ($21.00) including GRN chasing and manual ERP CSV export prep. TO-BE achieves 80% straight-through clean match + 1-click CSV batching (2 min/invoice = $2.00) and 20% exception / out-of-order `Re-Match` handling (12 min/invoice = $12.00), yielding a **4.0-minute weighted average ($4.00/invoice)**—an 81% reduction in handling time.
- **Leakage Capture (Conservatively Modeled):** AS-IS net unrecovered leakage across duplicates, cumulative multi-invoice over-billing, blocked vendors, and short-shipped goods = 0.25% of spend ($112,500/year). Deterministic `Idempotency-Key` SHA-256 checks, `OVER_INVOICED_CUMULATIVE` tracking, `DUPLICATE_SUSPECTED` warnings, `BLOCKED` vendor checks, and PO/GR 3-way matching prevent **80% ($90,000/year)**.
- **Working Capital & Late-Fee Recovery:** Cutting cycle time from **11 days to < 2 days** and triaging `OVERDUE` / `DUE_SOON` (`<= 3 days`) queues captures 2/10 net 30 early-payment discounts and eliminates late fees = **$48,000/year** conservative net benefit.
- **Audit Prep Savings:** Side-by-side PDF retention, Global Audit Explorer (`JSON`/`CSV`), immutable `audit_logs` (`ERRCODE 42501`), and 6-role RBAC/SoD cut external audit prep by 75% (320 hrs down to 80 hrs) = **$18,000/year**.

### Cost & Benefit Breakdown

| Line Item | Year 1 | Year 2 | Year 3 | 3-Year Total |
| :--- | ---: | ---: | ---: | ---: |
| **AP, Receiving & Approver Labor Savings** (18,000 inv × $17.00 saved) | $306,000 | $306,000 | $306,000 | $918,000 |
| **Duplicate, Cumulative & Over-Billing Leakage Prevented** (80% of $112.5k) | $90,000 | $90,000 | $90,000 | $270,000 |
| **Early-Pay Discounts & Late-Fee Avoidance** (<2-day cycle + aging triage) | $48,000 | $48,000 | $48,000 | $144,000 |
| **External Audit Prep Savings** (240 hrs/yr saved @ $75/hr) | $18,000 | $18,000 | $18,000 | $54,000 |
| **Total Gross Annual Benefit** | **$462,000** | **$462,000** | **$462,000** | **$1,386,000** |
| One-Time Implementation, ERP CSV Mapping & Onboarding | ($75,000) | $0 | $0 | ($75,000) |
| Annual Hosting, PostgreSQL Ops, Webhook Ops & Support ($3.5k/mo) | ($42,000) | ($42,000) | ($42,000) | ($126,000) |
| **Total Costs** | **($117,000)** | **($42,000)** | **($42,000)** | **($201,000)** |
| **Net Benefit** | **$345,000** | **$420,000** | **$420,000** | **$1,185,000** |

- **3-Year Cumulative ROI:** `($1,185,000 / $201,000) × 100` = **589.6%**
- **Steady-State Payback Period:** `$75,000 / ($38,500/mo gross - $3,500/mo opex)` = **2.1 months**
- **Ramp-Adjusted Payback Period** (assuming Month 1 has zero realized savings during rollout): **3.1 months**

---

## Competitive Alternatives Analysis

| Evaluation Dimension | Spreadsheets & Email (Status Quo) | Legacy ERP AP Module | This v2.0 Commercial Control Plane |
| :--- | :--- | :--- | :--- |
| **3-Way & Cumulative Match** | Manual eye-balling; fails on partial GR sums & cumulative split invoices | Rigid batch checks; poor visibility into `remainingInvoicableQty` | Synchronous 9-check `BIGINT` cent engine + `OVER_INVOICED_CUMULATIVE` + 1-click out-of-order `Re-Match` |
| **Vendor & Receiving Controls** | Separate email lists; easy to pay blocked vendors or unreceived POs | Siloed warehouse modules with steep seat licensing | Native Vendor Master (`ACTIVE`/`BLOCKED` gate) + dedicated `WAREHOUSE` GRN intake tab |
| **Multi-Tenant Entity Isolation** | Separate files/tabs; high cross-entity paste risk | Expensive multi-org licensing; app-layer filters | Shared PostgreSQL 16 schema (17 tables, 16 `FORCE RLS` tables) + `scrypt` / HMAC-JWT + `X-Tenant-ID` |
| **Approval, PDFs & Payouts** | 11-day email ping-pong; PDFs lost in drives; manual CSV re-keying | 12-screen ERP forms requiring VPN | 5-tab React workbench: side-by-side PDF viewer, aging badges, 1-click RFC-4180 CSV batch export & `Mark Paid` |
| **Duplicate & Audit Integrity** | Editable cells; zero tamper resistance | Admin overrides often bypass logs | SHA-256 `Idempotency-Key` + `DUPLICATE_SUSPECTED` + `ERRCODE 42501` append-only `audit_logs` + CSV/JSON export |
| **Time to Deploy & Integrate** | Immediate, zero governance | 6–12 months + $150k+ SI consulting | Single `docker compose up --build` stack + OpenAPI 3.1 + HMAC-signed outbound webhooks |

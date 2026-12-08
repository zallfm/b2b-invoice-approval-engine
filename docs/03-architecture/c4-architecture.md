# C4 Architecture Specification (v2.0 Clean Architecture)

This document presents the **Level 1 (System Context)**, **Level 2 (Container)**, and **Level 3 (Clean Architecture Component & Flow)** views of the **B2B Invoice Reconciliation & Multi-Level Approval Engine (Commercial MVP v2.0)** using standard Mermaid `flowchart` notation for universal rendering.

## 1. C4 Level 1 — System Context

```mermaid
flowchart TB
    subgraph Personas["Tenant Organization Personas (6 RBAC Roles)"]
        TenantAdmin["Workspace Admin (TENANT_ADMIN)<br/>Manages users, policies, webhooks, POs & GRNs"]
        Submitter["AP Submitter (SUBMITTER)<br/>Submits invoices, PDF attachments & triggers Re-Match"]
        Warehouse["Warehouse Clerk (WAREHOUSE)<br/>Creates POs & records Goods Receipt Notes (GRNs)"]
        FinanceL1["Finance L1 (FINANCE_L1)<br/>Creates POs, approves L1, escalates holds & exports CSV"]
        FinanceL2["Finance L2 (FINANCE_L2)<br/>Creates POs, approves $5k-$25k, escalations & marks PAID"]
        CFO["Chief Financial Officer (CFO)<br/>Creates POs/GRNs, edits policies, approves >$25k & marks PAID"]
    end

    System["B2B Invoice Reconciliation & Approval Engine (v2.0)<br/>Clean Architecture multi-tenant control plane:<br/>3-way + cumulative matching, SoD workflow, PDF viewer,<br/>RFC-4180 ERP batch export & immutable audit ledger"]

    WebhookConsumer["External ERP / Accounting System<br/>Receives HMAC-SHA256 signed invoice lifecycle webhooks<br/>and consumes exported RFC-4180 payment batches"]
    Auditor["Compliance & Internal Audit<br/>Queries JSON/CSV audit explorer & live OpenAPI 3.1 docs"]

    TenantAdmin -->|"Manages users, policies, webhooks, POs & GRNs (HTTPS)"| System
    Submitter -->|"Submits invoices & PDF/PNG/JPEG docs (HTTPS)"| System
    Warehouse -->|"Creates POs & records partial/full GRNs (HTTPS)"| System
    FinanceL1 -->|"Approves L1, escalates holds, exports CSV batches"| System
    FinanceL2 -->|"Approves L2, escalations & records ACH settlement"| System
    CFO -->|"Approves L3, tunes tolerances, records GRNs & settles payouts"| System
    System -->|"POST HMAC-SHA256 signed events (non-blocking)"| WebhookConsumer
    Auditor -->|"Exports audit_logs (JSON/CSV) & inspects /docs"| System
```

## 2. C4 Level 2 — Container View (Runtime Request & Data Flow)

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        Browser["User Browser — 5-Tab Workbench & Swagger UI"]
        ExternalClient["API Client / Auditor"]
    end

    subgraph DockerHost["Docker Compose Runtime"]
        subgraph AppContainer["Container: app — Node.js 22 / Fastify v5 :3000"]
            Bootstrap["Startup Bootstrap: migrate.ts -> seed.ts"]
            WebSPA["Static Web Host: @fastify/static at /"]
            SwaggerUI["Swagger UI: @fastify/swagger-ui at /docs"]
            SpecFile["OpenAPI 3.1 Spec: docs/02-system-analysis/openapi.yaml"]
            RestApi["REST API Engine: /api/v1/*"]
        end

        subgraph DBContainer["Container: db — PostgreSQL 16 :5435->5432"]
            Postgres["PostgreSQL 16 — 17 tables, 16 FORCE RLS via invoice_app, audit_logs trigger 42501"]
        end
    end

    subgraph ExternalSystems["External Systems"]
        ERP["External ERP / Accounting — Webhook Receiver & RFC-4180 CSV Consumer"]
    end

    Browser -->|"1. GET / (loads SPA)"| WebSPA
    Browser -->|"2. /api/v1/* (JWT + X-Tenant-ID + CSV Export)"| RestApi
    Browser -->|"GET /docs"| SwaggerUI
    SwaggerUI -.->|"Reads"| SpecFile
    ExternalClient -->|"HTTPS /api/v1/* & GET /docs/json"| RestApi
    Bootstrap -->|"MIGRATION_DATABASE_URL (postgres): applies 0001 + 0002 & seed"| Postgres
    RestApi -->|"DATABASE_URL (invoice_app): runInTenantTx -> set_config('app.current_tenant_id')"| Postgres
    RestApi -->|"Non-blocking HTTPS POST + X-Webhook-Signature"| ERP
    Browser -.->|"Downloads RFC-4180 CSV batch -> imports to ERP"| ERP
```

## 3. C4 Level 3 — Clean Architecture Component & Flow View (`app` Container Internals)

```mermaid
flowchart LR
    subgraph DrivingAdapters["Driving Adapters (src/interfaces/http/)"]
        Middleware["auth-middleware.ts + error-handler.ts"]
        Routes["auth, admin, vendor, procurement, invoice routes + schemas.ts"]
        CompositionRoot["src/container.ts + src/app.ts"]
    end

    subgraph AppCore["Application & Domain Core (Zero Framework/DB Imports)"]
        UseCases["Auth, Admin, Vendor, Procurement, Invoice, Payout, Audit UseCases"]
        Ports["TenantUnitOfWork, Repositories, PasswordHasher, TokenService, PayloadHasher, BinaryCodec, IdGenerator, WebhookDispatcher"]
        Domain["src/domain/: money, roles, errors, aging, matching-engine, approval-router, state-machine, pdf-fixture"]
    end

    subgraph DrivenAdapters["Driven Adapters (src/infrastructure/)"]
        PersistenceAdapter["PgTenantUnitOfWork, pg-core/procurement/invoice repos"]
        CryptoAdapter["ScryptPasswordHasher, HmacJwtService, Sha256PayloadHasher, NodeBinaryCodec, NodeIdGenerator"]
        WebhookAdapter["HttpWebhookDispatcher"]
    end

    subgraph ExternalIO["External I/O"]
        PostgresDB["PostgreSQL 16"]
        ErpWebhook["External ERP Webhook Endpoint"]
    end

    Middleware -->|"Validates Bearer JWT, X-Tenant-ID & maps DomainActionError"| Routes
    Routes -->|"Parses Zod DTOs & invokes"| UseCases
    UseCases -->|"Applies pure business rules"| Domain
    UseCases -->|"Calls port interfaces"| Ports
    PersistenceAdapter -.->|"Implements ports (DIP)"| Ports
    CryptoAdapter -.->|"Implements ports (DIP)"| Ports
    WebhookAdapter -.->|"Implements port (DIP)"| Ports
    PersistenceAdapter -->|"runInTenantTx (RLS)"| PostgresDB
    WebhookAdapter -->|"HTTPS POST + X-Webhook-Signature"| ErpWebhook
    WebhookAdapter -->|"Logs delivery status (webhook_deliveries)"| PostgresDB
    CompositionRoot -.->|"Wires routes, use cases & adapters"| Routes
    CompositionRoot -.->|"Injects adapters"| UseCases
```

> **Legend:** Solid arrows (`-->`) denote synchronous/asynchronous runtime control and data flow; dashed arrows (`-.->`) denote Dependency Inversion (`implements` port interfaces) and Composition Root dependency injection.

## 4. Clean Architecture Dependency Rule & Boundaries

1. **Domain Core (`src/domain/*`)**: Pure TypeScript with **zero imports outside `src/domain/*`**. Encapsulates integer-cent arithmetic, 6-role RBAC/SoD permissions, 9 deterministic 3-way and cumulative invoice matching checks, approval tier routing, state machine transitions (`SUBMITTED` through `PAID`/`REJECTED`), aging buckets, and deterministic PDF generation for seeded fixtures.
2. **Application Layer (`src/application/*`)**: Defines port interfaces (`TenantUnitOfWork`, repository interfaces, `PasswordHasher`, `TokenService`, `PayloadHasher`, `BinaryCodec`, `IdGenerator`, `WebhookDispatcher`) and orchestrates business workflows via use cases. Imports **only `src/domain/*` and `src/application/*`**—zero imports from `fastify`, `pg`, `drizzle-orm`, `zod`, `node:*`, `infrastructure/`, or `interfaces/`.
3. **Infrastructure Layer (`src/infrastructure/*`)**: Implements application ports using PostgreSQL 16 / Drizzle ORM (`PgTenantUnitOfWork` executing transaction-local `set_config('app.current_tenant_id', ..., true)`), Node `scryptSync` + `timingSafeEqual` password hashing, HMAC-SHA256 JWT signing, and non-blocking HTTP webhook dispatch with delivery audit persistence.
4. **HTTP Interface Layer (`src/interfaces/http/*`)**: Translates HTTP requests into use-case inputs via Zod v3 validation, enforces Bearer JWT + `X-Tenant-ID` equality, streams binary attachments (`application/pdf`, `image/png`, `image/jpeg`), and maps domain errors to structured `{ error: { code, message, details? } }` responses.
5. **Composition Root (`src/container.ts`)**: Single wiring point constructing infrastructure adapters, injecting them into application use cases, and passing use cases to Fastify route modules in `src/app.ts`.

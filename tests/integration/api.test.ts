import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { generateSampleInvoicePdf } from '../../src/domain/pdf-fixture.js';
import { runMigrations } from '../../src/infrastructure/persistence/migrate.js';
import { pool } from '../../src/infrastructure/persistence/pg-pool.js';
import {
  ACME_TENANT_ID,
  GLOBEX_TENANT_ID,
  seedDatabase
} from '../../src/infrastructure/persistence/seed.js';

const MIGRATION_URL =
  process.env.MIGRATION_DATABASE_URL ??
  'postgres://postgres:postgres_dev_password@localhost:5435/invoice_recon';

const ACME_VENDOR_PRECISION = '11111111-7000-4111-8111-000000000001'; // ACTIVE
const ACME_VENDOR_BLOCKED = '11111111-7000-4111-8111-000000000099'; // BLOCKED

const ACME_PO_1001 = '11111111-aaaa-4111-8111-000000000001'; // $3,200 (40 x $80)
const ACME_PO_1002 = '11111111-aaaa-4111-8111-000000000002'; // $14,400 (2 partial GRs: 70+50=120)
const ACME_PO_1003 = '11111111-aaaa-4111-8111-000000000003'; // $42,000 (2 x $21,000)
const ACME_PO_1004 = '11111111-aaaa-4111-8111-000000000004'; // $8,000 (ordered 200, GR 150)

const ACME_INV_9001 = '11111111-eeee-4111-8111-000000009001'; // APPROVED
const GLOBEX_INV_402 = '22222222-eeee-4222-8222-000000000402'; // REJECTED

type Role = 'TENANT_ADMIN' | 'SUBMITTER' | 'WAREHOUSE' | 'FINANCE_L1' | 'FINANCE_L2' | 'CFO';

describe('B2B Invoice Reconciliation v2.0 Commercial MVP Integration', () => {
  let app: FastifyInstance;
  let adminPool: Pool;
  let testVendorId = ACME_VENDOR_PRECISION;
  let testVendorName = 'Precision Fasteners Inc.';
  const runTag = randomUUID().slice(0, 8).toUpperCase();

  async function issueMockToken(tenantId: string, role: Role): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mock-token',
      payload: { tenantId, role }
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { token: string }).token;
  }

  function authHeaders(tenantId: string, token: string, extra?: Record<string, string>) {
    return {
      authorization: `Bearer ${token}`,
      'x-tenant-id': tenantId,
      ...extra
    };
  }

  async function createCleanPoWithFullGr(
    tenantId: string,
    suffix: string,
    qty: number,
    unitPriceCents: number
  ) {
    const warehouseToken = await issueMockToken(tenantId, 'WAREHOUSE');
    const poNumber = `PO-TEST-${runTag}-${suffix}`;
    const sku = `SKU-${runTag}-${suffix}`;

    const poRes = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-orders',
      headers: authHeaders(tenantId, warehouseToken),
      payload: {
        poNumber,
        vendorId: testVendorId,
        currency: 'USD',
        lines: [
          {
            sku,
            description: `Test Component ${suffix}`,
            orderedQty: qty,
            unitPriceCents
          }
        ]
      }
    });
    expect(poRes.statusCode).toBe(201);
    const po = (poRes.json() as { data: { id: string; poNumber: string; vendorName: string } }).data;

    const grRes = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${po.id}/goods-receipts`,
      headers: authHeaders(tenantId, warehouseToken),
      payload: {
        receiptNumber: `GR-TEST-${runTag}-${suffix}`,
        lines: [{ sku, receivedQty: qty }]
      }
    });
    expect(grRes.statusCode).toBe(201);

    return { poId: po.id, poNumber: po.poNumber, vendorName: po.vendorName, sku };
  }

  beforeAll(async () => {
    await runMigrations(MIGRATION_URL);
    await seedDatabase(MIGRATION_URL);
    app = await buildApp();
    adminPool = new Pool({ connectionString: MIGRATION_URL });

    const adminToken = await issueMockToken(ACME_TENANT_ID, 'TENANT_ADMIN');
    const vRes = await app.inject({
      method: 'POST',
      url: '/api/v1/vendors',
      headers: authHeaders(ACME_TENANT_ID, adminToken),
      payload: {
        vendorCode: `VND-RUN-${runTag}`,
        name: `Test Supplier ${runTag}`,
        taxId: `TX-RUN-${runTag}`,
        paymentTermsDays: 30,
        bankAccountLast4: '4321'
      }
    });
    expect(vRes.statusCode).toBe(201);
    const createdVendor = (vRes.json() as { data: { id: string; name: string } }).data;
    testVendorId = createdVendor.id;
    testVendorName = createdVendor.name;
  });

  afterAll(async () => {
    await app?.close();
    await adminPool?.end();
    await pool.end();
  });

  it('1. serves health, tenants, real scrypt login (/auth/login & /auth/me), and Swagger /docs + /docs/json', async () => {
    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json()).toMatchObject({ status: 'ok', database: 'ok' });

    const tenantsRes = await app.inject({ method: 'GET', url: '/api/v1/tenants' });
    expect(tenantsRes.statusCode).toBe(200);
    const tenantsBody = tenantsRes.json() as { data: Array<{ id: string }> };
    expect(tenantsBody.data.map((t) => t.id)).toEqual(
      expect.arrayContaining([ACME_TENANT_ID, GLOBEX_TENANT_ID])
    );

    // Wrong password returns 401
    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        tenantId: ACME_TENANT_ID,
        email: 'admin@acme-mfg.com',
        password: 'WrongPassword!'
      }
    });
    expect(badLogin.statusCode).toBe(401);

    // Valid scrypt login returns JWT + user profile
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        tenantId: ACME_TENANT_ID,
        email: 'admin@acme-mfg.com',
        password: 'DemoPass123!'
      }
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json() as {
      token: string;
      user: { email: string; role: string; tenantId: string };
    };
    expect(loginBody.user).toMatchObject({
      email: 'admin@acme-mfg.com',
      role: 'TENANT_ADMIN',
      tenantId: ACME_TENANT_ID
    });

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: authHeaders(ACME_TENANT_ID, loginBody.token)
    });
    expect(meRes.statusCode).toBe(200);
    expect((meRes.json() as { user: { role: string } }).user.role).toBe('TENANT_ADMIN');

    const docsRes = await app.inject({ method: 'GET', url: '/docs' });
    expect(docsRes.statusCode).toBe(200);
    expect(docsRes.headers['content-type']).toContain('text/html');

    const jsonRes = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(jsonRes.statusCode).toBe(200);
    const spec = jsonRes.json() as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths).toHaveProperty('/api/v1/invoices/{id}/rematch');
    expect(spec.paths).toHaveProperty('/api/v1/invoices/export');
  });

  it('2. manages TENANT_ADMIN User CRUD, blocks self-deactivation/demotion, and blocks inactive login', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        tenantId: ACME_TENANT_ID,
        email: 'admin@acme-mfg.com',
        password: 'DemoPass123!'
      }
    });
    const adminBody = loginRes.json() as { token: string; user: { userId: string } };
    const adminToken = adminBody.token;
    const adminUserId = adminBody.user.userId;

    // Self-deactivation and self-demotion blocked with 409
    const selfDeactivate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${adminUserId}`,
      headers: authHeaders(ACME_TENANT_ID, adminToken),
      payload: { isActive: false }
    });
    expect(selfDeactivate.statusCode).toBe(409);

    const selfDemote = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${adminUserId}`,
      headers: authHeaders(ACME_TENANT_ID, adminToken),
      payload: { role: 'SUBMITTER' }
    });
    expect(selfDemote.statusCode).toBe(409);

    // Create new user -> login succeeds -> deactivate -> login blocked with 403
    const userEmail = `user.${runTag.toLowerCase()}@acme-mfg.com`;
    const createUser = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: authHeaders(ACME_TENANT_ID, adminToken),
      payload: {
        email: userEmail,
        name: 'Test Operator',
        role: 'WAREHOUSE',
        password: 'TestUser123!'
      }
    });
    expect(createUser.statusCode).toBe(201);
    const createdUserId = (createUser.json() as { data: { id: string } }).data.id;

    const userLoginOk = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenantId: ACME_TENANT_ID, email: userEmail, password: 'TestUser123!' }
    });
    expect(userLoginOk.statusCode).toBe(200);

    const deactivate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${createdUserId}`,
      headers: authHeaders(ACME_TENANT_ID, adminToken),
      payload: { isActive: false }
    });
    expect(deactivate.statusCode).toBe(200);

    const inactiveLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenantId: ACME_TENANT_ID, email: userEmail, password: 'TestUser123!' }
    });
    expect(inactiveLogin.statusCode).toBe(403);
  });

  it('3. enforces tenant policy update permissions (TENANT_ADMIN/CFO allowed, FINANCE_L1 403)', async () => {
    const l1 = await issueMockToken(ACME_TENANT_ID, 'FINANCE_L1');
    const admin = await issueMockToken(ACME_TENANT_ID, 'TENANT_ADMIN');
    const cfo = await issueMockToken(ACME_TENANT_ID, 'CFO');

    const forbidden = await app.inject({
      method: 'PUT',
      url: '/api/v1/policies',
      headers: authHeaders(ACME_TENANT_ID, l1),
      payload: {
        priceToleranceBps: 100,
        qtyToleranceBps: 0,
        amountToleranceCents: 2500,
        l1MaxCents: 400000,
        l2MaxCents: 2000000
      }
    });
    expect(forbidden.statusCode).toBe(403);

    const adminUpdate = await app.inject({
      method: 'PUT',
      url: '/api/v1/policies',
      headers: authHeaders(ACME_TENANT_ID, admin),
      payload: {
        priceToleranceBps: 150,
        qtyToleranceBps: 0,
        amountToleranceCents: 3000,
        l1MaxCents: 450000,
        l2MaxCents: 2200000
      }
    });
    expect(adminUpdate.statusCode).toBe(200);

    // Restore seed defaults via CFO
    const cfoRestore = await app.inject({
      method: 'PUT',
      url: '/api/v1/policies',
      headers: authHeaders(ACME_TENANT_ID, cfo),
      payload: {
        priceToleranceBps: 200,
        qtyToleranceBps: 0,
        amountToleranceCents: 5000,
        l1MaxCents: 500000,
        l2MaxCents: 2500000
      }
    });
    expect(cfoRestore.statusCode).toBe(200);
  });

  it('4. manages Vendors and blocks PO/Invoice submission for BLOCKED vendors', async () => {
    const admin = await issueMockToken(ACME_TENANT_ID, 'TENANT_ADMIN');
    const warehouse = await issueMockToken(ACME_TENANT_ID, 'WAREHOUSE');
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');

    // Create ACTIVE vendor
    const createVendor = await app.inject({
      method: 'POST',
      url: '/api/v1/vendors',
      headers: authHeaders(ACME_TENANT_ID, admin),
      payload: {
        vendorCode: `VND-${runTag}`,
        name: `Vendor ${runTag} Corp`,
        taxId: `US-${runTag}`,
        paymentTermsDays: 30,
        bankAccountLast4: '9876'
      }
    });
    expect(createVendor.statusCode).toBe(201);
    const vendorId = (createVendor.json() as { data: { id: string } }).data.id;

    // Create PO for ACTIVE vendor succeeds
    const poOk = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-orders',
      headers: authHeaders(ACME_TENANT_ID, warehouse),
      payload: {
        poNumber: `PO-VND-${runTag}`,
        vendorId,
        lines: [{ sku: `VND-SKU-${runTag}`, description: 'Item', orderedQty: 5, unitPriceCents: 10000 }]
      }
    });
    expect(poOk.statusCode).toBe(201);
    const poId = (poOk.json() as { data: { id: string } }).data.id;

    // Block that vendor via PATCH
    const blockRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/vendors/${vendorId}`,
      headers: authHeaders(ACME_TENANT_ID, admin),
      payload: { status: 'BLOCKED' }
    });
    expect(blockRes.statusCode).toBe(200);

    // New PO against seeded BLOCKED vendor fails with 409
    const poBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-orders',
      headers: authHeaders(ACME_TENANT_ID, warehouse),
      payload: {
        poNumber: `PO-BLK-${runTag}`,
        vendorId: ACME_VENDOR_BLOCKED,
        lines: [{ sku: 'BLK-1', description: 'Blocked item', orderedQty: 1, unitPriceCents: 1000 }]
      }
    });
    expect(poBlocked.statusCode).toBe(409);

    // New Invoice against now-BLOCKED vendor fails with 409
    const invBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `blk-inv-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: poId,
        invoiceNumber: `INV-BLK-${runTag}`,
        vendorName: `Vendor ${runTag} Corp`,
        currency: 'USD',
        lines: [{ sku: `VND-SKU-${runTag}`, invoicedQty: 5, unitPriceCents: 10000 }]
      }
    });
    expect(invBlocked.statusCode).toBe(409);
  });

  it('5. supports PO creation + partial GRN -> DISCREPANCY_HOLD -> remaining GRN -> Re-Match promotion', async () => {
    const warehouse = await issueMockToken(ACME_TENANT_ID, 'WAREHOUSE');
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');
    const sku = `REMATCH-${runTag}`;

    const poRes = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-orders',
      headers: authHeaders(ACME_TENANT_ID, warehouse),
      payload: {
        poNumber: `PO-RM-${runTag}`,
        vendorId: testVendorId,
        lines: [{ sku, description: 'Precision Bearing', orderedQty: 10, unitPriceCents: 20100 }]
      }
    });
    expect(poRes.statusCode).toBe(201);
    const poId = (poRes.json() as { data: { id: string } }).data.id;

    // Partial GR: 6 of 10 received
    const gr1 = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${poId}/goods-receipts`,
      headers: authHeaders(ACME_TENANT_ID, warehouse),
      payload: { receiptNumber: `GR-RM1-${runTag}`, lines: [{ sku, receivedQty: 6 }] }
    });
    expect(gr1.statusCode).toBe(201);

    // Invoice submitted for full 10 -> DISCREPANCY_HOLD
    const invRes = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `rm-inv-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: poId,
        invoiceNumber: `INV-RM-${runTag}`,
        vendorName: testVendorName,
        currency: 'USD',
        lines: [{ sku, invoicedQty: 10, unitPriceCents: 20100 }]
      }
    });
    expect(invRes.statusCode).toBe(201);
    const invBody = invRes.json() as { data: { id: string; status: string } };
    expect(invBody.data.status).toBe('DISCREPANCY_HOLD');

    // Warehouse records remaining 4 units
    const gr2 = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${poId}/goods-receipts`,
      headers: authHeaders(ACME_TENANT_ID, warehouse),
      payload: { receiptNumber: `GR-RM2-${runTag}`, lines: [{ sku, receivedQty: 4 }] }
    });
    expect(gr2.statusCode).toBe(201);

    // Re-Match promotes DISCREPANCY_HOLD -> PENDING_APPROVAL
    const rematchRes = await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${invBody.data.id}/rematch`,
      headers: authHeaders(ACME_TENANT_ID, submitter)
    });
    expect(rematchRes.statusCode).toBe(200);
    expect((rematchRes.json() as { data: { status: string; matchStatus: string } }).data).toMatchObject({
      status: 'PENDING_APPROVAL',
      matchStatus: 'MATCHED'
    });
  });

  it('6. enforces cumulative anti-double-billing (OVER_INVOICED_CUMULATIVE) and DUPLICATE_SUSPECTED', async () => {
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');
    const po = await createCleanPoWithFullGr(ACME_TENANT_ID, 'CUMUL', 10, 10000);
    const invoiceDate = '2026-12-08';

    // First invoice bills 7 of 10 -> MATCHED / PENDING_APPROVAL
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `cum-1-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: po.poId,
        invoiceNumber: `INV-CUM1-${runTag}`,
        vendorName: po.vendorName,
        currency: 'USD',
        invoiceDate,
        lines: [{ sku: po.sku, invoicedQty: 7, unitPriceCents: 10000 }]
      }
    });
    expect(first.statusCode).toBe(201);
    expect((first.json() as { data: { status: string } }).data.status).toBe('PENDING_APPROVAL');

    // Second invoice tries to bill 7 again (same vendor, same total $700, same date, cumulative 14 > 10)
    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `cum-2-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: po.poId,
        invoiceNumber: `INV-CUM2-${runTag}`,
        vendorName: po.vendorName,
        currency: 'USD',
        invoiceDate,
        lines: [{ sku: po.sku, invoicedQty: 7, unitPriceCents: 10000 }]
      }
    });
    expect(second.statusCode).toBe(201);
    const secondData = second.json() as {
      data: {
        status: string;
        matchSummary: { discrepancies: Array<{ code: string }> };
      };
    };
    expect(secondData.data.status).toBe('DISCREPANCY_HOLD');
    expect(secondData.data.matchSummary.discrepancies.map((d) => d.code)).toEqual(
      expect.arrayContaining(['OVER_INVOICED_CUMULATIVE', 'DUPLICATE_SUSPECTED'])
    );
  });

  it('7. validates attachment magic bytes, uploads/streams real PDFs, and enforces cross-tenant 404', async () => {
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');
    const globexL1 = await issueMockToken(GLOBEX_TENANT_ID, 'FINANCE_L1');
    const po = await createCleanPoWithFullGr(ACME_TENANT_ID, 'PDF', 5, 10000);

    // Reject fake PDF magic bytes on inline attachment
    const badAttach = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `bad-pdf-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: po.poId,
        invoiceNumber: `INV-BADPDF-${runTag}`,
        vendorName: po.vendorName,
        currency: 'USD',
        lines: [{ sku: po.sku, invoicedQty: 5, unitPriceCents: 10000 }],
        attachment: {
          fileName: 'malicious.pdf',
          mimeType: 'application/pdf',
          contentBase64: Buffer.from('MZ-not-a-pdf').toString('base64')
        }
      }
    });
    expect(badAttach.statusCode).toBe(400);

    // Create invoice cleanly, then upload real PDF
    const okInv = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `ok-pdf-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: po.poId,
        invoiceNumber: `INV-PDF-${runTag}`,
        vendorName: po.vendorName,
        currency: 'USD',
        lines: [{ sku: po.sku, invoicedQty: 5, unitPriceCents: 10000 }]
      }
    });
    expect(okInv.statusCode).toBe(201);
    const invId = (okInv.json() as { data: { id: string } }).data.id;

    const pdfBytes = generateSampleInvoicePdf({
      invoiceNumber: `INV-PDF-${runTag}`,
      vendorName: po.vendorName,
      poNumber: po.poNumber,
      totalFormatted: '$500.00',
      status: 'PENDING_APPROVAL'
    });

    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${invId}/attachment`,
      headers: authHeaders(ACME_TENANT_ID, submitter),
      payload: {
        fileName: `INV-PDF-${runTag}.pdf`,
        mimeType: 'application/pdf',
        contentBase64: Buffer.from(pdfBytes).toString('base64')
      }
    });
    expect(uploadRes.statusCode).toBe(200);

    // Stream binary PDF back
    const getPdf = await app.inject({
      method: 'GET',
      url: `/api/v1/invoices/${invId}/attachment`,
      headers: authHeaders(ACME_TENANT_ID, submitter)
    });
    expect(getPdf.statusCode).toBe(200);
    expect(getPdf.headers['content-type']).toBe('application/pdf');
    expect(getPdf.rawPayload.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Cross-tenant GET attachment returns 404
    const crossPdf = await app.inject({
      method: 'GET',
      url: `/api/v1/invoices/${invId}/attachment`,
      headers: authHeaders(GLOBEX_TENANT_ID, globexL1)
    });
    expect(crossPdf.statusCode).toBe(404);
  });

  it('8. executes APPROVED -> Batch CSV Export -> EXPORTED -> Mark Paid -> PAID with role enforcement', async () => {
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');
    const l1 = await issueMockToken(ACME_TENANT_ID, 'FINANCE_L1');
    const l2 = await issueMockToken(ACME_TENANT_ID, 'FINANCE_L2');
    const po = await createCleanPoWithFullGr(ACME_TENANT_ID, 'PAY', 4, 51250); // $2,050 unique amount

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `pay-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: po.poId,
        invoiceNumber: `INV-PAY-${runTag}`,
        vendorName: po.vendorName,
        currency: 'USD',
        lines: [{ sku: po.sku, invoicedQty: 4, unitPriceCents: 51250 }]
      }
    });
    expect(created.statusCode).toBe(201);
    const invId = (created.json() as { data: { id: string } }).data.id;

    const approved = await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${invId}/approve`,
      headers: authHeaders(ACME_TENANT_ID, l1),
      payload: { comment: 'Approved for batch payout' }
    });
    expect(approved.statusCode).toBe(200);
    expect((approved.json() as { data: { status: string } }).data.status).toBe('APPROVED');

    // Export specific invoice into payment batch
    const exportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices/export',
      headers: authHeaders(ACME_TENANT_ID, l1),
      payload: { invoiceIds: [invId] }
    });
    expect(exportRes.statusCode).toBe(201);
    const batch = (exportRes.json() as { data: { id: string; batchNumber: string; csvContent: string; invoiceCount: number } }).data;
    expect(batch.invoiceCount).toBe(1);
    expect(batch.csvContent).toContain(`INV-PAY-${runTag}`);
    expect(batch.csvContent).toContain(',2050.00,');

    const batchesList = await app.inject({
      method: 'GET',
      url: '/api/v1/payment-batches',
      headers: authHeaders(ACME_TENANT_ID, l1)
    });
    expect(batchesList.statusCode).toBe(200);
    expect((batchesList.json() as { data: Array<{ id: string }> }).data.some((b) => b.id === batch.id)).toBe(true);

    // FINANCE_L1 cannot mark paid (403)
    const l1Paid = await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${invId}/mark-paid`,
      headers: authHeaders(ACME_TENANT_ID, l1),
      payload: { paymentReference: `ACH-${runTag}` }
    });
    expect(l1Paid.statusCode).toBe(403);

    // FINANCE_L2 marks paid -> PAID
    const l2Paid = await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${invId}/mark-paid`,
      headers: authHeaders(ACME_TENANT_ID, l2),
      payload: { paymentReference: `ACH-${runTag}` }
    });
    expect(l2Paid.statusCode).toBe(200);
    expect((l2Paid.json() as { data: { status: string; paymentReference: string } }).data).toMatchObject({
      status: 'PAID',
      paymentReference: `ACH-${runTag}`
    });
  });

  it('9. delivers HMAC-signed outbound webhooks, records delivery logs, and exports tenant audit logs CSV', async () => {
    const admin = await issueMockToken(ACME_TENANT_ID, 'TENANT_ADMIN');
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');
    const secret = `whsec_${runTag}_123456`;

    const received: Array<{ signature: string | undefined; body: string }> = [];
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        received.push({
          signature: req.headers['x-webhook-signature'] as string | undefined,
          body: Buffer.concat(chunks).toString('utf8')
        });
        res.statusCode = 200;
        res.end('ok');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    let webhookId = '';
    try {
      const regRes = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks',
        headers: authHeaders(ACME_TENANT_ID, admin),
        payload: {
          url: `http://127.0.0.1:${port}/hook`,
          secret,
          events: ['invoice.submitted']
        }
      });
      expect(regRes.statusCode).toBe(201);
      webhookId = (regRes.json() as { data: { id: string } }).data.id;

      const po = await createCleanPoWithFullGr(ACME_TENANT_ID, 'HOOK', 2, 10000);
      const subRes = await app.inject({
        method: 'POST',
        url: '/api/v1/invoices',
        headers: authHeaders(ACME_TENANT_ID, submitter, {
          'idempotency-key': `hook-${runTag}-${randomUUID()}`
        }),
        payload: {
          purchaseOrderId: po.poId,
          invoiceNumber: `INV-HOOK-${runTag}`,
          vendorName: po.vendorName,
          currency: 'USD',
          lines: [{ sku: po.sku, invoicedQty: 2, unitPriceCents: 10000 }]
        }
      });
      expect(subRes.statusCode).toBe(201);

      // Poll briefly for background webhook delivery to settle
      for (let i = 0; i < 20 && received.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(received.length).toBeGreaterThanOrEqual(1);
      const expectedSig =
        'sha256=' + createHmac('sha256', secret).update(received[0].body).digest('hex');
      expect(received[0].signature).toBe(expectedSig);

      // Delivery log reflects DELIVERED
      let deliveries: Array<{ webhookId: string; status: string }> = [];
      for (let i = 0; i < 20; i += 1) {
        const delivRes = await app.inject({
          method: 'GET',
          url: '/api/v1/webhooks/deliveries',
          headers: authHeaders(ACME_TENANT_ID, admin)
        });
        expect(delivRes.statusCode).toBe(200);
        deliveries = (delivRes.json() as { data: Array<{ webhookId: string; status: string }> }).data;
        if (deliveries.some((d) => d.webhookId === webhookId && d.status === 'DELIVERED')) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(deliveries.some((d) => d.webhookId === webhookId && d.status === 'DELIVERED')).toBe(true);
    } finally {
      if (webhookId) {
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/webhooks/${webhookId}`,
          headers: authHeaders(ACME_TENANT_ID, admin)
        });
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Global Audit Explorer CSV export
    const csvRes = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs?format=csv',
      headers: authHeaders(ACME_TENANT_ID, admin)
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('entityType,entityId,action');
    expect(csvRes.body).toContain(`PO-TEST-${runTag}-HOOK`);
  });

  it('10. verifies search/overdue/pagination, RLS isolation, idempotency, multi-level approval, and audit_logs 42501 immutability', async () => {
    const submitter = await issueMockToken(ACME_TENANT_ID, 'SUBMITTER');
    const l1 = await issueMockToken(ACME_TENANT_ID, 'FINANCE_L1');
    const l2 = await issueMockToken(ACME_TENANT_ID, 'FINANCE_L2');
    const cfo = await issueMockToken(ACME_TENANT_ID, 'CFO');
    const globexL1 = await issueMockToken(GLOBEX_TENANT_ID, 'FINANCE_L1');
    const globexCfo = await issueMockToken(GLOBEX_TENANT_ID, 'CFO');

    // Search, overdueOnly, and pagination
    const overdueRes = await app.inject({
      method: 'GET',
      url: '/api/v1/invoices?overdueOnly=true&q=INV-ACME-9003&page=1&pageSize=5',
      headers: authHeaders(ACME_TENANT_ID, l1)
    });
    expect(overdueRes.statusCode).toBe(200);
    const overdueBody = overdueRes.json() as {
      data: Array<{ invoiceNumber: string; aging: { agingBucket: string } }>;
      pagination: { page: number; pageSize: number; totalItems: number };
    };
    expect(overdueBody.data.some((i) => i.invoiceNumber === 'INV-ACME-9003')).toBe(true);
    expect(overdueBody.data[0]?.aging.agingBucket).toBe('OVERDUE');
    expect(overdueBody.pagination.pageSize).toBe(5);

    const sortVendorRes = await app.inject({
      method: 'GET',
      url: '/api/v1/invoices?sortBy=vendorName&sortDir=asc&pageSize=25',
      headers: authHeaders(ACME_TENANT_ID, l1)
    });
    expect(sortVendorRes.statusCode).toBe(200);
    const vendors = (sortVendorRes.json() as { data: Array<{ vendorName: string }> }).data.map(
      (i) => i.vendorName
    );
    expect(vendors).toEqual([...vendors].sort((a, b) => a.localeCompare(b)));

    const sortStatusRes = await app.inject({
      method: 'GET',
      url: '/api/v1/invoices?sortBy=status&sortDir=asc&pageSize=25',
      headers: authHeaders(ACME_TENANT_ID, l1)
    });
    expect(sortStatusRes.statusCode).toBe(200);
    const statuses = (sortStatusRes.json() as { data: Array<{ status: string }> }).data.map(
      (i) => i.status
    );
    expect(statuses).toEqual([...statuses].sort((a, b) => a.localeCompare(b)));

    // Multi-tenant isolation + PostgreSQL FORCE RLS
    const crossGet = await app.inject({
      method: 'GET',
      url: `/api/v1/invoices/${ACME_INV_9001}`,
      headers: authHeaders(GLOBEX_TENANT_ID, globexL1)
    });
    expect(crossGet.statusCode).toBe(404);

    const mismatchHeader = await app.inject({
      method: 'GET',
      url: '/api/v1/invoices',
      headers: authHeaders(GLOBEX_TENANT_ID, l1)
    });
    expect(mismatchHeader.statusCode).toBe(403);

    const unscopedRls = await pool.query('SELECT id FROM invoices');
    expect(unscopedRls.rowCount).toBe(0);

    // Strict Idempotency replay & 409 mismatch
    const idemPo = await createCleanPoWithFullGr(ACME_TENANT_ID, 'IDEM', 40, 8100);
    const idemKey = `idem-${runTag}-${randomUUID()}`;
    const idemPayload = {
      purchaseOrderId: idemPo.poId,
      invoiceNumber: `INV-IDEM-${runTag}`,
      vendorName: idemPo.vendorName,
      currency: 'USD',
      lines: [{ sku: idemPo.sku, invoicedQty: 40, unitPriceCents: 8100 }]
    };
    const idem1 = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, { 'idempotency-key': idemKey }),
      payload: idemPayload
    });
    expect(idem1.statusCode).toBe(201);
    const idem2 = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, { 'idempotency-key': idemKey }),
      payload: idemPayload
    });
    expect(idem2.statusCode).toBe(201);
    expect(idem2.headers['idempotent-replayed']).toBe('true');
    expect((idem2.json() as { data: { id: string } }).data.id).toBe(
      (idem1.json() as { data: { id: string } }).data.id
    );

    const idemConflict = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, { 'idempotency-key': idemKey }),
      payload: { ...idemPayload, invoiceNumber: `INV-IDEM-DIFF-${runTag}` }
    });
    expect(idemConflict.statusCode).toBe(409);

    // Multi-level approval chain >$25k (L1 -> L2 -> CFO) + out-of-order 403
    const largePo = await createCleanPoWithFullGr(ACME_TENANT_ID, 'LARGE', 2, 2100000);
    const largeCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `large-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: largePo.poId,
        invoiceNumber: `INV-LARGE-${runTag}`,
        vendorName: largePo.vendorName,
        currency: 'USD',
        lines: [{ sku: largePo.sku, invoicedQty: 2, unitPriceCents: 2100000 }]
      }
    });
    expect(largeCreate.statusCode).toBe(201);
    const largeId = (largeCreate.json() as { data: { id: string } }).data.id;

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/invoices/${largeId}/approve`,
          headers: authHeaders(ACME_TENANT_ID, l2),
          payload: {}
        })
      ).statusCode
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/invoices/${largeId}/approve`,
          headers: authHeaders(ACME_TENANT_ID, l1),
          payload: {}
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/invoices/${largeId}/approve`,
          headers: authHeaders(ACME_TENANT_ID, l2),
          payload: {}
        })
      ).statusCode
    ).toBe(200);
    const finalApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${largeId}/approve`,
      headers: authHeaders(ACME_TENANT_ID, cfo),
      payload: {}
    });
    expect(finalApprove.statusCode).toBe(200);
    expect((finalApprove.json() as { data: { status: string } }).data.status).toBe('APPROVED');

    // Illegal transitions & discrepancy escalation path
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/invoices/${GLOBEX_INV_402}/approve`,
          headers: authHeaders(GLOBEX_TENANT_ID, globexCfo),
          payload: {}
        })
      ).statusCode
    ).toBe(409);

    const holdCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `hold-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: ACME_PO_1004,
        invoiceNumber: `INV-HOLD-${runTag}`,
        vendorName: 'Midwest Alloy Supply',
        currency: 'USD',
        lines: [{ sku: 'ALUM-6061-PLATE', invoicedQty: 200, unitPriceCents: 4200 }]
      }
    });
    expect(holdCreate.statusCode).toBe(201);
    const holdId = (holdCreate.json() as { data: { id: string } }).data.id;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/invoices/${holdId}/approve`,
          headers: authHeaders(ACME_TENANT_ID, cfo),
          payload: {}
        })
      ).statusCode
    ).toBe(409);

    // Multiple partial GRs (70 + 50 = 120) summed accurately
    const warehouse = await issueMockToken(ACME_TENANT_ID, 'WAREHOUSE');
    const pgrSku = `PGR-${runTag}`;
    const pgrPoRes = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-orders',
      headers: authHeaders(ACME_TENANT_ID, warehouse),
      payload: {
        poNumber: `PO-PGR-${runTag}`,
        vendorId: testVendorId,
        lines: [{ sku: pgrSku, description: 'Partial GR Valve', orderedQty: 120, unitPriceCents: 12500 }]
      }
    });
    expect(pgrPoRes.statusCode).toBe(201);
    const pgrPoId = (pgrPoRes.json() as { data: { id: string } }).data.id;

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/purchase-orders/${pgrPoId}/goods-receipts`,
          headers: authHeaders(ACME_TENANT_ID, warehouse),
          payload: { receiptNumber: `GR-PGR1-${runTag}`, lines: [{ sku: pgrSku, receivedQty: 70 }] }
        })
      ).statusCode
    ).toBe(201);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/purchase-orders/${pgrPoId}/goods-receipts`,
          headers: authHeaders(ACME_TENANT_ID, warehouse),
          payload: { receiptNumber: `GR-PGR2-${runTag}`, lines: [{ sku: pgrSku, receivedQty: 50 }] }
        })
      ).statusCode
    ).toBe(201);

    const partialGrMatch = await app.inject({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: authHeaders(ACME_TENANT_ID, submitter, {
        'idempotency-key': `pgr-${runTag}-${randomUUID()}`
      }),
      payload: {
        purchaseOrderId: pgrPoId,
        invoiceNumber: `INV-PGR-${runTag}`,
        vendorName: testVendorName,
        currency: 'USD',
        lines: [{ sku: pgrSku, invoicedQty: 120, unitPriceCents: 12500 }]
      }
    });
    expect(partialGrMatch.statusCode).toBe(201);
    expect((partialGrMatch.json() as { data: { matchStatus: string } }).data.matchStatus).toBe('MATCHED');

    // Append-only audit_logs immutability (42501 on both invoice_app and superuser)
    await expect(pool.query("UPDATE audit_logs SET action = 'TAMPERED'")).rejects.toMatchObject({
      code: '42501'
    });
    await expect(pool.query('DELETE FROM audit_logs')).rejects.toMatchObject({ code: '42501' });
    await expect(
      adminPool.query(
        "UPDATE audit_logs SET action = 'TAMPERED' WHERE id = (SELECT MIN(id) FROM audit_logs)"
      )
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      adminPool.query('DELETE FROM audit_logs WHERE id = (SELECT MIN(id) FROM audit_logs)')
    ).rejects.toMatchObject({ code: '42501' });
  });
});

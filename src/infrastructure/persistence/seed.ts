import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, PoolClient } from 'pg';
import { evaluateThreeWayMatch } from '../../domain/matching-engine.js';
import { formatUsdCents } from '../../domain/money.js';
import { generateSampleInvoicePdf } from '../../domain/pdf-fixture.js';
import { Role } from '../../domain/roles.js';
import { ScryptPasswordHasher } from '../crypto/scrypt-password-hasher.js';
import { DEFAULT_MIGRATION_URL } from './pg-pool.js';

export const ACME_TENANT_ID = '11111111-1111-4111-8111-111111111111';
export const GLOBEX_TENANT_ID = '22222222-2222-4222-8222-222222222222';

function offsetIsoDate(days: number): string {
  const dt = new Date(Date.now() + days * 86400000);
  return dt.toISOString().slice(0, 10);
}

async function seedTenantUsers(
  client: PoolClient,
  tenantId: string,
  domain: string,
  prefix: string,
  passwordHash: string
): Promise<void> {
  const roles: Array<{ suffix: string; role: Role; name: string; email: string }> = [
    { suffix: '01', role: 'TENANT_ADMIN', name: 'Alex Morgan (Admin)', email: `admin@${domain}` },
    { suffix: '02', role: 'SUBMITTER', name: 'Maya Chen (Submitter)', email: `submitter@${domain}` },
    { suffix: '03', role: 'WAREHOUSE', name: 'Sam Rivera (Warehouse)', email: `warehouse@${domain}` },
    { suffix: '04', role: 'FINANCE_L1', name: 'Jordan Lee (Finance L1)', email: `finance_l1@${domain}` },
    { suffix: '05', role: 'FINANCE_L2', name: 'Priya Patel (Finance L2)', email: `finance_l2@${domain}` },
    { suffix: '06', role: 'CFO', name: 'David Vance (CFO)', email: `cfo@${domain}` }
  ];

  for (const r of roles) {
    await client.query(
      `INSERT INTO users (id, tenant_id, email, name, role, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, email) DO NOTHING`,
      [`${prefix}-0001-4000-8000-0000000000${r.suffix}`, tenantId, r.email, r.name, r.role, passwordHash]
    );
  }
}

async function seedAttachment(
  client: PoolClient,
  tenantId: string,
  attId: string,
  invoiceId: string,
  opts: { invoiceNumber: string; vendorName: string; poNumber: string; totalCents: number; status: string; lines: string[] }
): Promise<void> {
  const pdf = generateSampleInvoicePdf({
    invoiceNumber: opts.invoiceNumber,
    vendorName: opts.vendorName,
    poNumber: opts.poNumber,
    totalFormatted: formatUsdCents(opts.totalCents),
    status: opts.status,
    lines: opts.lines
  });
  await client.query(
    `INSERT INTO invoice_attachments
      (id, tenant_id, invoice_id, file_name, mime_type, size_bytes, content_bytea, uploaded_by)
     VALUES ($1, $2, $3, $4, 'application/pdf', $5, $6, 'ap.clerk@system.local')
     ON CONFLICT (tenant_id, invoice_id) DO NOTHING`,
    [attId, tenantId, invoiceId, `${opts.invoiceNumber}.pdf`, pdf.length, Buffer.from(pdf)]
  );
}

async function seedAcme(client: PoolClient, passwordHash: string): Promise<void> {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [ACME_TENANT_ID]);

  await client.query(
    `INSERT INTO tenant_policies
      (tenant_id, price_tolerance_bps, qty_tolerance_bps, amount_tolerance_cents, l1_max_cents, l2_max_cents)
     VALUES ($1, 200, 0, 5000, 500000, 2500000)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [ACME_TENANT_ID]
  );

  await seedTenantUsers(client, ACME_TENANT_ID, 'acme-mfg.com', '11111111', passwordHash);

  const acmeVendors = [
    { id: '11111111-7000-4111-8111-000000000001', code: 'VND-ACME-01', name: 'Precision Fasteners Inc.', taxId: 'US-84-1029384', terms: 30, last4: '4821', status: 'ACTIVE' },
    { id: '11111111-7000-4111-8111-000000000002', code: 'VND-ACME-02', name: 'Apex Industrial Valves', taxId: 'US-47-9928172', terms: 30, last4: '7390', status: 'ACTIVE' },
    { id: '11111111-7000-4111-8111-000000000003', code: 'VND-ACME-03', name: 'Titan CNC Robotics', taxId: 'US-91-3344556', terms: 45, last4: '1104', status: 'ACTIVE' },
    { id: '11111111-7000-4111-8111-000000000004', code: 'VND-ACME-04', name: 'Midwest Alloy Supply', taxId: 'US-36-7788990', terms: 30, last4: '8832', status: 'ACTIVE' },
    { id: '11111111-7000-4111-8111-000000000099', code: 'VND-BLK-99', name: 'Shady Shell Supplies LLC', taxId: 'US-00-0000099', terms: 15, last4: '0000', status: 'BLOCKED' }
  ];

  for (const v of acmeVendors) {
    await client.query(
      `INSERT INTO vendors (id, tenant_id, vendor_code, name, tax_id, payment_terms_days, bank_account_last4, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [v.id, ACME_TENANT_ID, v.code, v.name, v.taxId, v.terms, v.last4, v.status]
    );
  }

  const acmePOs = [
    { id: '11111111-aaaa-4111-8111-000000000001', poNumber: 'PO-2026-1001', vendorId: acmeVendors[0].id, vendorName: acmeVendors[0].name, totalCents: 320000, status: 'RECEIVED', lineId: '11111111-bbbb-4111-8111-000000000001', sku: 'BOLT-M12-SS', description: 'Stainless Steel Hex Bolt M12 (Box/100)', orderedQty: 40, unitPriceCents: 8000 },
    { id: '11111111-aaaa-4111-8111-000000000002', poNumber: 'PO-2026-1002', vendorId: acmeVendors[1].id, vendorName: acmeVendors[1].name, totalCents: 1440000, status: 'RECEIVED', lineId: '11111111-bbbb-4111-8111-000000000002', sku: 'VALVE-PN16-2IN', description: '2-inch PN16 Industrial Ball Valve', orderedQty: 120, unitPriceCents: 12000 },
    { id: '11111111-aaaa-4111-8111-000000000003', poNumber: 'PO-2026-1003', vendorId: acmeVendors[2].id, vendorName: acmeVendors[2].name, totalCents: 4200000, status: 'RECEIVED', lineId: '11111111-bbbb-4111-8111-000000000003', sku: 'SERVO-AXIS-5KW', description: '5kW Brushless CNC Servo Drive', orderedQty: 2, unitPriceCents: 2100000 },
    { id: '11111111-aaaa-4111-8111-000000000004', poNumber: 'PO-2026-1004', vendorId: acmeVendors[3].id, vendorName: acmeVendors[3].name, totalCents: 800000, status: 'PARTIALLY_RECEIVED', lineId: '11111111-bbbb-4111-8111-000000000004', sku: 'ALUM-6061-PLATE', description: '6061-T6 Aluminum Plate 12mm', orderedQty: 200, unitPriceCents: 4000 },
    { id: '11111111-aaaa-4111-8111-000000000005', poNumber: 'PO-2026-1005', vendorId: acmeVendors[0].id, vendorName: acmeVendors[0].name, totalCents: 200000, status: 'RECEIVED', lineId: '11111111-bbbb-4111-8111-000000000005', sku: 'NUT-M12-SS', description: 'Stainless Steel Lock Nut M12 (Box/100)', orderedQty: 50, unitPriceCents: 4000 },
    { id: '11111111-aaaa-4111-8111-000000000006', poNumber: 'PO-2026-1006', vendorId: acmeVendors[1].id, vendorName: acmeVendors[1].name, totalCents: 150000, status: 'RECEIVED', lineId: '11111111-bbbb-4111-8111-000000000006', sku: 'GASKET-PN16', description: 'PTFE Flange Gasket PN16', orderedQty: 10, unitPriceCents: 15000 }
  ];

  for (const po of acmePOs) {
    await client.query(
      `INSERT INTO purchase_orders (id, tenant_id, po_number, vendor_id, vendor_name, currency, total_cents, status)
       VALUES ($1, $2, $3, $4, $5, 'USD', $6, $7)
       ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id`,
      [po.id, ACME_TENANT_ID, po.poNumber, po.vendorId, po.vendorName, po.totalCents, po.status]
    );
    await client.query(
      `INSERT INTO purchase_order_lines (id, tenant_id, purchase_order_id, sku, description, ordered_qty, unit_price_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [po.lineId, ACME_TENANT_ID, po.id, po.sku, po.description, po.orderedQty, po.unitPriceCents]
    );
  }

  const acmeGRs = [
    { id: '11111111-cccc-4111-8111-000000000001', poId: acmePOs[0].id, receiptNumber: 'GR-ACME-1001', lineId: '11111111-dddd-4111-8111-000000000001', sku: 'BOLT-M12-SS', qty: 40 },
    { id: '11111111-cccc-4111-8111-000000000002', poId: acmePOs[1].id, receiptNumber: 'GR-ACME-1002A', lineId: '11111111-dddd-4111-8111-000000000002', sku: 'VALVE-PN16-2IN', qty: 70 },
    { id: '11111111-cccc-4111-8111-000000000003', poId: acmePOs[1].id, receiptNumber: 'GR-ACME-1002B', lineId: '11111111-dddd-4111-8111-000000000003', sku: 'VALVE-PN16-2IN', qty: 50 },
    { id: '11111111-cccc-4111-8111-000000000004', poId: acmePOs[2].id, receiptNumber: 'GR-ACME-1003', lineId: '11111111-dddd-4111-8111-000000000004', sku: 'SERVO-AXIS-5KW', qty: 2 },
    { id: '11111111-cccc-4111-8111-000000000005', poId: acmePOs[3].id, receiptNumber: 'GR-ACME-1004', lineId: '11111111-dddd-4111-8111-000000000005', sku: 'ALUM-6061-PLATE', qty: 150 },
    { id: '11111111-cccc-4111-8111-000000000006', poId: acmePOs[4].id, receiptNumber: 'GR-ACME-1005', lineId: '11111111-dddd-4111-8111-000000000006', sku: 'NUT-M12-SS', qty: 50 },
    { id: '11111111-cccc-4111-8111-000000000007', poId: acmePOs[5].id, receiptNumber: 'GR-ACME-1006', lineId: '11111111-dddd-4111-8111-000000000007', sku: 'GASKET-PN16', qty: 10 }
  ];

  for (const gr of acmeGRs) {
    await client.query(
      `INSERT INTO goods_receipts (id, tenant_id, purchase_order_id, receipt_number, received_by)
       VALUES ($1, $2, $3, $4, 'warehouse@acme-mfg.com')
       ON CONFLICT (id) DO NOTHING`,
      [gr.id, ACME_TENANT_ID, gr.poId, gr.receiptNumber]
    );
    await client.query(
      `INSERT INTO goods_receipt_lines (id, tenant_id, goods_receipt_id, sku, received_qty)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [gr.lineId, ACME_TENANT_ID, gr.id, gr.sku, gr.qty]
    );
  }

  const batchId = '11111111-6000-4111-8111-000000000001';
  await client.query(
    `INSERT INTO payment_batches (id, tenant_id, batch_number, invoice_count, total_cents, csv_content, exported_by)
     VALUES ($1, $2, 'BATCH-ACME-001', 1, 150000, $3, 'finance_l2@acme-mfg.com')
     ON CONFLICT (id) DO NOTHING`,
    [
      batchId,
      ACME_TENANT_ID,
      `batchNumber,invoiceNumber,vendorCode,vendorName,bankAccountLast4,currency,amountDollars,invoiceDate,dueDate,poNumber\r\nBATCH-ACME-001,INV-ACME-9005,VND-ACME-02,Apex Industrial Valves,7390,USD,1500.00,${offsetIsoDate(-35)},${offsetIsoDate(-5)},PO-2026-1006`
    ]
  );

  const defaultPolicy = { priceToleranceBps: 200, qtyToleranceBps: 0, amountToleranceCents: 5000 };

  // INV-ACME-9001: APPROVED ($3,200)
  const inv9001Id = '11111111-eeee-4111-8111-000000009001';
  const match9001 = evaluateThreeWayMatch({
    po: { vendorName: acmePOs[0].vendorName, currency: 'USD', totalCents: 320000 },
    poLines: [acmePOs[0]],
    totalReceivedBySku: { 'BOLT-M12-SS': 40 },
    invoice: { vendorName: acmePOs[0].vendorName, currency: 'USD' },
    invoiceLines: [{ sku: 'BOLT-M12-SS', description: acmePOs[0].description, invoicedQty: 40, unitPriceCents: 8000 }],
    policy: defaultPolicy
  });
  const ins9001 = await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date)
     VALUES ($1, $2, $3, $4, 'INV-ACME-9001', $5, 'USD', 320000, 'APPROVED', 'MATCHED', $6, NULL, 'submitter@acme-mfg.com', $7::date, $8::date)
     ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id
     RETURNING id`,
    [
      inv9001Id, ACME_TENANT_ID, acmePOs[0].id, acmePOs[0].vendorId, acmePOs[0].vendorName,
      JSON.stringify({ matched: true, checkedAt: '2026-12-03T10:00:00.000Z', poTotalCents: 320000, invoiceTotalCents: 320000, discrepancies: match9001.discrepancies, lines: match9001.lines }),
      offsetIsoDate(-15), offsetIsoDate(15)
    ]
  );
  if (ins9001.rowCount) {
    await client.query(
      `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
       VALUES ('11111111-ffff-4111-8111-000000009001', $1, $2, 'BOLT-M12-SS', $3, 40, 8000, 320000) ON CONFLICT (id) DO NOTHING`,
      [ACME_TENANT_ID, inv9001Id, acmePOs[0].description]
    );
    await client.query(
      `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status, acted_by, comment, acted_at)
       VALUES ('11111111-1234-4111-8111-000000009001', $1, $2, 1, 'FINANCE_L1', 'APPROVED', 'finance_l1@acme-mfg.com', 'Matched cleanly against GR-ACME-1001.', '2026-12-03T11:00:00.000Z') ON CONFLICT (id) DO NOTHING`,
      [ACME_TENANT_ID, inv9001Id]
    );
    const existingLogs = await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [inv9001Id]);
    if (!existingLogs.rowCount) {
      await client.query(
        `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
         VALUES ($1, 'INVOICE', $2, 'SUBMITTED', NULL, 'PENDING_APPROVAL', 'submitter@acme-mfg.com', 'SUBMITTER', '{"matchStatus":"MATCHED"}'),
                ($1, 'INVOICE', $2, 'APPROVED', 'PENDING_APPROVAL', 'APPROVED', 'finance_l1@acme-mfg.com', 'FINANCE_L1', '{"comment":"Matched cleanly against GR-ACME-1001."}')`,
        [ACME_TENANT_ID, inv9001Id]
      );
    }
  }
  await seedAttachment(client, ACME_TENANT_ID, '11111111-5000-4111-8111-000000009001', inv9001Id, {
    invoiceNumber: 'INV-ACME-9001', vendorName: acmePOs[0].vendorName, poNumber: 'PO-2026-1001',
    totalCents: 320000, status: 'APPROVED', lines: ['40 x BOLT-M12-SS @ $80.00 = $3,200.00']
  });

  // INV-ACME-9002: PENDING_APPROVAL at FINANCE_L2 ($14,400, DUE_SOON in 2 days)
  const inv9002Id = '11111111-eeee-4111-8111-000000009002';
  const match9002 = evaluateThreeWayMatch({
    po: { vendorName: acmePOs[1].vendorName, currency: 'USD', totalCents: 1440000 },
    poLines: [acmePOs[1]],
    totalReceivedBySku: { 'VALVE-PN16-2IN': 120 },
    invoice: { vendorName: acmePOs[1].vendorName, currency: 'USD' },
    invoiceLines: [{ sku: 'VALVE-PN16-2IN', description: acmePOs[1].description, invoicedQty: 120, unitPriceCents: 12000 }],
    policy: defaultPolicy
  });
  await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date)
     VALUES ($1, $2, $3, $4, 'INV-ACME-9002', $5, 'USD', 1440000, 'PENDING_APPROVAL', 'MATCHED', $6, 'FINANCE_L2', 'submitter@acme-mfg.com', $7::date, $8::date)
     ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id, due_date = EXCLUDED.due_date`,
    [
      inv9002Id, ACME_TENANT_ID, acmePOs[1].id, acmePOs[1].vendorId, acmePOs[1].vendorName,
      JSON.stringify({ matched: true, checkedAt: '2026-12-04T09:15:00.000Z', poTotalCents: 1440000, invoiceTotalCents: 1440000, discrepancies: [], lines: match9002.lines }),
      offsetIsoDate(-28), offsetIsoDate(2)
    ]
  );
  await client.query(
    `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
     VALUES ('11111111-ffff-4111-8111-000000009002', $1, $2, 'VALVE-PN16-2IN', $3, 120, 12000, 1440000) ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9002Id, acmePOs[1].description]
  );
  await client.query(
    `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status, acted_by, comment, acted_at)
     VALUES ('11111111-1234-4111-8111-000000009002', $1, $2, 1, 'FINANCE_L1', 'APPROVED', 'finance_l1@acme-mfg.com', 'Verified both partial GRs (70 + 50 = 120 units).', '2026-12-04T10:00:00.000Z'),
            ('11111111-1234-4111-8111-000000009003', $1, $2, 2, 'FINANCE_L2', 'PENDING', NULL, NULL, NULL)
     ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9002Id]
  );
  if (!(await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [inv9002Id])).rowCount) {
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, 'INVOICE', $2, 'SUBMITTED', NULL, 'PENDING_APPROVAL', 'submitter@acme-mfg.com', 'SUBMITTER', '{"matchStatus":"MATCHED"}'),
              ($1, 'INVOICE', $2, 'STEP_APPROVED', 'PENDING_APPROVAL', 'PENDING_APPROVAL', 'finance_l1@acme-mfg.com', 'FINANCE_L1', '{"step":"FINANCE_L1"}')`,
      [ACME_TENANT_ID, inv9002Id]
    );
  }
  await seedAttachment(client, ACME_TENANT_ID, '11111111-5000-4111-8111-000000009002', inv9002Id, {
    invoiceNumber: 'INV-ACME-9002', vendorName: acmePOs[1].vendorName, poNumber: 'PO-2026-1002',
    totalCents: 1440000, status: 'PENDING_APPROVAL', lines: ['120 x VALVE-PN16-2IN @ $120.00 = $14,400.00']
  });

  // INV-ACME-9003: PENDING_APPROVAL at FINANCE_L1 ($42,000, OVERDUE by 4 days)
  const inv9003Id = '11111111-eeee-4111-8111-000000009003';
  const match9003 = evaluateThreeWayMatch({
    po: { vendorName: acmePOs[2].vendorName, currency: 'USD', totalCents: 4200000 },
    poLines: [acmePOs[2]],
    totalReceivedBySku: { 'SERVO-AXIS-5KW': 2 },
    invoice: { vendorName: acmePOs[2].vendorName, currency: 'USD' },
    invoiceLines: [{ sku: 'SERVO-AXIS-5KW', description: acmePOs[2].description, invoicedQty: 2, unitPriceCents: 2100000 }],
    policy: defaultPolicy
  });
  await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date)
     VALUES ($1, $2, $3, $4, 'INV-ACME-9003', $5, 'USD', 4200000, 'PENDING_APPROVAL', 'MATCHED', $6, 'FINANCE_L1', 'submitter@acme-mfg.com', $7::date, $8::date)
     ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id, due_date = EXCLUDED.due_date`,
    [
      inv9003Id, ACME_TENANT_ID, acmePOs[2].id, acmePOs[2].vendorId, acmePOs[2].vendorName,
      JSON.stringify({ matched: true, checkedAt: '2026-12-05T14:00:00.000Z', poTotalCents: 4200000, invoiceTotalCents: 4200000, discrepancies: [], lines: match9003.lines }),
      offsetIsoDate(-49), offsetIsoDate(-4)
    ]
  );
  await client.query(
    `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
     VALUES ('11111111-ffff-4111-8111-000000009003', $1, $2, 'SERVO-AXIS-5KW', $3, 2, 2100000, 4200000) ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9003Id, acmePOs[2].description]
  );
  await client.query(
    `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status)
     VALUES ('11111111-1234-4111-8111-000000009004', $1, $2, 1, 'FINANCE_L1', 'PENDING'),
            ('11111111-1234-4111-8111-000000009005', $1, $2, 2, 'FINANCE_L2', 'PENDING'),
            ('11111111-1234-4111-8111-000000009006', $1, $2, 3, 'CFO', 'PENDING')
     ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9003Id]
  );
  if (!(await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [inv9003Id])).rowCount) {
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, 'INVOICE', $2, 'SUBMITTED', NULL, 'PENDING_APPROVAL', 'submitter@acme-mfg.com', 'SUBMITTER', '{"matchStatus":"MATCHED","chain":["FINANCE_L1","FINANCE_L2","CFO"]}')`,
      [ACME_TENANT_ID, inv9003Id]
    );
  }
  await seedAttachment(client, ACME_TENANT_ID, '11111111-5000-4111-8111-000000009003', inv9003Id, {
    invoiceNumber: 'INV-ACME-9003', vendorName: acmePOs[2].vendorName, poNumber: 'PO-2026-1003',
    totalCents: 4200000, status: 'PENDING_APPROVAL', lines: ['2 x SERVO-AXIS-5KW @ $21,000.00 = $42,000.00']
  });

  // INV-ACME-9004: DISCREPANCY_HOLD (200 @ $42 = $8,400 vs GR 150 @ $40)
  const inv9004Id = '11111111-eeee-4111-8111-000000009004';
  const match9004 = evaluateThreeWayMatch({
    po: { vendorName: acmePOs[3].vendorName, currency: 'USD', totalCents: 800000 },
    poLines: [acmePOs[3]],
    totalReceivedBySku: { 'ALUM-6061-PLATE': 150 },
    invoice: { vendorName: acmePOs[3].vendorName, currency: 'USD', totalCents: 840000 },
    invoiceLines: [{ sku: 'ALUM-6061-PLATE', description: acmePOs[3].description, invoicedQty: 200, unitPriceCents: 4200 }],
    policy: defaultPolicy
  });
  await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date)
     VALUES ($1, $2, $3, $4, 'INV-ACME-9004', $5, 'USD', 840000, 'DISCREPANCY_HOLD', 'VARIANCE_DETECTED', $6, NULL, 'submitter@acme-mfg.com', $7::date, $8::date)
     ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id, match_summary = EXCLUDED.match_summary`,
    [
      inv9004Id, ACME_TENANT_ID, acmePOs[3].id, acmePOs[3].vendorId, acmePOs[3].vendorName,
      JSON.stringify({ matched: false, checkedAt: '2026-12-06T08:30:00.000Z', poTotalCents: 800000, invoiceTotalCents: 840000, discrepancies: match9004.discrepancies, lines: match9004.lines }),
      offsetIsoDate(-10), offsetIsoDate(20)
    ]
  );
  await client.query(
    `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
     VALUES ('11111111-ffff-4111-8111-000000009004', $1, $2, 'ALUM-6061-PLATE', $3, 200, 4200, 840000) ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9004Id, acmePOs[3].description]
  );
  if (!(await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [inv9004Id])).rowCount) {
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, 'INVOICE', $2, 'DISCREPANCY_HOLD', NULL, 'DISCREPANCY_HOLD', 'submitter@acme-mfg.com', 'SUBMITTER', $3)`,
      [ACME_TENANT_ID, inv9004Id, JSON.stringify({ discrepancies: match9004.discrepancies })]
    );
  }
  await seedAttachment(client, ACME_TENANT_ID, '11111111-5000-4111-8111-000000009004', inv9004Id, {
    invoiceNumber: 'INV-ACME-9004', vendorName: acmePOs[3].vendorName, poNumber: 'PO-2026-1004',
    totalCents: 840000, status: 'DISCREPANCY_HOLD', lines: ['200 x ALUM-6061-PLATE @ $42.00 = $8,400.00 (PO $40.00, GR 150)']
  });

  // INV-ACME-9005: PAID ($1,500 via BATCH-ACME-001 ACH-2026-1005)
  const inv9005Id = '11111111-eeee-4111-8111-000000009005';
  const match9005 = evaluateThreeWayMatch({
    po: { vendorName: acmePOs[5].vendorName, currency: 'USD', totalCents: 150000 },
    poLines: [acmePOs[5]],
    totalReceivedBySku: { 'GASKET-PN16': 10 },
    invoice: { vendorName: acmePOs[5].vendorName, currency: 'USD' },
    invoiceLines: [{ sku: 'GASKET-PN16', description: acmePOs[5].description, invoicedQty: 10, unitPriceCents: 15000 }],
    policy: defaultPolicy
  });
  await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date, payment_batch_id, payment_reference, paid_at)
     VALUES ($1, $2, $3, $4, 'INV-ACME-9005', $5, 'USD', 150000, 'PAID', 'MATCHED', $6, NULL, 'submitter@acme-mfg.com', $7::date, $8::date, $9, 'ACH-2026-1005', now() - interval '2 days')
     ON CONFLICT (id) DO NOTHING`,
    [
      inv9005Id, ACME_TENANT_ID, acmePOs[5].id, acmePOs[5].vendorId, acmePOs[5].vendorName,
      JSON.stringify({ matched: true, checkedAt: '2026-12-02T10:00:00.000Z', poTotalCents: 150000, invoiceTotalCents: 150000, discrepancies: [], lines: match9005.lines }),
      offsetIsoDate(-35), offsetIsoDate(-5), batchId
    ]
  );
  await client.query(
    `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
     VALUES ('11111111-ffff-4111-8111-000000009005', $1, $2, 'GASKET-PN16', $3, 10, 15000, 150000) ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9005Id, acmePOs[5].description]
  );
  await client.query(
    `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status, acted_by, comment, acted_at)
     VALUES ('11111111-1234-4111-8111-000000009007', $1, $2, 1, 'FINANCE_L1', 'APPROVED', 'finance_l1@acme-mfg.com', 'Clean 3-way match; settled via ACH-2026-1005.', now() - interval '4 days') ON CONFLICT (id) DO NOTHING`,
    [ACME_TENANT_ID, inv9005Id]
  );
  if (!(await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [inv9005Id])).rowCount) {
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, 'INVOICE', $2, 'SUBMITTED', NULL, 'PENDING_APPROVAL', 'submitter@acme-mfg.com', 'SUBMITTER', '{"matchStatus":"MATCHED"}'),
              ($1, 'INVOICE', $2, 'APPROVED', 'PENDING_APPROVAL', 'APPROVED', 'finance_l1@acme-mfg.com', 'FINANCE_L1', '{}'),
              ($1, 'INVOICE', $2, 'EXPORTED', 'APPROVED', 'EXPORTED', 'finance_l2@acme-mfg.com', 'FINANCE_L2', '{"batchNumber":"BATCH-ACME-001"}'),
              ($1, 'INVOICE', $2, 'PAID', 'EXPORTED', 'PAID', 'finance_l2@acme-mfg.com', 'FINANCE_L2', '{"paymentReference":"ACH-2026-1005"}')`,
      [ACME_TENANT_ID, inv9005Id]
    );
  }
  await seedAttachment(client, ACME_TENANT_ID, '11111111-5000-4111-8111-000000009005', inv9005Id, {
    invoiceNumber: 'INV-ACME-9005', vendorName: acmePOs[5].vendorName, poNumber: 'PO-2026-1006',
    totalCents: 150000, status: 'PAID (ACH-2026-1005)', lines: ['10 x GASKET-PN16 @ $150.00 = $1,500.00']
  });

  await client.query('COMMIT');
}

async function seedGlobex(client: PoolClient, passwordHash: string): Promise<void> {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [GLOBEX_TENANT_ID]);

  await client.query(
    `INSERT INTO tenant_policies
      (tenant_id, price_tolerance_bps, qty_tolerance_bps, amount_tolerance_cents, l1_max_cents, l2_max_cents)
     VALUES ($1, 200, 0, 5000, 500000, 2500000)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [GLOBEX_TENANT_ID]
  );

  await seedTenantUsers(client, GLOBEX_TENANT_ID, 'globex-logistics.com', '22222222', passwordHash);

  const globexVendors = [
    { id: '22222222-7000-4222-8222-000000000001', code: 'VND-GLX-01', name: 'Nordic Pallet Systems', taxId: 'EU-55-1200981', terms: 30, last4: '5512', status: 'ACTIVE' },
    { id: '22222222-7000-4222-8222-000000000002', code: 'VND-GLX-02', name: 'Vanguard Fleet Telematics', taxId: 'US-22-9044118', terms: 30, last4: '9044', status: 'ACTIVE' }
  ];

  for (const v of globexVendors) {
    await client.query(
      `INSERT INTO vendors (id, tenant_id, vendor_code, name, tax_id, payment_terms_days, bank_account_last4, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
      [v.id, GLOBEX_TENANT_ID, v.code, v.name, v.taxId, v.terms, v.last4, v.status]
    );
  }

  const globexPOs = [
    { id: '22222222-aaaa-4222-8222-000000000001', poNumber: 'PO-GLX-501', vendorId: globexVendors[0].id, vendorName: globexVendors[0].name, totalCents: 650000, status: 'RECEIVED', lineId: '22222222-bbbb-4222-8222-000000000001', sku: 'PALLET-EUR-HD', description: 'Heavy Duty EUR Composite Pallet', orderedQty: 100, unitPriceCents: 6500 },
    { id: '22222222-aaaa-4222-8222-000000000002', poNumber: 'PO-GLX-502', vendorId: globexVendors[1].id, vendorName: globexVendors[1].name, totalCents: 240000, status: 'RECEIVED', lineId: '22222222-bbbb-4222-8222-000000000002', sku: 'GPS-TRACKER-PRO', description: '4G Fleet OBD Telematics Unit', orderedQty: 20, unitPriceCents: 12000 }
  ];

  for (const po of globexPOs) {
    await client.query(
      `INSERT INTO purchase_orders (id, tenant_id, po_number, vendor_id, vendor_name, currency, total_cents, status)
       VALUES ($1, $2, $3, $4, $5, 'USD', $6, $7)
       ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id`,
      [po.id, GLOBEX_TENANT_ID, po.poNumber, po.vendorId, po.vendorName, po.totalCents, po.status]
    );
    await client.query(
      `INSERT INTO purchase_order_lines (id, tenant_id, purchase_order_id, sku, description, ordered_qty, unit_price_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
      [po.lineId, GLOBEX_TENANT_ID, po.id, po.sku, po.description, po.orderedQty, po.unitPriceCents]
    );
  }

  const globexGRs = [
    { id: '22222222-cccc-4222-8222-000000000001', poId: globexPOs[0].id, receiptNumber: 'GR-GLX-501', lineId: '22222222-dddd-4222-8222-000000000001', sku: 'PALLET-EUR-HD', qty: 100 },
    { id: '22222222-cccc-4222-8222-000000000002', poId: globexPOs[1].id, receiptNumber: 'GR-GLX-502', lineId: '22222222-dddd-4222-8222-000000000002', sku: 'GPS-TRACKER-PRO', qty: 20 }
  ];
  for (const gr of globexGRs) {
    await client.query(
      `INSERT INTO goods_receipts (id, tenant_id, purchase_order_id, receipt_number, received_by)
       VALUES ($1, $2, $3, $4, 'warehouse@globex-logistics.com') ON CONFLICT (id) DO NOTHING`,
      [gr.id, GLOBEX_TENANT_ID, gr.poId, gr.receiptNumber]
    );
    await client.query(
      `INSERT INTO goods_receipt_lines (id, tenant_id, goods_receipt_id, sku, received_qty)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
      [gr.lineId, GLOBEX_TENANT_ID, gr.id, gr.sku, gr.qty]
    );
  }

  const invGlx401Id = '22222222-eeee-4222-8222-000000000401';
  await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date)
     VALUES ($1, $2, $3, $4, 'INV-GLX-401', $5, 'USD', 650000, 'PENDING_APPROVAL', 'MATCHED', $6, 'FINANCE_L1', 'submitter@globex-logistics.com', $7::date, $8::date)
     ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id`,
    [
      invGlx401Id, GLOBEX_TENANT_ID, globexPOs[0].id, globexPOs[0].vendorId, globexPOs[0].vendorName,
      JSON.stringify({ matched: true, checkedAt: '2026-12-05T11:00:00.000Z', poTotalCents: 650000, invoiceTotalCents: 650000, discrepancies: [] }),
      offsetIsoDate(-12), offsetIsoDate(18)
    ]
  );
  await client.query(
    `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
     VALUES ('22222222-ffff-4222-8222-000000000401', $1, $2, 'PALLET-EUR-HD', $3, 100, 6500, 650000) ON CONFLICT (id) DO NOTHING`,
    [GLOBEX_TENANT_ID, invGlx401Id, globexPOs[0].description]
  );
  await client.query(
    `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status)
     VALUES ('22222222-1234-4222-8222-000000000401', $1, $2, 1, 'FINANCE_L1', 'PENDING'),
            ('22222222-1234-4222-8222-000000000402', $1, $2, 2, 'FINANCE_L2', 'PENDING')
     ON CONFLICT (id) DO NOTHING`,
    [GLOBEX_TENANT_ID, invGlx401Id]
  );
  if (!(await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [invGlx401Id])).rowCount) {
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, 'INVOICE', $2, 'SUBMITTED', NULL, 'PENDING_APPROVAL', 'submitter@globex-logistics.com', 'SUBMITTER', '{"matchStatus":"MATCHED"}')`,
      [GLOBEX_TENANT_ID, invGlx401Id]
    );
  }
  await seedAttachment(client, GLOBEX_TENANT_ID, '22222222-5000-4222-8222-000000000401', invGlx401Id, {
    invoiceNumber: 'INV-GLX-401', vendorName: globexPOs[0].vendorName, poNumber: 'PO-GLX-501',
    totalCents: 650000, status: 'PENDING_APPROVAL', lines: ['100 x PALLET-EUR-HD @ $65.00 = $6,500.00']
  });

  const invGlx402Id = '22222222-eeee-4222-8222-000000000402';
  await client.query(
    `INSERT INTO invoices
      (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents, status, match_status, match_summary, current_approval_level, submitted_by, rejection_reason, invoice_date, due_date)
     VALUES ($1, $2, $3, $4, 'INV-GLX-402', $5, 'USD', 240000, 'REJECTED', 'MATCHED', $6, NULL, 'submitter@globex-logistics.com', 'Duplicate billing cycle covered by prior annual contract.', $7::date, $8::date)
     ON CONFLICT (id) DO UPDATE SET vendor_id = EXCLUDED.vendor_id`,
    [
      invGlx402Id, GLOBEX_TENANT_ID, globexPOs[1].id, globexPOs[1].vendorId, globexPOs[1].vendorName,
      JSON.stringify({ matched: true, checkedAt: '2026-12-04T15:00:00.000Z', poTotalCents: 240000, invoiceTotalCents: 240000, discrepancies: [] }),
      offsetIsoDate(-20), offsetIsoDate(10)
    ]
  );
  await client.query(
    `INSERT INTO invoice_lines (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
     VALUES ('22222222-ffff-4222-8222-000000000402', $1, $2, 'GPS-TRACKER-PRO', $3, 20, 12000, 240000) ON CONFLICT (id) DO NOTHING`,
    [GLOBEX_TENANT_ID, invGlx402Id, globexPOs[1].description]
  );
  await client.query(
    `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status, acted_by, comment, acted_at)
     VALUES ('22222222-1234-4222-8222-000000000403', $1, $2, 1, 'FINANCE_L1', 'REJECTED', 'finance_l1@globex-logistics.com', 'Duplicate billing cycle covered by prior annual contract.', '2026-12-04T16:30:00.000Z') ON CONFLICT (id) DO NOTHING`,
    [GLOBEX_TENANT_ID, invGlx402Id]
  );
  if (!(await client.query('SELECT id FROM audit_logs WHERE entity_id = $1 LIMIT 1', [invGlx402Id])).rowCount) {
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, 'INVOICE', $2, 'SUBMITTED', NULL, 'PENDING_APPROVAL', 'submitter@globex-logistics.com', 'SUBMITTER', '{"matchStatus":"MATCHED"}'),
              ($1, 'INVOICE', $2, 'REJECTED', 'PENDING_APPROVAL', 'REJECTED', 'finance_l1@globex-logistics.com', 'FINANCE_L1', '{"reason":"Duplicate billing cycle covered by prior annual contract."}')`,
      [GLOBEX_TENANT_ID, invGlx402Id]
    );
  }
  await seedAttachment(client, GLOBEX_TENANT_ID, '22222222-5000-4222-8222-000000000402', invGlx402Id, {
    invoiceNumber: 'INV-GLX-402', vendorName: globexPOs[1].vendorName, poNumber: 'PO-GLX-502',
    totalCents: 240000, status: 'REJECTED', lines: ['20 x GPS-TRACKER-PRO @ $120.00 = $2,400.00']
  });

  await client.query('COMMIT');
}

export async function seedDatabase(connectionString?: string): Promise<void> {
  const url =
    connectionString ??
    process.env.MIGRATION_DATABASE_URL ??
    process.env.DATABASE_URL ??
    DEFAULT_MIGRATION_URL;

  const seedPool = new Pool({ connectionString: url });
  const client = await seedPool.connect();

  try {
    await client.query(
      `INSERT INTO tenants (id, slug, name) VALUES
        ($1, 'acme-mfg', 'Acme Manufacturing Corp'),
        ($2, 'globex-logistics', 'Globex Logistics Group')
       ON CONFLICT (id) DO NOTHING`,
      [ACME_TENANT_ID, GLOBEX_TENANT_ID]
    );

    const hasher = new ScryptPasswordHasher();
    const passwordHash = await hasher.hash('DemoPass123!');

    await seedAcme(client, passwordHash);
    await seedGlobex(client, passwordHash);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await seedPool.end();
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  seedDatabase()
    .then(() => {
      console.log('Database seeded successfully.');
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}

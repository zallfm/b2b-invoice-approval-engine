import { describe, expect, it } from 'vitest';
import { AdminUseCase } from '../../src/application/use-cases/admin.use-case.js';
import { InvoiceUseCase } from '../../src/application/use-cases/invoice.use-case.js';
import { PayoutUseCase } from '../../src/application/use-cases/payout.use-case.js';
import type {
  ApprovalStepRecord,
  AuditLogRecord,
  InvoiceRowRecord,
  PurchaseOrderDetailRecord,
  VendorRecord
} from '../../src/application/ports/repositories.js';
import type { JwtClaims } from '../../src/application/ports/security.js';
import type { TenantRepositories, TenantUnitOfWork } from '../../src/application/ports/unit-of-work.js';
import { DomainError } from '../../src/domain/errors.js';

function makeClaims(role: JwtClaims['role'], overrides: Partial<JwtClaims> = {}): JwtClaims {
  return {
    sub: `${role.toLowerCase()}@acme.test`,
    userId: 'user-1',
    email: `${role.toLowerCase()}@acme.test`,
    name: role,
    role,
    tenantId: 'tenant-1',
    iat: 1000,
    exp: 9999999999,
    ...overrides
  };
}

function createInMemoryHarness() {
  let seq = 0;
  const idGen = { newId: () => `id-${++seq}` };
  const hasher = {
    canonicalSha256: (payload: unknown) => JSON.stringify(payload)
  };
  const codec = {
    decodeBase64: (b64: string) => Uint8Array.from(Buffer.from(b64, 'base64'))
  };
  const webhooksEvents: Array<{ tenantId: string; eventType: string }> = [];
  const webhooks = {
    dispatchForTenant: async (tenantId: string, eventType: string) => {
      webhooksEvents.push({ tenantId, eventType });
    }
  };
  const passwordHasher = {
    hash: async (pw: string) => `scrypt:${pw}`,
    verify: async (pw: string, h: string) => h === `scrypt:${pw}`
  };

  const state = {
    po: {
      id: 'po-1',
      poNumber: 'PO-100',
      vendorId: 'vendor-1',
      vendorName: 'Acme Steel',
      currency: 'USD',
      totalCents: 100000,
      status: 'PARTIALLY_RECEIVED',
      createdAt: '2026-12-01T00:00:00.000Z',
      lines: [
        {
          id: 'pol-1',
          sku: 'SKU-1',
          description: 'Steel Plate',
          orderedQty: 10,
          unitPriceCents: 10000,
          receivedQty: 5,
          alreadyInvoicedQty: 0,
          remainingInvoicableQty: 5
        }
      ],
      goodsReceipts: []
    } as PurchaseOrderDetailRecord,
    vendor: {
      id: 'vendor-1',
      tenantId: 'tenant-1',
      vendorCode: 'VND-1',
      name: 'Acme Steel',
      taxId: 'TX-1',
      paymentTermsDays: 30,
      bankAccountLast4: '1234',
      status: 'ACTIVE',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    } as VendorRecord,
    invoices: new Map<string, InvoiceRowRecord>(),
    invoiceLines: new Map<string, Array<{ id: string; sku: string; description: string; invoicedQty: number; unitPriceCents: number; lineTotalCents: number }>>(),
    steps: new Map<string, ApprovalStepRecord[]>(),
    idem: new Map<string, { requestHash: string; responseStatus: number; responseBody: Record<string, unknown> }>(),
    audits: [] as AuditLogRecord[],
    users: new Map<string, { id: string; tenantId: string; email: string; name: string; role: JwtClaims['role']; passwordHash: string; isActive: boolean; createdAt: string; updatedAt: string }>(),
    batches: [] as Array<{ id: string; batchNumber: string; invoiceCount: number; totalCents: number; csvContent: string; exportedBy: string; createdAt: string }>
  };

  const repos = {
    policies: {
      findByTenantId: async () => ({
        tenantId: 'tenant-1',
        priceToleranceBps: 200,
        qtyToleranceBps: 0,
        amountToleranceCents: 5000,
        l1MaxCents: 500000,
        l2MaxCents: 2500000,
        updatedAt: '2026-12-01T00:00:00.000Z'
      })
    },
    vendors: {
      findById: async (id: string) => (id === state.vendor.id ? state.vendor : null),
      findByName: async (name: string) =>
        name.toLowerCase() === state.vendor.name.toLowerCase() ? state.vendor : null
    },
    purchaseOrders: {
      findDetailById: async (id: string) => (id === state.po.id ? state.po : null)
    },
    users: {
      findByEmail: async (email: string) => state.users.get(email) ?? null,
      create: async (input: {
        id: string;
        tenantId: string;
        email: string;
        name: string;
        role: JwtClaims['role'];
        passwordHash: string;
      }) => {
        const record = {
          ...input,
          isActive: true,
          createdAt: '2026-12-08T00:00:00.000Z',
          updatedAt: '2026-12-08T00:00:00.000Z'
        };
        state.users.set(input.email, record);
        const { passwordHash: _ph, ...safe } = record;
        return safe;
      }
    },
    invoices: {
      findIdempotencyKey: async (key: string) => state.idem.get(key) ?? null,
      saveIdempotencyKey: async (input: {
        idempotencyKey: string;
        requestHash: string;
        responseStatus: number;
        responseBody: Record<string, unknown>;
      }) => {
        state.idem.set(input.idempotencyKey, {
          requestHash: input.requestHash,
          responseStatus: input.responseStatus,
          responseBody: input.responseBody
        });
      },
      findActiveSignatures: async () => [],
      findAlreadyInvoicedByPo: async () => ({}),
      create: async (input: {
        id: string;
        purchaseOrderId: string;
        vendorId: string | null;
        invoiceNumber: string;
        vendorName: string;
        currency: string;
        totalCents: number;
        status: InvoiceRowRecord['status'];
        matchStatus: InvoiceRowRecord['matchStatus'];
        matchSummary: Record<string, unknown>;
        currentApprovalLevel: InvoiceRowRecord['currentApprovalLevel'];
        submittedBy: string;
        invoiceDate: string;
        dueDate: string;
        lines: Array<{ id: string; sku: string; description: string; invoicedQty: number; unitPriceCents: number; lineTotalCents: number }>;
        approvalSteps: Array<{ id: string; stepOrder: number; requiredRole: 'FINANCE_L1' | 'FINANCE_L2' | 'CFO' }>;
      }) => {
        state.invoices.set(input.id, {
          id: input.id,
          purchaseOrderId: input.purchaseOrderId,
          poNumber: state.po.poNumber,
          vendorId: input.vendorId,
          invoiceNumber: input.invoiceNumber,
          vendorName: input.vendorName,
          currency: input.currency,
          totalCents: input.totalCents,
          status: input.status,
          matchStatus: input.matchStatus,
          matchSummary: input.matchSummary,
          currentApprovalLevel: input.currentApprovalLevel,
          submittedBy: input.submittedBy,
          rejectionReason: null,
          invoiceDate: input.invoiceDate,
          dueDate: input.dueDate,
          paymentBatchId: null,
          paymentReference: null,
          paidAt: null,
          createdAt: '2026-12-08T00:00:00.000Z',
          updatedAt: '2026-12-08T00:00:00.000Z'
        });
        state.invoiceLines.set(input.id, input.lines);
        state.steps.set(
          input.id,
          input.approvalSteps.map((s) => ({
            ...s,
            status: 'PENDING',
            actedBy: null,
            comment: null,
            actedAt: null,
            createdAt: '2026-12-08T00:00:00.000Z'
          }))
        );
      },
      findRowForUpdate: async (id: string) => state.invoices.get(id) ?? null,
      findLines: async (id: string) => state.invoiceLines.get(id) ?? [],
      findApprovalSteps: async (id: string) => state.steps.get(id) ?? [],
      findAttachmentMeta: async () => null,
      updateAfterMatch: async (
        id: string,
        upd: {
          status: InvoiceRowRecord['status'];
          matchStatus: InvoiceRowRecord['matchStatus'];
          matchSummary: Record<string, unknown>;
          currentApprovalLevel: InvoiceRowRecord['currentApprovalLevel'];
        }
      ) => {
        const cur = state.invoices.get(id)!;
        state.invoices.set(id, { ...cur, ...upd });
      },
      skipPendingApprovalSteps: async (id: string) => {
        const list = state.steps.get(id) ?? [];
        state.steps.set(
          id,
          list.map((s) => (s.status === 'PENDING' ? { ...s, status: 'SKIPPED' } : s))
        );
      },
      addApprovalSteps: async (
        _tenantId: string,
        id: string,
        steps: Array<{ id: string; stepOrder: number; requiredRole: 'FINANCE_L1' | 'FINANCE_L2' | 'CFO' }>
      ) => {
        const cur = state.steps.get(id) ?? [];
        state.steps.set(id, [
          ...cur,
          ...steps.map((s) => ({
            ...s,
            status: 'PENDING' as const,
            actedBy: null,
            comment: null,
            actedAt: null,
            createdAt: '2026-12-08T00:00:00.000Z'
          }))
        ]);
      },
      findApprovedForExport: async () =>
        Array.from(state.invoices.values())
          .filter((i) => i.status === 'APPROVED')
          .map((i) => ({ ...i, vendorCode: state.vendor.vendorCode, bankAccountLast4: '1234' })),
      markExported: async (ids: string[], batchId: string) => {
        for (const id of ids) {
          const cur = state.invoices.get(id)!;
          state.invoices.set(id, { ...cur, status: 'EXPORTED', paymentBatchId: batchId });
        }
      }
    },
    paymentBatches: {
      create: async (input: {
        id: string;
        batchNumber: string;
        invoiceCount: number;
        totalCents: number;
        csvContent: string;
        exportedBy: string;
      }) => {
        const batch = { ...input, createdAt: '2026-12-08T00:00:00.000Z' };
        state.batches.push(batch);
        return batch;
      }
    },
    auditLogs: {
      append: async (input: Omit<AuditLogRecord, 'id' | 'createdAt' | 'fromStatus' | 'toStatus' | 'metadata'> & { fromStatus?: string | null; toStatus?: string | null; metadata?: Record<string, unknown> }) => {
        state.audits.push({
          id: state.audits.length + 1,
          entityType: input.entityType,
          entityId: input.entityId,
          action: input.action,
          fromStatus: input.fromStatus ?? null,
          toStatus: input.toStatus ?? null,
          actorId: input.actorId,
          actorRole: input.actorRole,
          metadata: input.metadata ?? {},
          createdAt: '2026-12-08T00:00:00.000Z'
        });
      },
      listByEntity: async (entityId: string) => state.audits.filter((a) => a.entityId === entityId)
    }
  } as unknown as TenantRepositories;

  const uow: TenantUnitOfWork = {
    tenants: {} as TenantUnitOfWork['tenants'],
    runInTenantTx: async (_tenantId, fn) => fn(repos)
  };

  return { state, uow, idGen, hasher, codec, webhooks, webhooksEvents, passwordHasher };
}

describe('Application Use Cases (In-Memory Clean Architecture Tests)', () => {
  it('submitInvoice creates DISCREPANCY_HOLD on partial GR and rematchInvoice promotes to PENDING_APPROVAL once GR arrives', async () => {
    const h = createInMemoryHarness();
    const useCase = new InvoiceUseCase(h.uow, h.idGen, h.hasher, h.codec, h.webhooks);

    const created = await useCase.createInvoice(
      'tenant-1',
      'idem-key-1234',
      {
        purchaseOrderId: 'po-1',
        invoiceNumber: 'INV-MEM-1',
        vendorName: 'Acme Steel',
        currency: 'USD',
        lines: [{ sku: 'SKU-1', invoicedQty: 10, unitPriceCents: 10000 }]
      },
      makeClaims('SUBMITTER')
    );

    const invData = created.body.data as { id: string; status: string; matchStatus: string };
    expect(invData.status).toBe('DISCREPANCY_HOLD');
    expect(invData.matchStatus).toBe('VARIANCE_DETECTED');
    expect(h.webhooksEvents.some((e) => e.eventType === 'invoice.discrepancy_hold')).toBe(true);

    // Warehouse receives remaining 5 units in-memory
    h.state.po.lines[0].receivedQty = 10;

    const rematched = await useCase.rematchInvoice('tenant-1', invData.id, makeClaims('SUBMITTER'));
    expect(rematched.data.status).toBe('PENDING_APPROVAL');
    expect(rematched.data.matchStatus).toBe('MATCHED');
    expect(rematched.data.currentApprovalLevel).toBe('FINANCE_L1');
    expect(h.webhooksEvents.some((e) => e.eventType === 'invoice.rematched')).toBe(true);
  });

  it('submitInvoice rejects blocked vendors and invalid attachment magic bytes', async () => {
    const h = createInMemoryHarness();
    const useCase = new InvoiceUseCase(h.uow, h.idGen, h.hasher, h.codec, h.webhooks);

    // Fake PDF magic bytes rejected before DB tx
    await expect(
      useCase.createInvoice(
        'tenant-1',
        'idem-bad-pdf',
        {
          purchaseOrderId: 'po-1',
          invoiceNumber: 'INV-BAD-PDF',
          vendorName: 'Acme Steel',
          currency: 'USD',
          lines: [{ sku: 'SKU-1', invoicedQty: 5, unitPriceCents: 10000 }],
          attachment: {
            fileName: 'fake.pdf',
            mimeType: 'application/pdf',
            contentBase64: Buffer.from('NOT-A-PDF').toString('base64')
          }
        },
        makeClaims('SUBMITTER')
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    // Blocked vendor returns 409 VENDOR_BLOCKED
    h.state.vendor.status = 'BLOCKED';
    await expect(
      useCase.createInvoice(
        'tenant-1',
        'idem-blk-vnd',
        {
          purchaseOrderId: 'po-1',
          invoiceNumber: 'INV-BLK-VND',
          vendorName: 'Acme Steel',
          currency: 'USD',
          lines: [{ sku: 'SKU-1', invoicedQty: 5, unitPriceCents: 10000 }]
        },
        makeClaims('SUBMITTER')
      )
    ).rejects.toMatchObject({ statusCode: 409, code: 'VENDOR_BLOCKED' });
  });

  it('exportApprovedBatch transitions APPROVED invoices to EXPORTED and creates CSV batch', async () => {
    const h = createInMemoryHarness();
    h.state.invoices.set('inv-app-1', {
      id: 'inv-app-1',
      purchaseOrderId: 'po-1',
      poNumber: 'PO-100',
      vendorId: 'vendor-1',
      invoiceNumber: 'INV-APP-1',
      vendorName: 'Acme Steel',
      currency: 'USD',
      totalCents: 50000,
      status: 'APPROVED',
      matchStatus: 'MATCHED',
      matchSummary: {},
      currentApprovalLevel: null,
      submittedBy: 'submitter@acme.test',
      rejectionReason: null,
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      paymentBatchId: null,
      paymentReference: null,
      paidAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    });

    const payout = new PayoutUseCase(h.uow, h.idGen, h.webhooks);

    // SUBMITTER cannot export
    await expect(
      payout.exportPaymentBatch('tenant-1', makeClaims('SUBMITTER'))
    ).rejects.toBeInstanceOf(DomainError);

    const res = await payout.exportPaymentBatch('tenant-1', makeClaims('FINANCE_L1'));
    expect(res.data.invoiceCount).toBe(1);
    expect(res.data.totalCents).toBe(50000);
    expect(res.data.csvContent).toContain('INV-APP-1');
    expect(h.state.invoices.get('inv-app-1')?.status).toBe('EXPORTED');
    expect(h.webhooksEvents.some((e) => e.eventType === 'payment_batch.exported')).toBe(true);
  });

  it('createUser enforces TENANT_ADMIN authorization, hashes password, and blocks duplicate email', async () => {
    const h = createInMemoryHarness();
    const admin = new AdminUseCase(h.uow, h.passwordHasher, h.idGen);

    await expect(
      admin.createUser('tenant-1', makeClaims('CFO'), {
        email: 'new@acme.test',
        name: 'New User',
        role: 'SUBMITTER',
        password: 'Password123!'
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    const created = await admin.createUser('tenant-1', makeClaims('TENANT_ADMIN'), {
      email: 'NewUser@acme.test',
      name: 'New User',
      role: 'WAREHOUSE',
      password: 'Password123!'
    });
    expect(created.data.email).toBe('newuser@acme.test');
    expect(h.state.users.get('newuser@acme.test')?.passwordHash).toBe('scrypt:Password123!');

    await expect(
      admin.createUser('tenant-1', makeClaims('TENANT_ADMIN'), {
        email: 'newuser@acme.test',
        name: 'Dup User',
        role: 'WAREHOUSE',
        password: 'Password123!'
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'DUPLICATE_USER_EMAIL' });
  });
});

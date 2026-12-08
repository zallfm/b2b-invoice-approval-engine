import { describe, expect, it } from 'vitest';
import { computeInvoiceAging } from '../../src/domain/aging.js';
import { AuditUseCase } from '../../src/application/use-cases/audit.use-case.js';
import { PayoutUseCase } from '../../src/application/use-cases/payout.use-case.js';
import type { TenantRepositories, TenantUnitOfWork } from '../../src/application/ports/unit-of-work.js';

describe('Invoice Aging & RFC-4180 CSV Export', () => {
  describe('computeInvoiceAging', () => {
    const today = '2026-12-08';

    it('classifies past due dates on active statuses as OVERDUE', () => {
      const aging = computeInvoiceAging('2026-12-04', 'PENDING_APPROVAL', today);
      expect(aging).toEqual({
        dueDate: '2026-12-04',
        daysUntilDue: -4,
        agingBucket: 'OVERDUE'
      });
    });

    it('classifies due dates within 0..3 days as DUE_SOON', () => {
      expect(computeInvoiceAging('2026-12-08', 'PENDING_APPROVAL', today).agingBucket).toBe('DUE_SOON');
      expect(computeInvoiceAging('2026-12-10', 'APPROVED', today).agingBucket).toBe('DUE_SOON');
      expect(computeInvoiceAging('2026-12-11', 'DISCREPANCY_HOLD', today).agingBucket).toBe('DUE_SOON');
    });

    it('classifies due dates > 3 days away as ON_TRACK', () => {
      const aging = computeInvoiceAging('2026-12-12', 'PENDING_APPROVAL', today);
      expect(aging).toEqual({
        dueDate: '2026-12-12',
        daysUntilDue: 4,
        agingBucket: 'ON_TRACK'
      });
    });

    it('classifies PAID and REJECTED invoices as SETTLED regardless of due date', () => {
      expect(computeInvoiceAging('2026-11-01', 'PAID', today).agingBucket).toBe('SETTLED');
      expect(computeInvoiceAging('2026-11-01', 'REJECTED', today).agingBucket).toBe('SETTLED');
    });
  });

  describe('RFC-4180 CSV Escaping & Formula-Injection Protection', () => {
    it('escapes commas, quotes, newlines, and spreadsheet formula prefixes in payment batch CSV', async () => {
      const createdBatches: Array<{ csvContent: string }> = [];
      const repos = {
        invoices: {
          findApprovedForExport: async () => [
            {
              id: 'inv-1',
              purchaseOrderId: 'po-1',
              poNumber: 'PO-1',
              vendorId: 'v-1',
              invoiceNumber: 'INV-CSV-1',
              vendorName: '=SUM(A1:A2), "Quoted" Inc.',
              vendorCode: 'VND-1',
              bankAccountLast4: '4821',
              currency: 'USD',
              totalCents: 320050,
              status: 'APPROVED' as const,
              matchStatus: 'MATCHED' as const,
              matchSummary: {},
              currentApprovalLevel: null,
              submittedBy: 'submitter@acme.com',
              rejectionReason: null,
              invoiceDate: '2026-12-01',
              dueDate: '2026-12-31',
              paymentBatchId: null,
              paymentReference: null,
              paidAt: null,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z'
            }
          ],
          markExported: async () => {}
        },
        paymentBatches: {
          create: async (input: { csvContent: string } & Record<string, unknown>) => {
            createdBatches.push({ csvContent: input.csvContent });
            return {
              id: String(input.id),
              batchNumber: String(input.batchNumber),
              invoiceCount: Number(input.invoiceCount),
              totalCents: Number(input.totalCents),
              csvContent: input.csvContent,
              exportedBy: String(input.exportedBy),
              createdAt: '2026-12-08T00:00:00.000Z'
            };
          }
        },
        auditLogs: {
          append: async () => {}
        }
      } as unknown as TenantRepositories;

      const uow: TenantUnitOfWork = {
        tenants: {} as TenantUnitOfWork['tenants'],
        runInTenantTx: async (_tenantId, fn) => fn(repos)
      };

      const payout = new PayoutUseCase(
        uow,
        { newId: () => 'batch-111111' },
        { dispatchForTenant: async () => {} }
      );

      const res = await payout.exportPaymentBatch('tenant-1', {
        sub: 'l1@acme.com',
        email: 'l1@acme.com',
        name: 'L1',
        role: 'FINANCE_L1',
        tenantId: 'tenant-1',
        iat: 1,
        exp: 9999999999
      });

      const lines = res.data.csvContent.split('\r\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe(
        'batchNumber,invoiceNumber,vendorCode,vendorName,bankAccountLast4,currency,amountDollars,invoiceDate,dueDate,poNumber'
      );
      expect(lines[1]).toContain('"\'=SUM(A1:A2), ""Quoted"" Inc."');
      expect(lines[1]).toContain(',3200.50,');
    });

    it('exports audit logs as RFC-4180 CSV with CRLF line endings', async () => {
      const repos = {
        auditLogs: {
          listTenant: async () => [
            {
              id: 1,
              entityType: 'INVOICE',
              entityId: 'inv-1',
              action: 'APPROVED',
              fromStatus: 'PENDING_APPROVAL',
              toStatus: 'APPROVED',
              actorId: 'cfo@acme.com',
              actorRole: 'CFO',
              metadata: { comment: 'Looks good, ship it' },
              createdAt: '2026-12-08T00:00:00.000Z'
            }
          ]
        }
      } as unknown as TenantRepositories;

      const uow: TenantUnitOfWork = {
        tenants: {} as TenantUnitOfWork['tenants'],
        runInTenantTx: async (_tenantId, fn) => fn(repos)
      };

      const audit = new AuditUseCase(uow);
      const out = await audit.listTenantAuditLogs('tenant-1', { format: 'csv' });
      expect(out.format).toBe('csv');
      if (out.format === 'csv') {
        const rows = out.csv.split('\r\n');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toContain('entityType,entityId,action');
        expect(rows[1]).toContain('""Looks good, ship it""');
      }
    });
  });
});

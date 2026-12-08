import { notFoundError } from '../../domain/errors.js';
import { AuditLogRecord } from '../ports/repositories.js';
import { TenantUnitOfWork } from '../ports/unit-of-work.js';

export interface ListAuditLogsQuery {
  entityType?: string;
  action?: string;
  actorRole?: string;
  format?: 'json' | 'csv';
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function auditLogsToCsv(logs: AuditLogRecord[]): string {
  const header = [
    'id',
    'createdAt',
    'entityType',
    'entityId',
    'action',
    'fromStatus',
    'toStatus',
    'actorId',
    'actorRole',
    'metadata'
  ].join(',');

  const lines = logs.map((l) =>
    [
      l.id,
      l.createdAt,
      l.entityType,
      l.entityId,
      l.action,
      l.fromStatus ?? '',
      l.toStatus ?? '',
      l.actorId,
      l.actorRole,
      JSON.stringify(l.metadata)
    ]
      .map((cell) => escapeCsvCell(String(cell)))
      .join(',')
  );

  return [header, ...lines].join('\r\n');
}

export class AuditUseCase {
  constructor(private readonly uow: TenantUnitOfWork) {}

  async getInvoiceAuditLogs(tenantId: string, invoiceId: string) {
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) {
        throw notFoundError('Invoice not found');
      }
      return { data: await repos.auditLogs.listByEntity(invoiceId) };
    });
  }

  async listTenantAuditLogs(tenantId: string, query: ListAuditLogsQuery) {
    const logs = await this.uow.runInTenantTx(tenantId, (repos) =>
      repos.auditLogs.listTenant({
        entityType: query.entityType,
        action: query.action,
        actorRole: query.actorRole
      })
    );

    if (query.format === 'csv') {
      return { format: 'csv' as const, csv: auditLogsToCsv(logs) };
    }
    return { format: 'json' as const, data: logs };
  }
}

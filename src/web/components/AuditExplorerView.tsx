import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Download, ScrollText } from 'lucide-react';
import {
  ApiError,
  AuditLogEntry,
  AuthSession,
  ROLES,
  downloadAuditLogsCsv,
  fetchAuditLogs,
  formatDateTime,
  triggerDownload,
} from '../api';
import { DataTable, DataTableColumn, DataTableFilter } from './DataTable';

interface AuditExplorerViewProps {
  session: AuthSession;
  refreshTick?: number;
}

const ENTITY_TYPES = [
  'INVOICE',
  'APPROVAL_STEP',
  'PURCHASE_ORDER',
  'GOODS_RECEIPT',
  'PAYMENT_BATCH',
  'VENDOR',
  'POLICY',
  'USER',
  'WEBHOOK',
];

export function AuditExplorerView({ session, refreshTick = 0 }: AuditExplorerViewProps) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [entityType, setEntityType] = useState('');
  const [actorRole, setActorRole] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await fetchAuditLogs(session, {
        entityType: entityType || undefined,
        actorRole: actorRole || undefined,
      });
      setLogs(items);
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load audit logs'
      );
    } finally {
      setLoading(false);
    }
  }, [session, entityType, actorRole]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs, refreshTick]);

  const handleDownloadCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const csv = await downloadAuditLogsCsv(session, {
        entityType: entityType || undefined,
        actorRole: actorRole || undefined,
      });
      triggerDownload(
        `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
        'text/csv;charset=utf-8'
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to export audit CSV'
      );
    } finally {
      setExporting(false);
    }
  };

  const filters: DataTableFilter[] = [
    {
      id: 'audit-entity-type',
      label: 'Filter by entity type',
      value: entityType,
      onChange: setEntityType,
      options: [
        { label: 'All Entities', value: '' },
        ...ENTITY_TYPES.map((t) => ({ label: t, value: t })),
      ],
    },
    {
      id: 'audit-actor-role',
      label: 'Filter by actor role',
      value: actorRole,
      onChange: setActorRole,
      options: [
        { label: 'All Roles', value: '' },
        ...ROLES.map((r) => ({ label: r.label, value: r.id })),
        { label: 'SYSTEM', value: 'SYSTEM' },
      ],
    },
  ];

  const columns: DataTableColumn<AuditLogEntry>[] = [
    {
      id: 'createdAt',
      header: 'Timestamp',
      sortAccessor: (log) => log.createdAt,
      render: (log) => (
        <span className="font-mono text-[11px] text-slate-500">
          {formatDateTime(log.createdAt)}
        </span>
      ),
    },
    {
      id: 'entityType',
      header: 'Entity',
      sortAccessor: (log) => `${log.entityType}:${log.entityId}`,
      render: (log) => (
        <div>
          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
            {log.entityType}
          </span>
          <div className="mt-0.5 font-mono text-[10px] text-slate-400">
            {log.entityId.slice(0, 8)}…
          </div>
        </div>
      ),
    },
    {
      id: 'action',
      header: 'Action',
      sortAccessor: (log) => log.action,
      render: (log) => <span className="font-mono font-medium text-slate-900">{log.action}</span>,
    },
    {
      id: 'transition',
      header: 'Transition',
      render: (log) =>
        log.fromStatus || log.toStatus ? (
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            <span className="text-slate-400">{log.fromStatus ?? 'NONE'}</span>
            <ArrowRight className="h-3 w-3 text-slate-300" />
            <span className="font-semibold text-slate-800">{log.toStatus ?? 'NONE'}</span>
          </span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      id: 'actorId',
      header: 'Actor',
      sortAccessor: (log) => log.actorId,
      render: (log) => (
        <div>
          <div className="font-medium text-slate-800">{log.actorId}</div>
          <div className="font-mono text-[10px] text-slate-400">{log.actorRole}</div>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Immutable Audit Trail Explorer</h2>
        <p className="text-xs text-slate-500">
          Append-only PostgreSQL ledger protected by ERRCODE 42501 mutation triggers.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <DataTable<AuditLogEntry>
        storageKey="audit-table"
        data={logs}
        columns={columns}
        getRowId={(log) => String(log.id)}
        loading={loading}
        defaultPageSize={10}
        defaultSortBy="createdAt"
        defaultSortDir="desc"
        searchPlaceholder="Search action, actor, or entity ID…"
        searchAccessor={(log) =>
          `${log.action} ${log.actorId} ${log.actorRole} ${log.entityType} ${log.entityId} ${log.fromStatus ?? ''} ${log.toStatus ?? ''}`
        }
        filters={filters}
        onResetFilters={() => {
          setEntityType('');
          setActorRole('');
        }}
        toolbarActions={
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={exporting}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exporting…' : 'Export Audit CSV'}
          </button>
        }
        emptyIcon={<ScrollText className="h-5 w-5" />}
        emptyTitle="No matching audit events"
        emptySubtitle="Adjust filters or search terms to inspect ledger records."
      />
    </div>
  );
}

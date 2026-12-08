import {
  AuditLogRepository,
  InvoiceRepository,
  PaymentBatchRepository,
  PolicyRepository,
  PurchaseOrderRepository,
  TenantRepository,
  UserRepository,
  VendorRepository,
  WebhookRepository
} from './repositories.js';

export interface TenantRepositories {
  tenants: TenantRepository;
  policies: PolicyRepository;
  users: UserRepository;
  vendors: VendorRepository;
  purchaseOrders: PurchaseOrderRepository;
  invoices: InvoiceRepository;
  paymentBatches: PaymentBatchRepository;
  auditLogs: AuditLogRepository;
  webhooks: WebhookRepository;
}

export interface TenantUnitOfWork {
  tenants: TenantRepository;
  runInTenantTx<T>(
    tenantId: string,
    fn: (repos: TenantRepositories) => Promise<T>,
    advisoryLockKey?: string
  ): Promise<T>;
}

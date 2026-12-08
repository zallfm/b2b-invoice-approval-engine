import type { Pool } from 'pg';
import { AdminUseCase } from './application/use-cases/admin.use-case.js';
import { AuditUseCase } from './application/use-cases/audit.use-case.js';
import { AuthUseCase } from './application/use-cases/auth.use-case.js';
import { InvoiceUseCase } from './application/use-cases/invoice.use-case.js';
import { PayoutUseCase } from './application/use-cases/payout.use-case.js';
import { ProcurementUseCase } from './application/use-cases/procurement.use-case.js';
import { VendorUseCase } from './application/use-cases/vendor.use-case.js';
import {
  HmacJwtService,
  NodeBinaryCodec,
  NodeIdGenerator,
  Sha256PayloadHasher
} from './infrastructure/crypto/hmac-jwt-service.js';
import { ScryptPasswordHasher } from './infrastructure/crypto/scrypt-password-hasher.js';
import { pool as defaultPool } from './infrastructure/persistence/pg-pool.js';
import { PgTenantUnitOfWork } from './infrastructure/persistence/pg-unit-of-work.js';
import { HttpWebhookDispatcher } from './infrastructure/webhooks/http-webhook-dispatcher.js';
import { createAuthPreHandler } from './interfaces/http/auth-middleware.js';

export function createContainer(customPool?: Pool) {
  const dbPool = customPool ?? defaultPool;
  const jwtSecret = process.env.JWT_SECRET ?? 'local-dev-jwt-secret-change-in-production';
  const demoAuthEnabled = process.env.ENABLE_DEMO_AUTH !== 'false';

  const uow = new PgTenantUnitOfWork(dbPool);
  const passwordHasher = new ScryptPasswordHasher();
  const tokenService = new HmacJwtService(jwtSecret);
  const idGen = new NodeIdGenerator();
  const payloadHasher = new Sha256PayloadHasher();
  const binaryCodec = new NodeBinaryCodec();
  const webhookDispatcher = new HttpWebhookDispatcher(dbPool);

  return {
    pool: dbPool,
    requireAuth: createAuthPreHandler(tokenService),
    authUseCase: new AuthUseCase(uow, passwordHasher, tokenService, idGen, demoAuthEnabled),
    adminUseCase: new AdminUseCase(uow, passwordHasher, idGen),
    vendorUseCase: new VendorUseCase(uow, idGen),
    procurementUseCase: new ProcurementUseCase(uow, idGen),
    invoiceUseCase: new InvoiceUseCase(uow, idGen, payloadHasher, binaryCodec, webhookDispatcher),
    payoutUseCase: new PayoutUseCase(uow, idGen, webhookDispatcher),
    auditUseCase: new AuditUseCase(uow)
  };
}

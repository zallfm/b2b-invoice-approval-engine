import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { AuditUseCase } from '../../../application/use-cases/audit.use-case.js';
import { InvoiceUseCase } from '../../../application/use-cases/invoice.use-case.js';
import { PayoutUseCase } from '../../../application/use-cases/payout.use-case.js';
import { parseUuidParam } from '../auth-middleware.js';
import {
  approveBodySchema,
  attachmentBodySchema,
  createInvoiceBodySchema,
  escalateBodySchema,
  exportBatchBodySchema,
  idempotencyKeySchema,
  listInvoicesQuerySchema,
  markPaidBodySchema,
  rejectBodySchema
} from '../schemas.js';

export function registerInvoiceRoutes(
  app: FastifyInstance,
  invoiceUseCase: InvoiceUseCase,
  payoutUseCase: PayoutUseCase,
  auditUseCase: AuditUseCase,
  requireAuth: preHandlerHookHandler
): void {
  app.post('/api/v1/invoices', { preHandler: requireAuth }, async (request, reply) => {
    const rawKey = request.headers['idempotency-key'];
    const key = idempotencyKeySchema.parse(Array.isArray(rawKey) ? rawKey[0] : rawKey);
    const body = createInvoiceBodySchema.parse(request.body);
    const result = await invoiceUseCase.createInvoice(request.tenantId, key, body, request.auth);
    if (result.replayed) {
      reply.header('Idempotent-Replayed', 'true');
    }
    return reply.code(result.statusCode).send(result.body);
  });

  app.get('/api/v1/invoices', { preHandler: requireAuth }, async (request) => {
    const query = listInvoicesQuerySchema.parse(request.query);
    return invoiceUseCase.listInvoices(request.tenantId, request.auth.role, query);
  });

  app.get('/api/v1/invoices/:id', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return invoiceUseCase.getInvoice(request.tenantId, parseUuidParam(id));
  });

  app.post('/api/v1/invoices/:id/attachment', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = attachmentBodySchema.parse(request.body);
    return invoiceUseCase.uploadAttachment(request.tenantId, parseUuidParam(id), request.auth, body);
  });

  app.get('/api/v1/invoices/:id/attachment', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await invoiceUseCase.getAttachment(request.tenantId, parseUuidParam(id));
    const safeName = file.fileName.replace(/["\r\n]/g, '_');
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Disposition', `inline; filename="${safeName}"`);
    return reply.code(200).send(Buffer.from(file.content));
  });

  app.post('/api/v1/invoices/:id/rematch', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return invoiceUseCase.rematchInvoice(request.tenantId, parseUuidParam(id), request.auth);
  });

  app.post('/api/v1/invoices/:id/approve', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = approveBodySchema.parse(request.body);
    return invoiceUseCase.approveInvoice(
      request.tenantId,
      parseUuidParam(id),
      request.auth,
      body.comment
    );
  });

  app.post('/api/v1/invoices/:id/reject', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = rejectBodySchema.parse(request.body);
    return invoiceUseCase.rejectInvoice(
      request.tenantId,
      parseUuidParam(id),
      request.auth,
      body.reason
    );
  });

  app.post('/api/v1/invoices/:id/escalate', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = escalateBodySchema.parse(request.body);
    return invoiceUseCase.escalateInvoice(
      request.tenantId,
      parseUuidParam(id),
      request.auth,
      body.reason
    );
  });

  app.post('/api/v1/invoices/export', { preHandler: requireAuth }, async (request, reply) => {
    const body = exportBatchBodySchema.parse(request.body);
    const result = await payoutUseCase.exportPaymentBatch(
      request.tenantId,
      request.auth,
      body.invoiceIds
    );
    return reply.code(201).send(result);
  });

  app.get('/api/v1/payment-batches', { preHandler: requireAuth }, async (request) =>
    payoutUseCase.listPaymentBatches(request.tenantId)
  );

  app.post('/api/v1/invoices/:id/mark-paid', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = markPaidBodySchema.parse(request.body);
    return payoutUseCase.markInvoicePaid(
      request.tenantId,
      parseUuidParam(id),
      request.auth,
      body
    );
  });

  app.get('/api/v1/invoices/:id/audit-logs', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return auditUseCase.getInvoiceAuditLogs(request.tenantId, parseUuidParam(id));
  });
}

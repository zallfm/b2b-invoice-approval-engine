import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { AdminUseCase } from '../../../application/use-cases/admin.use-case.js';
import { AuditUseCase } from '../../../application/use-cases/audit.use-case.js';
import { parseUuidParam } from '../auth-middleware.js';
import {
  createUserBodySchema,
  createWebhookBodySchema,
  listAuditLogsQuerySchema,
  updatePolicyBodySchema,
  updateUserBodySchema
} from '../schemas.js';

export function registerAdminRoutes(
  app: FastifyInstance,
  adminUseCase: AdminUseCase,
  auditUseCase: AuditUseCase,
  requireAuth: preHandlerHookHandler
): void {
  app.get('/api/v1/policies', { preHandler: requireAuth }, async (request) =>
    adminUseCase.getPolicy(request.tenantId)
  );

  app.put('/api/v1/policies', { preHandler: requireAuth }, async (request) => {
    const body = updatePolicyBodySchema.parse(request.body);
    return adminUseCase.updatePolicy(request.tenantId, request.auth, body);
  });

  app.get('/api/v1/users', { preHandler: requireAuth }, async (request) =>
    adminUseCase.listUsers(request.tenantId, request.auth)
  );

  app.post('/api/v1/users', { preHandler: requireAuth }, async (request, reply) => {
    const body = createUserBodySchema.parse(request.body);
    const result = await adminUseCase.createUser(request.tenantId, request.auth, body);
    return reply.code(201).send(result);
  });

  app.patch('/api/v1/users/:id', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = updateUserBodySchema.parse(request.body);
    return adminUseCase.updateUser(request.tenantId, request.auth, parseUuidParam(id), body);
  });

  app.get('/api/v1/webhooks', { preHandler: requireAuth }, async (request) =>
    adminUseCase.listWebhooks(request.tenantId, request.auth)
  );

  app.post('/api/v1/webhooks', { preHandler: requireAuth }, async (request, reply) => {
    const body = createWebhookBodySchema.parse(request.body);
    const result = await adminUseCase.createWebhook(request.tenantId, request.auth, body);
    return reply.code(201).send(result);
  });

  app.delete('/api/v1/webhooks/:id', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return adminUseCase.deleteWebhook(request.tenantId, request.auth, parseUuidParam(id));
  });

  app.get('/api/v1/webhooks/deliveries', { preHandler: requireAuth }, async (request) =>
    adminUseCase.listWebhookDeliveries(request.tenantId, request.auth)
  );

  app.get('/api/v1/audit-logs', { preHandler: requireAuth }, async (request, reply) => {
    const query = listAuditLogsQuerySchema.parse(request.query);
    const result = await auditUseCase.listTenantAuditLogs(request.tenantId, query);
    if (result.format === 'csv') {
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="audit-logs.csv"');
      return reply.code(200).send(result.csv);
    }
    return { data: result.data };
  });
}

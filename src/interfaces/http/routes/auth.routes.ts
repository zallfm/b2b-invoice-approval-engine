import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { Pool } from 'pg';
import { AuthUseCase } from '../../../application/use-cases/auth.use-case.js';
import { loginBodySchema, mockTokenBodySchema, provisionTenantBodySchema } from '../schemas.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  authUseCase: AuthUseCase,
  requireAuth: preHandlerHookHandler,
  pool: Pool
): void {
  app.get('/health', async (_request, reply) => {
    try {
      await pool.query('SELECT 1');
      return reply.code(200).send({
        status: 'ok',
        database: 'ok',
        timestamp: new Date().toISOString()
      });
    } catch {
      return reply.code(503).send({
        status: 'ok',
        database: 'error',
        timestamp: new Date().toISOString()
      });
    }
  });

  app.get('/api/v1/tenants', async () => authUseCase.listTenants());

  app.post('/api/v1/tenants', async (request, reply) => {
    const body = provisionTenantBodySchema.parse(request.body);
    const result = await authUseCase.provisionTenant(body);
    return reply.code(201).send(result);
  });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const body = loginBodySchema.parse(request.body);
    const result = await authUseCase.login(body);
    return reply.code(200).send(result);
  });

  app.post('/api/v1/auth/mock-token', async (request, reply) => {
    const body = mockTokenBodySchema.parse(request.body);
    const result = await authUseCase.issueMockToken(body);
    return reply.code(200).send(result);
  });

  app.get('/api/v1/auth/me', { preHandler: requireAuth }, async (request) =>
    authUseCase.getMe(request.auth)
  );
}

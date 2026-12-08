import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { VendorUseCase } from '../../../application/use-cases/vendor.use-case.js';
import { parseUuidParam } from '../auth-middleware.js';
import { createVendorBodySchema, updateVendorBodySchema } from '../schemas.js';

export function registerVendorRoutes(
  app: FastifyInstance,
  vendorUseCase: VendorUseCase,
  requireAuth: preHandlerHookHandler
): void {
  app.get('/api/v1/vendors', { preHandler: requireAuth }, async (request) =>
    vendorUseCase.listVendors(request.tenantId)
  );

  app.post('/api/v1/vendors', { preHandler: requireAuth }, async (request, reply) => {
    const body = createVendorBodySchema.parse(request.body);
    const result = await vendorUseCase.createVendor(request.tenantId, request.auth, body);
    return reply.code(201).send(result);
  });

  app.patch('/api/v1/vendors/:id', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const body = updateVendorBodySchema.parse(request.body);
    return vendorUseCase.updateVendor(request.tenantId, request.auth, parseUuidParam(id), body);
  });
}

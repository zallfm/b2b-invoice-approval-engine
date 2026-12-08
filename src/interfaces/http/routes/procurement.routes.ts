import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { ProcurementUseCase } from '../../../application/use-cases/procurement.use-case.js';
import { parseUuidParam } from '../auth-middleware.js';
import { createGoodsReceiptBodySchema, createPurchaseOrderBodySchema } from '../schemas.js';

export function registerProcurementRoutes(
  app: FastifyInstance,
  procurementUseCase: ProcurementUseCase,
  requireAuth: preHandlerHookHandler
): void {
  app.get('/api/v1/purchase-orders', { preHandler: requireAuth }, async (request) =>
    procurementUseCase.listPurchaseOrders(request.tenantId)
  );

  app.get('/api/v1/purchase-orders/:id', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return procurementUseCase.getPurchaseOrder(request.tenantId, parseUuidParam(id));
  });

  app.post('/api/v1/purchase-orders', { preHandler: requireAuth }, async (request, reply) => {
    const body = createPurchaseOrderBodySchema.parse(request.body);
    const result = await procurementUseCase.createPurchaseOrder(
      request.tenantId,
      request.auth,
      body
    );
    return reply.code(201).send(result);
  });

  app.post(
    '/api/v1/purchase-orders/:id/goods-receipts',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = createGoodsReceiptBodySchema.parse(request.body);
      const result = await procurementUseCase.createGoodsReceipt(
        request.tenantId,
        parseUuidParam(id),
        request.auth,
        body
      );
      return reply.code(201).send(result);
    }
  );
}

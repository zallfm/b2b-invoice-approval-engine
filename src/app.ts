import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { FastifyInstance } from 'fastify';
import { parse as parseYaml } from 'yaml';
import { createContainer } from './container.js';
import { registerErrorHandler } from './interfaces/http/error-handler.js';
import { registerAdminRoutes } from './interfaces/http/routes/admin.routes.js';
import { registerAuthRoutes } from './interfaces/http/routes/auth.routes.js';
import { registerInvoiceRoutes } from './interfaces/http/routes/invoice.routes.js';
import { registerProcurementRoutes } from './interfaces/http/routes/procurement.routes.js';
import { registerVendorRoutes } from './interfaces/http/routes/vendor.routes.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    bodyLimit: 8 * 1024 * 1024
  });

  await app.register(cors, {
    origin: true,
    exposedHeaders: ['Idempotent-Replayed']
  });

  const openApiPath = path.resolve(process.cwd(), 'docs', '02-system-analysis', 'openapi.yaml');
  if (existsSync(openApiPath)) {
    const document = parseYaml(readFileSync(openApiPath, 'utf8'));
    await app.register(swagger, {
      mode: 'static',
      specification: { document }
    });
  } else {
    await app.register(swagger, {
      openapi: {
        openapi: '3.1.0',
        info: {
          title: 'B2B Invoice Reconciliation & Approval Engine API',
          version: '2.0.0'
        }
      }
    });
  }

  await app.register(swaggerUi, { routePrefix: '/docs' });

  registerErrorHandler(app);

  const c = createContainer();
  registerAuthRoutes(app, c.authUseCase, c.requireAuth, c.pool);
  registerAdminRoutes(app, c.adminUseCase, c.auditUseCase, c.requireAuth);
  registerVendorRoutes(app, c.vendorUseCase, c.requireAuth);
  registerProcurementRoutes(app, c.procurementUseCase, c.requireAuth);
  registerInvoiceRoutes(app, c.invoiceUseCase, c.payoutUseCase, c.auditUseCase, c.requireAuth);

  const publicDir = path.resolve(process.cwd(), 'dist', 'public');
  const hasPublicDir = existsSync(publicDir);

  if (hasPublicDir) {
    await app.register(fastifyStatic, { root: publicDir, prefix: '/' });
  }

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/') || request.url.startsWith('/docs')) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Route not found' }
      });
    }
    if (hasPublicDir && existsSync(path.join(publicDir, 'index.html'))) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({
      error: { code: 'NOT_FOUND', message: 'Route not found' }
    });
  });

  return app;
}

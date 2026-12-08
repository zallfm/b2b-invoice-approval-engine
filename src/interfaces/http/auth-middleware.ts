import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { JwtClaims, TokenService } from '../../application/ports/security.js';
import { validationError } from '../../domain/errors.js';
import { uuidSchema } from './schemas.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: JwtClaims;
    tenantId: string;
  }
}

export function createAuthPreHandler(tokenService: TokenService): preHandlerHookHandler {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Missing or invalid Bearer token' }
      });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const claims = tokenService.verify(token);
    if (!claims) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Invalid or expired Bearer token' }
      });
    }

    const rawTenantHeader = request.headers['x-tenant-id'];
    const tenantHeader = Array.isArray(rawTenantHeader) ? rawTenantHeader[0] : rawTenantHeader;
    if (!tenantHeader || !uuidSchema.safeParse(tenantHeader).success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'X-Tenant-ID header must be a valid UUID' }
      });
    }

    if (claims.tenantId !== tenantHeader) {
      return reply.code(403).send({
        error: { code: 'FORBIDDEN', message: 'Token tenantId does not match X-Tenant-ID header' }
      });
    }

    request.auth = claims;
    request.tenantId = tenantHeader;
  };
}

export function parseUuidParam(raw: string, name = 'id'): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw validationError(`Invalid UUID parameter: ${name}`);
  }
  return parsed.data;
}

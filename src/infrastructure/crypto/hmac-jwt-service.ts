import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BinaryCodec,
  IdGenerator,
  JwtClaims,
  PayloadHasher,
  TokenService
} from '../../application/ports/security.js';
import { Role, ROLES } from '../../domain/roles.js';

const VALID_ROLES = new Set<Role>(ROLES);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export class HmacJwtService implements TokenService {
  constructor(private readonly secret: string) {}

  sign(payload: Omit<JwtClaims, 'iat' | 'exp'>, ttlSeconds = 8 * 3600): string {
    const now = Math.floor(Date.now() / 1000);
    const claims: JwtClaims = { ...payload, iat: now, exp: now + ttlSeconds };
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signingInput = `${header}.${body}`;
    const sig = createHmac('sha256', this.secret).update(signingInput).digest('base64url');
    return `${signingInput}.${sig}`;
  }

  verify(token: string): JwtClaims | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [header, body, sig] = parts;
    const expectedSig = createHmac('sha256', this.secret).update(`${header}.${body}`).digest();
    const actualSig = Buffer.from(sig, 'base64url');
    if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<JwtClaims>;
      const now = Math.floor(Date.now() / 1000);
      if (
        typeof parsed.sub !== 'string' ||
        typeof parsed.email !== 'string' ||
        typeof parsed.name !== 'string' ||
        typeof parsed.tenantId !== 'string' ||
        !UUID_REGEX.test(parsed.tenantId) ||
        !parsed.role ||
        !VALID_ROLES.has(parsed.role) ||
        typeof parsed.exp !== 'number' ||
        parsed.exp <= now
      ) {
        return null;
      }
      return parsed as JwtClaims;
    } catch {
      return null;
    }
  }
}

export class Sha256PayloadHasher implements PayloadHasher {
  canonicalSha256(payload: unknown): string {
    return createHash('sha256').update(JSON.stringify(canonicalize(payload))).digest('hex');
  }
}

export class NodeIdGenerator implements IdGenerator {
  newId(): string {
    return randomUUID();
  }
}

export class NodeBinaryCodec implements BinaryCodec {
  decodeBase64(input: string): Uint8Array {
    const clean = input.includes(',') ? input.slice(input.indexOf(',') + 1) : input;
    return Buffer.from(clean.trim(), 'base64');
  }
}

import { Role } from '../../domain/roles.js';

export interface JwtClaims {
  sub: string;
  userId?: string;
  email: string;
  name: string;
  role: Role;
  tenantId: string;
  iat: number;
  exp: number;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, storedHash: string): Promise<boolean>;
}

export interface TokenService {
  sign(payload: Omit<JwtClaims, 'iat' | 'exp'>, ttlSeconds?: number): string;
  verify(token: string): JwtClaims | null;
}

export interface IdGenerator {
  newId(): string;
}

export interface PayloadHasher {
  canonicalSha256(payload: unknown): string;
}

export interface BinaryCodec {
  decodeBase64(input: string): Uint8Array;
}

export interface WebhookDispatcher {
  dispatchForTenant(
    tenantId: string,
    eventType: string,
    payload: Record<string, unknown>
  ): Promise<void>;
}

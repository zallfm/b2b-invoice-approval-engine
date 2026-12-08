import { conflictError, forbiddenError, notFoundError, unauthorizedError } from '../../domain/errors.js';
import { Role } from '../../domain/roles.js';
import { IdGenerator, JwtClaims, PasswordHasher, TokenService } from '../ports/security.js';
import { TenantUnitOfWork } from '../ports/unit-of-work.js';

export interface ProvisionTenantInput {
  slug: string;
  name: string;
  adminEmail: string;
  adminName: string;
  adminPassword: string;
}

export interface LoginInput {
  tenantId: string;
  email: string;
  password: string;
}

export interface MockTokenInput {
  tenantId: string;
  role: Role;
  email?: string;
  name?: string;
}

export class AuthUseCase {
  constructor(
    private readonly uow: TenantUnitOfWork,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
    private readonly idGen: IdGenerator,
    private readonly demoAuthEnabled: boolean
  ) {}

  async listTenants() {
    return { data: await this.uow.tenants.list() };
  }

  async provisionTenant(input: ProvisionTenantInput) {
    const existingTenants = await this.uow.tenants.list();
    if (existingTenants.some((t) => t.slug === input.slug)) {
      throw conflictError('DUPLICATE_TENANT_SLUG', `Tenant slug "${input.slug}" already exists`);
    }

    const tenantId = this.idGen.newId();
    const tenant = await this.uow.tenants.create({
      id: tenantId,
      slug: input.slug,
      name: input.name
    });

    const passwordHash = await this.passwordHasher.hash(input.adminPassword);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      await repos.policies.insertDefault(tenantId);
      const admin = await repos.users.create({
        id: this.idGen.newId(),
        tenantId,
        email: input.adminEmail.toLowerCase(),
        name: input.adminName,
        role: 'TENANT_ADMIN',
        passwordHash
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'USER',
        entityId: admin.id,
        action: 'TENANT_PROVISIONED',
        actorId: admin.email,
        actorRole: 'TENANT_ADMIN',
        metadata: { slug: tenant.slug, name: tenant.name }
      });
      return { data: { tenant, admin } };
    });
  }

  async login(input: LoginInput) {
    const tenant = await this.uow.tenants.findById(input.tenantId);
    if (!tenant) {
      throw notFoundError('Tenant not found');
    }

    const user = await this.uow.runInTenantTx(tenant.id, (repos) =>
      repos.users.findByEmail(input.email.trim().toLowerCase())
    );
    if (!user) {
      throw unauthorizedError('Invalid email or password');
    }
    if (!user.isActive) {
      throw forbiddenError('USER_INACTIVE', 'User account is deactivated');
    }

    const valid = await this.passwordHasher.verify(input.password, user.passwordHash);
    if (!valid) {
      throw unauthorizedError('Invalid email or password');
    }

    const claimsPayload = {
      sub: user.email,
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      tenantId: tenant.id
    };
    return {
      token: this.tokenService.sign(claimsPayload),
      user: claimsPayload,
      expiresIn: '8h'
    };
  }

  async issueMockToken(input: MockTokenInput) {
    if (!this.demoAuthEnabled) {
      throw forbiddenError('DEMO_AUTH_DISABLED', 'Demo mock token issuance is disabled');
    }
    const tenant = await this.uow.tenants.findById(input.tenantId);
    if (!tenant) {
      throw notFoundError('Tenant not found');
    }

    const rolePrefix = input.role === 'TENANT_ADMIN' ? 'admin' : input.role.toLowerCase();
    const email = input.email ?? `${rolePrefix}@${tenant.slug}.com`;
    const name = input.name ?? `${input.role} (${tenant.slug})`;
    const user = {
      sub: email,
      email,
      name,
      role: input.role,
      tenantId: tenant.id
    };
    return {
      token: this.tokenService.sign(user),
      user,
      expiresIn: '8h'
    };
  }

  async getMe(claims: JwtClaims) {
    return {
      user: {
        sub: claims.sub,
        userId: claims.userId,
        email: claims.email,
        name: claims.name,
        role: claims.role,
        tenantId: claims.tenantId
      }
    };
  }
}

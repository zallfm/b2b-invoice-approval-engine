import { conflictError, forbiddenError, notFoundError } from '../../domain/errors.js';
import { Role } from '../../domain/roles.js';
import { IdGenerator, JwtClaims, PasswordHasher } from '../ports/security.js';
import { TenantUnitOfWork } from '../ports/unit-of-work.js';

export interface UpdatePolicyInput {
  priceToleranceBps: number;
  qtyToleranceBps: number;
  amountToleranceCents: number;
  l1MaxCents: number;
  l2MaxCents: number;
}

export interface CreateUserInput {
  email: string;
  name: string;
  role: Role;
  password: string;
}

export interface UpdateUserInput {
  role?: Role;
  isActive?: boolean;
  name?: string;
}

export interface CreateWebhookInput {
  url: string;
  secret: string;
  events: string[];
}

function assertAdminOrCfo(role: Role): void {
  if (role !== 'TENANT_ADMIN' && role !== 'CFO') {
    throw forbiddenError('FORBIDDEN', 'Requires TENANT_ADMIN or CFO role');
  }
}

function assertTenantAdmin(role: Role): void {
  if (role !== 'TENANT_ADMIN') {
    throw forbiddenError('FORBIDDEN', 'Requires TENANT_ADMIN role');
  }
}

export class AdminUseCase {
  constructor(
    private readonly uow: TenantUnitOfWork,
    private readonly passwordHasher: PasswordHasher,
    private readonly idGen: IdGenerator
  ) {}

  async getPolicy(tenantId: string) {
    const policy = await this.uow.runInTenantTx(tenantId, (repos) =>
      repos.policies.findByTenantId(tenantId)
    );
    if (!policy) {
      throw notFoundError('Tenant policy not found');
    }
    return { data: policy };
  }

  async updatePolicy(tenantId: string, actor: JwtClaims, input: UpdatePolicyInput) {
    assertAdminOrCfo(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const updated = await repos.policies.update(tenantId, input);
      if (!updated) {
        throw notFoundError('Tenant policy not found');
      }
      await repos.auditLogs.append({
        tenantId,
        entityType: 'POLICY',
        entityId: tenantId,
        action: 'POLICY_UPDATED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { ...input }
      });
      return { data: updated };
    });
  }

  async listUsers(tenantId: string, actor: JwtClaims) {
    assertAdminOrCfo(actor.role);
    const users = await this.uow.runInTenantTx(tenantId, (repos) => repos.users.list());
    return { data: users };
  }

  async createUser(tenantId: string, actor: JwtClaims, input: CreateUserInput) {
    assertTenantAdmin(actor.role);
    const passwordHash = await this.passwordHasher.hash(input.password);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const existing = await repos.users.findByEmail(input.email.toLowerCase());
      if (existing) {
        throw conflictError('DUPLICATE_USER_EMAIL', `User ${input.email} already exists`);
      }
      const created = await repos.users.create({
        id: this.idGen.newId(),
        tenantId,
        email: input.email.toLowerCase(),
        name: input.name,
        role: input.role,
        passwordHash
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'USER',
        entityId: created.id,
        action: 'USER_CREATED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { email: created.email, role: created.role }
      });
      return { data: created };
    });
  }

  async updateUser(tenantId: string, actor: JwtClaims, userId: string, input: UpdateUserInput) {
    assertTenantAdmin(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const target = await repos.users.findById(userId);
      if (!target) {
        throw notFoundError('User not found');
      }
      const isSelf = target.id === actor.userId || target.email === actor.email;
      if (isSelf && (input.isActive === false || (input.role && input.role !== 'TENANT_ADMIN'))) {
        throw conflictError(
          'SELF_LOCKOUT_FORBIDDEN',
          'TENANT_ADMIN cannot deactivate or demote themselves'
        );
      }
      const updated = await repos.users.update(userId, input);
      if (!updated) {
        throw notFoundError('User not found');
      }
      await repos.auditLogs.append({
        tenantId,
        entityType: 'USER',
        entityId: updated.id,
        action: 'USER_UPDATED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { ...input }
      });
      return { data: updated };
    });
  }

  async listWebhooks(tenantId: string, actor: JwtClaims) {
    assertAdminOrCfo(actor.role);
    const list = await this.uow.runInTenantTx(tenantId, (repos) => repos.webhooks.list());
    return { data: list };
  }

  async createWebhook(tenantId: string, actor: JwtClaims, input: CreateWebhookInput) {
    assertAdminOrCfo(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const created = await repos.webhooks.create({
        id: this.idGen.newId(),
        tenantId,
        url: input.url,
        secret: input.secret,
        events: input.events
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'WEBHOOK',
        entityId: created.id,
        action: 'WEBHOOK_CREATED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { url: created.url, events: created.events }
      });
      return { data: created };
    });
  }

  async deleteWebhook(tenantId: string, actor: JwtClaims, webhookId: string) {
    assertAdminOrCfo(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const deleted = await repos.webhooks.delete(webhookId);
      if (!deleted) {
        throw notFoundError('Webhook not found');
      }
      await repos.auditLogs.append({
        tenantId,
        entityType: 'WEBHOOK',
        entityId: webhookId,
        action: 'WEBHOOK_DELETED',
        actorId: actor.sub,
        actorRole: actor.role
      });
      return { data: { deleted: true, id: webhookId } };
    });
  }

  async listWebhookDeliveries(tenantId: string, actor: JwtClaims) {
    assertAdminOrCfo(actor.role);
    const list = await this.uow.runInTenantTx(tenantId, (repos) =>
      repos.webhooks.listDeliveries()
    );
    return { data: list };
  }
}

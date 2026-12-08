import { forbiddenError, notFoundError } from '../../domain/errors.js';
import { isFinanceRole, Role } from '../../domain/roles.js';
import { IdGenerator, JwtClaims } from '../ports/security.js';
import { TenantUnitOfWork } from '../ports/unit-of-work.js';

export interface CreateVendorInput {
  vendorCode: string;
  name: string;
  taxId: string;
  paymentTermsDays: number;
  bankAccountLast4: string;
}

export interface UpdateVendorInput {
  status?: 'ACTIVE' | 'BLOCKED';
  paymentTermsDays?: number;
  name?: string;
  taxId?: string;
  bankAccountLast4?: string;
}

function assertVendorManager(role: Role): void {
  if (role !== 'TENANT_ADMIN' && !isFinanceRole(role)) {
    throw forbiddenError('FORBIDDEN', `${role} cannot manage vendors`);
  }
}

export class VendorUseCase {
  constructor(
    private readonly uow: TenantUnitOfWork,
    private readonly idGen: IdGenerator
  ) {}

  async listVendors(tenantId: string) {
    const vendors = await this.uow.runInTenantTx(tenantId, (repos) => repos.vendors.list());
    return { data: vendors };
  }

  async createVendor(tenantId: string, actor: JwtClaims, input: CreateVendorInput) {
    assertVendorManager(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const created = await repos.vendors.create({
        id: this.idGen.newId(),
        tenantId,
        ...input
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'VENDOR',
        entityId: created.id,
        action: 'VENDOR_CREATED',
        toStatus: created.status,
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { vendorCode: created.vendorCode, name: created.name }
      });
      return { data: created };
    });
  }

  async updateVendor(
    tenantId: string,
    actor: JwtClaims,
    vendorId: string,
    input: UpdateVendorInput
  ) {
    assertVendorManager(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const before = await repos.vendors.findById(vendorId);
      if (!before) {
        throw notFoundError('Vendor not found');
      }
      const updated = await repos.vendors.update(vendorId, input);
      if (!updated) {
        throw notFoundError('Vendor not found');
      }
      await repos.auditLogs.append({
        tenantId,
        entityType: 'VENDOR',
        entityId: updated.id,
        action: input.status && input.status !== before.status ? `VENDOR_${input.status}` : 'VENDOR_UPDATED',
        fromStatus: before.status,
        toStatus: updated.status,
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { ...input }
      });
      return { data: updated };
    });
  }
}

import { conflictError, forbiddenError, notFoundError, validationError } from '../../domain/errors.js';
import { computeLineTotalCents, sumCents } from '../../domain/money.js';
import { isFinanceRole, Role } from '../../domain/roles.js';
import { IdGenerator, JwtClaims } from '../ports/security.js';
import { TenantUnitOfWork } from '../ports/unit-of-work.js';

export interface CreatePurchaseOrderInput {
  poNumber: string;
  vendorId: string;
  currency?: string;
  lines: Array<{
    sku: string;
    description: string;
    orderedQty: number;
    unitPriceCents: number;
  }>;
}

export interface CreateGoodsReceiptInput {
  receiptNumber: string;
  lines: Array<{ sku: string; receivedQty: number }>;
}

function assertPoCreator(role: Role): void {
  if (role !== 'WAREHOUSE' && role !== 'TENANT_ADMIN' && !isFinanceRole(role)) {
    throw forbiddenError('FORBIDDEN', `${role} cannot create purchase orders`);
  }
}

function assertWarehouseActor(role: Role): void {
  if (role !== 'WAREHOUSE' && role !== 'TENANT_ADMIN' && role !== 'CFO') {
    throw forbiddenError('FORBIDDEN_SOD', `${role} cannot record goods receipts`);
  }
}

export class ProcurementUseCase {
  constructor(
    private readonly uow: TenantUnitOfWork,
    private readonly idGen: IdGenerator
  ) {}

  async listPurchaseOrders(tenantId: string) {
    const pos = await this.uow.runInTenantTx(tenantId, (repos) => repos.purchaseOrders.list());
    return { data: pos };
  }

  async getPurchaseOrder(tenantId: string, poId: string) {
    const po = await this.uow.runInTenantTx(tenantId, (repos) =>
      repos.purchaseOrders.findDetailById(poId)
    );
    if (!po) {
      throw notFoundError('Purchase order not found');
    }
    return { data: po };
  }

  async createPurchaseOrder(tenantId: string, actor: JwtClaims, input: CreatePurchaseOrderInput) {
    assertPoCreator(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const vendor = await repos.vendors.findById(input.vendorId);
      if (!vendor) {
        throw notFoundError('Vendor not found');
      }
      if (vendor.status === 'BLOCKED') {
        throw conflictError('VENDOR_BLOCKED', `Vendor "${vendor.name}" is BLOCKED`);
      }
      const lineTotals = input.lines.map((l) =>
        computeLineTotalCents(l.orderedQty, l.unitPriceCents)
      );
      const totalCents = sumCents(lineTotals);
      const poId = this.idGen.newId();
      const created = await repos.purchaseOrders.create({
        id: poId,
        tenantId,
        poNumber: input.poNumber,
        vendorId: vendor.id,
        vendorName: vendor.name,
        currency: (input.currency ?? 'USD').toUpperCase(),
        totalCents,
        lines: input.lines.map((l) => ({ id: this.idGen.newId(), ...l }))
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'PURCHASE_ORDER',
        entityId: poId,
        action: 'PO_CREATED',
        toStatus: created.status,
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { poNumber: created.poNumber, vendorId: vendor.id, totalCents }
      });
      return { data: created };
    });
  }

  async createGoodsReceipt(
    tenantId: string,
    poId: string,
    actor: JwtClaims,
    input: CreateGoodsReceiptInput
  ) {
    assertWarehouseActor(actor.role);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const po = await repos.purchaseOrders.findDetailById(poId);
      if (!po) {
        throw notFoundError('Purchase order not found');
      }
      const poLineBySku = new Map(po.lines.map((l) => [l.sku, l]));
      for (const line of input.lines) {
        if (!poLineBySku.has(line.sku)) {
          throw validationError(`SKU ${line.sku} does not exist on PO ${po.poNumber}`);
        }
      }

      const grId = this.idGen.newId();
      await repos.purchaseOrders.createGoodsReceipt({
        id: grId,
        tenantId,
        purchaseOrderId: poId,
        receiptNumber: input.receiptNumber,
        receivedBy: actor.sub,
        lines: input.lines.map((l) => ({ id: this.idGen.newId(), ...l }))
      });

      const addedBySku = new Map(input.lines.map((l) => [l.sku, l.receivedQty]));
      const allReceived = po.lines.every(
        (l) => l.receivedQty + (addedBySku.get(l.sku) ?? 0) >= l.orderedQty
      );
      const nextStatus = allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      await repos.purchaseOrders.updateStatus(poId, nextStatus);

      await repos.auditLogs.append({
        tenantId,
        entityType: 'GOODS_RECEIPT',
        entityId: grId,
        action: 'GOODS_RECEIVED',
        fromStatus: po.status,
        toStatus: nextStatus,
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: {
          purchaseOrderId: poId,
          receiptNumber: input.receiptNumber,
          lines: input.lines
        }
      });

      const updated = await repos.purchaseOrders.findDetailById(poId);
      return { data: updated! };
    });
  }
}

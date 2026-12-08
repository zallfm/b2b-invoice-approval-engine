import type { PoolClient } from 'pg';
import {
  GoodsReceiptSummaryRecord,
  PurchaseOrderDetailRecord,
  PurchaseOrderLineRecord,
  PurchaseOrderRecord,
  PurchaseOrderRepository
} from '../../application/ports/repositories.js';
import { conflictError } from '../../domain/errors.js';
import { toIso } from './pg-core-repos.js';

export class PgPurchaseOrderRepository implements PurchaseOrderRepository {
  constructor(private readonly client: PoolClient) {}

  private async loadReceivedMap(poId?: string): Promise<Map<string, number>> {
    const res = await this.client.query<{
      purchase_order_id: string;
      sku: string;
      received_qty: number;
    }>(
      `SELECT gr.purchase_order_id, grl.sku, COALESCE(SUM(grl.received_qty), 0)::int AS received_qty
       FROM goods_receipt_lines grl
       JOIN goods_receipts gr
         ON gr.id = grl.goods_receipt_id AND gr.tenant_id = grl.tenant_id
       WHERE ($1::uuid IS NULL OR gr.purchase_order_id = $1)
       GROUP BY gr.purchase_order_id, grl.sku`,
      [poId ?? null]
    );
    const map = new Map<string, number>();
    for (const r of res.rows) {
      map.set(`${r.purchase_order_id}:${r.sku}`, Number(r.received_qty));
    }
    return map;
  }

  private async loadInvoicedMap(poId?: string): Promise<Map<string, number>> {
    const res = await this.client.query<{
      purchase_order_id: string;
      sku: string;
      invoiced_qty: number;
    }>(
      `SELECT i.purchase_order_id, il.sku, COALESCE(SUM(il.invoiced_qty), 0)::int AS invoiced_qty
       FROM invoice_lines il
       JOIN invoices i
         ON i.id = il.invoice_id AND i.tenant_id = il.tenant_id
       WHERE i.status <> 'REJECTED'
         AND ($1::uuid IS NULL OR i.purchase_order_id = $1)
       GROUP BY i.purchase_order_id, il.sku`,
      [poId ?? null]
    );
    const map = new Map<string, number>();
    for (const r of res.rows) {
      map.set(`${r.purchase_order_id}:${r.sku}`, Number(r.invoiced_qty));
    }
    return map;
  }

  private buildLine(
    row: {
      id: string;
      purchase_order_id: string;
      sku: string;
      description: string;
      ordered_qty: number;
      unit_price_cents: string | number;
    },
    receivedMap: Map<string, number>,
    invoicedMap: Map<string, number>
  ): PurchaseOrderLineRecord {
    const key = `${row.purchase_order_id}:${row.sku}`;
    const receivedQty = receivedMap.get(key) ?? 0;
    const alreadyInvoicedQty = invoicedMap.get(key) ?? 0;
    const remainingInvoicableQty = Math.max(
      0,
      Math.min(row.ordered_qty, receivedQty) - alreadyInvoicedQty
    );
    return {
      id: row.id,
      sku: row.sku,
      description: row.description,
      orderedQty: row.ordered_qty,
      unitPriceCents: Number(row.unit_price_cents),
      receivedQty,
      alreadyInvoicedQty,
      remainingInvoicableQty
    };
  }

  async list(): Promise<PurchaseOrderRecord[]> {
    const [posRes, linesRes, receivedMap, invoicedMap] = await Promise.all([
      this.client.query<{
        id: string;
        po_number: string;
        vendor_id: string | null;
        vendor_name: string;
        currency: string;
        total_cents: string | number;
        status: string;
        created_at: Date;
      }>('SELECT * FROM purchase_orders ORDER BY po_number ASC'),
      this.client.query<{
        id: string;
        purchase_order_id: string;
        sku: string;
        description: string;
        ordered_qty: number;
        unit_price_cents: string | number;
      }>('SELECT * FROM purchase_order_lines ORDER BY sku ASC'),
      this.loadReceivedMap(),
      this.loadInvoicedMap()
    ]);

    const linesByPo = new Map<string, PurchaseOrderLineRecord[]>();
    for (const row of linesRes.rows) {
      const list = linesByPo.get(row.purchase_order_id) ?? [];
      list.push(this.buildLine(row, receivedMap, invoicedMap));
      linesByPo.set(row.purchase_order_id, list);
    }

    return posRes.rows.map((po) => ({
      id: po.id,
      poNumber: po.po_number,
      vendorId: po.vendor_id,
      vendorName: po.vendor_name,
      currency: po.currency.trim(),
      totalCents: Number(po.total_cents),
      status: po.status,
      createdAt: toIso(po.created_at),
      lines: linesByPo.get(po.id) ?? []
    }));
  }

  async findDetailById(id: string): Promise<PurchaseOrderDetailRecord | null> {
    const poRes = await this.client.query<{
      id: string;
      po_number: string;
      vendor_id: string | null;
      vendor_name: string;
      currency: string;
      total_cents: string | number;
      status: string;
      created_at: Date;
    }>('SELECT * FROM purchase_orders WHERE id = $1', [id]);
    if (!poRes.rowCount) return null;
    const po = poRes.rows[0];

    const [linesRes, grsRes, grLinesRes, receivedMap, invoicedMap] = await Promise.all([
      this.client.query<{
        id: string;
        purchase_order_id: string;
        sku: string;
        description: string;
        ordered_qty: number;
        unit_price_cents: string | number;
      }>('SELECT * FROM purchase_order_lines WHERE purchase_order_id = $1 ORDER BY sku ASC', [id]),
      this.client.query<{
        id: string;
        receipt_number: string;
        received_at: Date;
        received_by: string;
      }>('SELECT * FROM goods_receipts WHERE purchase_order_id = $1 ORDER BY received_at ASC', [id]),
      this.client.query<{
        goods_receipt_id: string;
        sku: string;
        received_qty: number;
      }>(
        `SELECT grl.goods_receipt_id, grl.sku, grl.received_qty
         FROM goods_receipt_lines grl
         JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id AND gr.tenant_id = grl.tenant_id
         WHERE gr.purchase_order_id = $1`,
        [id]
      ),
      this.loadReceivedMap(id),
      this.loadInvoicedMap(id)
    ]);

    const linesByGr = new Map<string, Array<{ sku: string; receivedQty: number }>>();
    for (const grl of grLinesRes.rows) {
      const list = linesByGr.get(grl.goods_receipt_id) ?? [];
      list.push({ sku: grl.sku, receivedQty: grl.received_qty });
      linesByGr.set(grl.goods_receipt_id, list);
    }

    const goodsReceipts: GoodsReceiptSummaryRecord[] = grsRes.rows.map((gr) => ({
      id: gr.id,
      receiptNumber: gr.receipt_number,
      receivedAt: toIso(gr.received_at),
      receivedBy: gr.received_by,
      lines: linesByGr.get(gr.id) ?? []
    }));

    return {
      id: po.id,
      poNumber: po.po_number,
      vendorId: po.vendor_id,
      vendorName: po.vendor_name,
      currency: po.currency.trim(),
      totalCents: Number(po.total_cents),
      status: po.status,
      createdAt: toIso(po.created_at),
      lines: linesRes.rows.map((row) => this.buildLine(row, receivedMap, invoicedMap)),
      goodsReceipts
    };
  }

  async create(input: {
    id: string;
    tenantId: string;
    poNumber: string;
    vendorId: string;
    vendorName: string;
    currency: string;
    totalCents: number;
    lines: Array<{
      id: string;
      sku: string;
      description: string;
      orderedQty: number;
      unitPriceCents: number;
    }>;
  }): Promise<PurchaseOrderDetailRecord> {
    try {
      await this.client.query(
        `INSERT INTO purchase_orders (id, tenant_id, po_number, vendor_id, vendor_name, currency, total_cents, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN')`,
        [
          input.id,
          input.tenantId,
          input.poNumber,
          input.vendorId,
          input.vendorName,
          input.currency,
          input.totalCents
        ]
      );
      for (const l of input.lines) {
        await this.client.query(
          `INSERT INTO purchase_order_lines (id, tenant_id, purchase_order_id, sku, description, ordered_qty, unit_price_cents)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [l.id, input.tenantId, input.id, l.sku, l.description, l.orderedQty, l.unitPriceCents]
        );
      }
      return (await this.findDetailById(input.id))!;
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        throw conflictError('DUPLICATE_PO_NUMBER', `PO number ${input.poNumber} already exists`);
      }
      throw err;
    }
  }

  async createGoodsReceipt(input: {
    id: string;
    tenantId: string;
    purchaseOrderId: string;
    receiptNumber: string;
    receivedBy: string;
    lines: Array<{ id: string; sku: string; receivedQty: number }>;
  }): Promise<void> {
    try {
      await this.client.query(
        `INSERT INTO goods_receipts (id, tenant_id, purchase_order_id, receipt_number, received_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [input.id, input.tenantId, input.purchaseOrderId, input.receiptNumber, input.receivedBy]
      );
      for (const l of input.lines) {
        await this.client.query(
          `INSERT INTO goods_receipt_lines (id, tenant_id, goods_receipt_id, sku, received_qty)
           VALUES ($1, $2, $3, $4, $5)`,
          [l.id, input.tenantId, input.id, l.sku, l.receivedQty]
        );
      }
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        throw conflictError(
          'DUPLICATE_RECEIPT_NUMBER',
          `Receipt number ${input.receiptNumber} already exists`
        );
      }
      throw err;
    }
  }

  async updateStatus(id: string, status: string): Promise<void> {
    await this.client.query('UPDATE purchase_orders SET status = $1 WHERE id = $2', [status, id]);
  }
}

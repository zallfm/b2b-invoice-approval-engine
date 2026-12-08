import { z } from 'zod';
import { ROLES } from '../../domain/roles.js';

export const uuidSchema = z.string().uuid();
export const roleSchema = z.enum(ROLES);

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

export const provisionTenantBodySchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, or hyphens'),
  name: z.string().trim().min(2).max(120),
  adminEmail: z.string().trim().email(),
  adminName: z.string().trim().min(1).max(120),
  adminPassword: z.string().min(8).max(128)
});

export const loginBodySchema = z.object({
  tenantId: uuidSchema,
  email: z.string().trim().email(),
  password: z.string().min(1)
});

export const mockTokenBodySchema = z.object({
  tenantId: uuidSchema,
  role: roleSchema,
  email: z.string().email().optional(),
  name: z.string().trim().min(1).optional()
});

export const updatePolicyBodySchema = z
  .object({
    priceToleranceBps: z.number().int().min(0).max(5000),
    qtyToleranceBps: z.number().int().min(0).max(5000),
    amountToleranceCents: z.number().int().min(0),
    l1MaxCents: z.number().int().min(1),
    l2MaxCents: z.number().int().min(2)
  })
  .refine((v) => v.l2MaxCents > v.l1MaxCents, {
    message: 'l2MaxCents must be greater than l1MaxCents',
    path: ['l2MaxCents']
  });

export const createUserBodySchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(120),
  role: roleSchema,
  password: z.string().min(8).max(128)
});

export const updateUserBodySchema = z
  .object({
    role: roleSchema.optional(),
    isActive: z.boolean().optional(),
    name: z.string().trim().min(1).max(120).optional()
  })
  .refine((v) => v.role !== undefined || v.isActive !== undefined || v.name !== undefined, {
    message: 'At least one field must be provided'
  });

export const createWebhookBodySchema = z.object({
  url: z.string().url(),
  secret: z.string().min(8).max(256),
  events: z.array(z.string().trim().min(1)).min(1)
});

export const createVendorBodySchema = z.object({
  vendorCode: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2).max(160),
  taxId: z.string().trim().min(2).max(64),
  paymentTermsDays: z.number().int().min(0).max(365),
  bankAccountLast4: z.string().trim().regex(/^\d{4}$/, 'Must be exactly 4 digits')
});

export const updateVendorBodySchema = z.object({
  status: z.enum(['ACTIVE', 'BLOCKED']).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  name: z.string().trim().min(2).max(160).optional(),
  taxId: z.string().trim().min(2).max(64).optional(),
  bankAccountLast4: z.string().trim().regex(/^\d{4}$/).optional()
});

export const createPurchaseOrderBodySchema = z.object({
  poNumber: z.string().trim().min(3).max(64),
  vendorId: uuidSchema,
  currency: z.string().trim().length(3).optional(),
  lines: z
    .array(
      z.object({
        sku: z.string().trim().min(1),
        description: z.string().trim().min(1),
        orderedQty: z.number().int().min(1),
        unitPriceCents: z.number().int().min(0)
      })
    )
    .min(1)
    .refine((lines) => new Set(lines.map((l) => l.sku)).size === lines.length, {
      message: 'Duplicate SKU in purchase order lines'
    })
});

export const createGoodsReceiptBodySchema = z.object({
  receiptNumber: z.string().trim().min(3).max(64),
  lines: z
    .array(
      z.object({
        sku: z.string().trim().min(1),
        receivedQty: z.number().int().min(1)
      })
    )
    .min(1)
});

export const attachmentBodySchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  contentBase64: z.string().min(4)
});

export const createInvoiceBodySchema = z.object({
  purchaseOrderId: uuidSchema,
  invoiceNumber: z.string().trim().min(3).max(64),
  vendorName: z.string().trim().min(1),
  currency: z.string().trim().length(3),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  lines: z
    .array(
      z.object({
        sku: z.string().trim().min(1),
        description: z.string().trim().optional(),
        invoicedQty: z.number().int().min(1),
        unitPriceCents: z.number().int().min(0)
      })
    )
    .min(1)
    .refine((lines) => new Set(lines.map((l) => l.sku)).size === lines.length, {
      message: 'Duplicate SKU in invoice lines'
    }),
  attachment: attachmentBodySchema.optional()
});

export const listInvoicesQuerySchema = z.object({
  status: z.preprocess(
    emptyToUndefined,
    z
      .enum([
        'SUBMITTED',
        'PENDING_APPROVAL',
        'DISCREPANCY_HOLD',
        'ESCALATED',
        'APPROVED',
        'EXPORTED',
        'PAID',
        'REJECTED'
      ])
      .optional()
  ),
  matchStatus: z.preprocess(
    emptyToUndefined,
    z.enum(['MATCHED', 'VARIANCE_DETECTED']).optional()
  ),
  q: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
  overdueOnly: z.preprocess(
    (v) => (v === 'true' || v === true ? true : v === 'false' || v === false ? false : undefined),
    z.boolean().optional()
  ),
  sortBy: z.preprocess(
    emptyToUndefined,
    z.enum(['createdAt', 'totalCents', 'dueDate', 'invoiceNumber', 'vendorName', 'status']).optional()
  ),
  sortDir: z.preprocess(emptyToUndefined, z.enum(['asc', 'desc']).optional()),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).optional()),
  pageSize: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).optional())
});

export const listAuditLogsQuerySchema = z.object({
  entityType: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  action: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  actorRole: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  format: z.preprocess(emptyToUndefined, z.enum(['json', 'csv']).optional())
});

export const idempotencyKeySchema = z.string().min(8).max(128);

export const approveBodySchema = z
  .object({
    comment: z.string().trim().max(500).optional()
  })
  .optional()
  .default({});

export const rejectBodySchema = z.object({
  reason: z.string().trim().min(5).max(500)
});

export const escalateBodySchema = z.object({
  reason: z.string().trim().min(5).max(500)
});

export const exportBatchBodySchema = z
  .object({
    invoiceIds: z.array(uuidSchema).min(1).optional()
  })
  .optional()
  .default({});

export const markPaidBodySchema = z.object({
  paymentReference: z.string().trim().min(2).max(120),
  paidAt: z.string().datetime().optional()
});

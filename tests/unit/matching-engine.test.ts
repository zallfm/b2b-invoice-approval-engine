import { describe, expect, it } from 'vitest';
import {
  evaluateThreeWayMatch,
  isMatchingBlocked
} from '../../src/domain/matching-engine.js';
import {
  assertSafeCents,
  computeLineTotalCents,
  sumCents,
  withinBpsTolerance
} from '../../src/domain/money.js';

const basePolicy = {
  priceToleranceBps: 200, // 2.00%
  qtyToleranceBps: 0,
  amountToleranceCents: 5000 // $50.00
};

describe('3-Way Matching Engine (v2.0)', () => {
  it('passes exact 3-way match (PO == GR == Invoice)', () => {
    const result = evaluateThreeWayMatch({
      po: { vendorName: 'Apex Steel Supply', currency: 'USD', totalCents: 320000 },
      poLines: [
        { sku: 'STL-ROD-10', description: 'Steel Rod 10mm', orderedQty: 40, unitPriceCents: 8000 }
      ],
      totalReceivedBySku: { 'STL-ROD-10': 40 },
      invoice: { vendorName: 'Apex Steel Supply', currency: 'USD' },
      invoiceLines: [{ sku: 'STL-ROD-10', invoicedQty: 40, unitPriceCents: 8000 }],
      policy: basePolicy
    });

    expect(result.matchStatus).toBe('MATCHED');
    expect(isMatchingBlocked(result)).toBe(false);
    expect(result.discrepancies).toHaveLength(0);
    expect(result.expectedTotalCents).toBe(320000);
    expect(result.actualTotalCents).toBe(320000);
    expect(result.varianceCents).toBe(0);
    expect(result.lines[0]?.status).toBe('MATCHED');
    expect(result.lines[0]?.alreadyInvoicedQty).toBe(0);
    expect(result.lines[0]?.remainingInvoicableQty).toBe(40);
  });

  it('passes when unit price variance and total amount variance are within tolerance', () => {
    const result = evaluateThreeWayMatch({
      po: { vendorName: 'Apex Steel Supply', currency: 'USD', totalCents: 100000 },
      poLines: [
        { sku: 'VALVE-A1', description: 'Industrial Valve', orderedQty: 10, unitPriceCents: 10000 }
      ],
      totalReceivedBySku: { 'VALVE-A1': 10 },
      invoice: { vendorName: 'Apex Steel Supply', currency: 'USD' },
      invoiceLines: [{ sku: 'VALVE-A1', invoicedQty: 10, unitPriceCents: 10200 }],
      policy: basePolicy
    });

    expect(result.matchStatus).toBe('MATCHED');
    expect(result.discrepancies).toHaveLength(0);
    expect(result.varianceCents).toBe(2000);
  });

  it('fails when unit price variance exceeds bps tolerance and formats currency message', () => {
    const result = evaluateThreeWayMatch({
      po: { vendorName: 'Apex Steel Supply', currency: 'USD', totalCents: 100000 },
      poLines: [
        { sku: 'VALVE-A1', description: 'Industrial Valve', orderedQty: 10, unitPriceCents: 10000 }
      ],
      totalReceivedBySku: { 'VALVE-A1': 10 },
      invoice: { vendorName: 'Apex Steel Supply', currency: 'USD' },
      invoiceLines: [{ sku: 'VALVE-A1', invoicedQty: 10, unitPriceCents: 10201 }],
      policy: basePolicy
    });

    expect(result.matchStatus).toBe('VARIANCE_DETECTED');
    const priceDisc = result.discrepancies.find((d) => d.code === 'UNIT_PRICE_VARIANCE');
    expect(priceDisc).toBeDefined();
    expect(priceDisc?.message).toContain('$102.01');
    expect(priceDisc?.message).toContain('2.00%');
  });

  it('fails when invoice over-bills against partial goods receipt', () => {
    const result = evaluateThreeWayMatch({
      po: { vendorName: 'Northstar Packaging', currency: 'USD', totalCents: 800000 },
      poLines: [
        { sku: 'PKG-BOX-XL', description: 'Shipping Crate XL', orderedQty: 200, unitPriceCents: 4000 }
      ],
      totalReceivedBySku: { 'PKG-BOX-XL': 150 },
      invoice: { vendorName: 'Northstar Packaging', currency: 'USD' },
      invoiceLines: [{ sku: 'PKG-BOX-XL', invoicedQty: 200, unitPriceCents: 4200 }],
      policy: basePolicy
    });

    expect(result.matchStatus).toBe('VARIANCE_DETECTED');
    expect(isMatchingBlocked(result)).toBe(true);
    const codes = result.discrepancies.map((d) => d.code);
    expect(codes).toContain('QUANTITY_VARIANCE');
    expect(codes).toContain('UNIT_PRICE_VARIANCE');
    expect(codes).toContain('TOTAL_AMOUNT_VARIANCE');
  });

  it('passes when multiple partial goods receipts sum accurately to invoiced qty', () => {
    const partialReceipts = [
      { receiptNumber: 'GR-1', sku: 'MOTOR-220V', receivedQty: 70 },
      { receiptNumber: 'GR-2', sku: 'MOTOR-220V', receivedQty: 50 }
    ];
    const totalReceivedBySku = partialReceipts.reduce<Record<string, number>>((acc, gr) => {
      acc[gr.sku] = (acc[gr.sku] ?? 0) + gr.receivedQty;
      return acc;
    }, {});

    const result = evaluateThreeWayMatch({
      po: { vendorName: 'VoltDrive Motors', currency: 'USD', totalCents: 1440000 },
      poLines: [
        { sku: 'MOTOR-220V', description: '220V Servo Motor', orderedQty: 120, unitPriceCents: 12000 }
      ],
      totalReceivedBySku,
      invoice: { vendorName: 'VoltDrive Motors', currency: 'USD' },
      invoiceLines: [{ sku: 'MOTOR-220V', invoicedQty: 120, unitPriceCents: 12000 }],
      policy: basePolicy
    });

    expect(totalReceivedBySku['MOTOR-220V']).toBe(120);
    expect(result.matchStatus).toBe('MATCHED');
    expect(result.discrepancies).toHaveLength(0);
  });

  it('detects OVER_INVOICED_CUMULATIVE and reports alreadyInvoicedQty and remainingInvoicableQty', () => {
    const poLines = [
      { sku: 'NUT-M12-SS', description: 'Lock Nut M12', orderedQty: 50, unitPriceCents: 4000 }
    ];

    // 30 already invoiced out of 50 received; submitting 25 more (cumulative 55 > 50) fails!
    const overResult = evaluateThreeWayMatch({
      po: { vendorName: 'Precision Fasteners Inc.', currency: 'USD', totalCents: 200000 },
      poLines,
      totalReceivedBySku: { 'NUT-M12-SS': 50 },
      alreadyInvoicedBySku: { 'NUT-M12-SS': 30 },
      invoice: { vendorName: 'Precision Fasteners Inc.', currency: 'USD' },
      invoiceLines: [{ sku: 'NUT-M12-SS', invoicedQty: 25, unitPriceCents: 4000 }],
      policy: basePolicy
    });

    expect(overResult.matchStatus).toBe('VARIANCE_DETECTED');
    expect(overResult.lines[0]?.alreadyInvoicedQty).toBe(30);
    expect(overResult.lines[0]?.remainingInvoicableQty).toBe(20);
    expect(overResult.discrepancies.some((d) => d.code === 'OVER_INVOICED_CUMULATIVE')).toBe(true);

    // Submitting exact remaining 20 passes!
    const exactRemaining = evaluateThreeWayMatch({
      po: { vendorName: 'Precision Fasteners Inc.', currency: 'USD', totalCents: 200000 },
      poLines,
      totalReceivedBySku: { 'NUT-M12-SS': 50 },
      alreadyInvoicedBySku: { 'NUT-M12-SS': 30 },
      invoice: { vendorName: 'Precision Fasteners Inc.', currency: 'USD' },
      invoiceLines: [{ sku: 'NUT-M12-SS', invoicedQty: 20, unitPriceCents: 4000 }],
      policy: basePolicy
    });
    expect(exactRemaining.matchStatus).toBe('MATCHED');
  });

  it('flags DUPLICATE_SUSPECTED when another active invoice has matching vendor, totalCents, and invoiceDate', () => {
    const result = evaluateThreeWayMatch({
      po: { vendorName: 'Precision Fasteners Inc.', currency: 'USD', totalCents: 200000 },
      poLines: [
        { sku: 'NUT-M12-SS', description: 'Lock Nut M12', orderedQty: 50, unitPriceCents: 4000 }
      ],
      totalReceivedBySku: { 'NUT-M12-SS': 50 },
      existingActiveSignatures: [
        {
          invoiceNumber: 'INV-ORIG-100',
          vendorName: 'Precision Fasteners Inc.',
          totalCents: 100000,
          invoiceDate: '2026-12-08'
        }
      ],
      invoice: {
        invoiceNumber: 'INV-DUP-101',
        vendorName: 'precision fasteners inc.',
        currency: 'USD',
        invoiceDate: '2026-12-08'
      },
      invoiceLines: [{ sku: 'NUT-M12-SS', invoicedQty: 25, unitPriceCents: 4000 }],
      policy: basePolicy
    });

    expect(result.matchStatus).toBe('VARIANCE_DETECTED');
    const dup = result.discrepancies.find((d) => d.code === 'DUPLICATE_SUSPECTED');
    expect(dup).toBeDefined();
    expect(dup?.actual).toBe('INV-ORIG-100');
  });

  it('fails with UNKNOWN_SKU, MISSING_GOODS_RECEIPT, CURRENCY_MISMATCH, and VENDOR_MISMATCH', () => {
    const unknownSku = evaluateThreeWayMatch({
      po: { vendorName: 'Apex Steel Supply', currency: 'USD', totalCents: 320000 },
      poLines: [
        { sku: 'STL-ROD-10', description: 'Steel Rod 10mm', orderedQty: 40, unitPriceCents: 8000 }
      ],
      totalReceivedBySku: { 'STL-ROD-10': 40 },
      invoice: { vendorName: 'Apex Steel Supply', currency: 'USD' },
      invoiceLines: [{ sku: 'UNKNOWN-999', invoicedQty: 1, unitPriceCents: 8000 }],
      policy: basePolicy
    });
    expect(unknownSku.discrepancies.some((d) => d.code === 'UNKNOWN_SKU')).toBe(true);

    const noGr = evaluateThreeWayMatch({
      po: { vendorName: 'Apex Steel Supply', currency: 'USD', totalCents: 320000 },
      poLines: [
        { sku: 'STL-ROD-10', description: 'Steel Rod 10mm', orderedQty: 40, unitPriceCents: 8000 }
      ],
      totalReceivedBySku: {},
      invoice: { vendorName: 'Apex Steel Supply', currency: 'USD' },
      invoiceLines: [{ sku: 'STL-ROD-10', invoicedQty: 40, unitPriceCents: 8000 }],
      policy: basePolicy
    });
    expect(noGr.discrepancies.some((d) => d.code === 'MISSING_GOODS_RECEIPT')).toBe(true);

    const headerMismatch = evaluateThreeWayMatch({
      po: { vendorName: 'Apex Steel Supply', currency: 'USD', totalCents: 320000 },
      poLines: [
        { sku: 'STL-ROD-10', description: 'Steel Rod 10mm', orderedQty: 40, unitPriceCents: 8000 }
      ],
      totalReceivedBySku: { 'STL-ROD-10': 40 },
      invoice: { vendorName: 'Shell Vendor LLC', currency: 'EUR' },
      invoiceLines: [{ sku: 'STL-ROD-10', invoicedQty: 40, unitPriceCents: 8000 }],
      policy: basePolicy
    });
    expect(headerMismatch.discrepancies.map((d) => d.code)).toEqual(
      expect.arrayContaining(['CURRENCY_MISMATCH', 'VENDOR_MISMATCH'])
    );
  });

  it('enforces integer-cent arithmetic without floating point rounding errors', () => {
    expect(sumCents([10, 20])).toBe(30);
    expect(computeLineTotalCents(3, 1999)).toBe(5997);
    expect(() => assertSafeCents(19.99)).toThrow(RangeError);
    expect(() => assertSafeCents(-1)).toThrow(RangeError);
    expect(withinBpsTolerance(100000002, 100000000, 1)).toBe(true);
    expect(withinBpsTolerance(100020000, 100000000, 1)).toBe(false);
  });
});

import { computeLineTotalCents, formatUsdCents, sumCents, withinBpsTolerance } from './money.js';

export type DiscrepancyCode =
  | 'CURRENCY_MISMATCH'
  | 'VENDOR_MISMATCH'
  | 'MISSING_GOODS_RECEIPT'
  | 'UNKNOWN_SKU'
  | 'QUANTITY_VARIANCE'
  | 'UNIT_PRICE_VARIANCE'
  | 'TOTAL_AMOUNT_VARIANCE'
  | 'OVER_INVOICED_CUMULATIVE'
  | 'DUPLICATE_SUSPECTED';

export interface MatchDiscrepancy {
  code: DiscrepancyCode;
  sku?: string;
  message: string;
  expected?: string | number;
  actual?: string | number;
}

export interface LineMatchResult {
  sku: string;
  description: string;
  orderedQty: number;
  receivedQty: number;
  alreadyInvoicedQty: number;
  remainingInvoicableQty: number;
  invoicedQty: number;
  poUnitPriceCents: number;
  invoiceUnitPriceCents: number;
  lineTotalCents: number;
  status: 'MATCHED' | 'VARIANCE_DETECTED';
  discrepancies: MatchDiscrepancy[];
}

export interface MatchEvaluationResult {
  matchStatus: 'MATCHED' | 'VARIANCE_DETECTED';
  discrepancies: MatchDiscrepancy[];
  lines: LineMatchResult[];
  expectedTotalCents: number;
  actualTotalCents: number;
  varianceCents: number;
}

export interface ActiveInvoiceSignature {
  invoiceNumber: string;
  vendorName: string;
  totalCents: number;
  invoiceDate: string;
}

export interface ThreeWayMatchInput {
  po: {
    vendorName: string;
    currency: string;
    totalCents: number;
  };
  poLines: ReadonlyArray<{
    sku: string;
    description: string;
    orderedQty: number;
    unitPriceCents: number;
  }>;
  totalReceivedBySku: Readonly<Record<string, number>>;
  alreadyInvoicedBySku?: Readonly<Record<string, number>>;
  existingActiveSignatures?: ReadonlyArray<ActiveInvoiceSignature>;
  invoice: {
    invoiceNumber?: string;
    vendorName: string;
    currency: string;
    totalCents?: number;
    invoiceDate?: string;
  };
  invoiceLines: ReadonlyArray<{
    sku: string;
    description?: string;
    invoicedQty: number;
    unitPriceCents: number;
  }>;
  policy: {
    priceToleranceBps: number;
    qtyToleranceBps: number;
    amountToleranceCents: number;
  };
}

function withinUpperQtyTolerance(
  invoicedQty: number,
  receivedQty: number,
  qtyToleranceBps: number
): boolean {
  if (invoicedQty <= receivedQty) {
    return true;
  }
  return BigInt(invoicedQty) * 10000n <= BigInt(receivedQty) * (10000n + BigInt(qtyToleranceBps));
}

function checkHeaderDiscrepancies(
  po: ThreeWayMatchInput['po'],
  invoice: ThreeWayMatchInput['invoice'],
  totalReceivedAll: number
): MatchDiscrepancy[] {
  const list: MatchDiscrepancy[] = [];
  if (invoice.currency.trim().toUpperCase() !== po.currency.trim().toUpperCase()) {
    list.push({
      code: 'CURRENCY_MISMATCH',
      message: `Invoice currency ${invoice.currency} does not match PO currency ${po.currency}`,
      expected: po.currency,
      actual: invoice.currency
    });
  }
  if (invoice.vendorName.trim().toLowerCase() !== po.vendorName.trim().toLowerCase()) {
    list.push({
      code: 'VENDOR_MISMATCH',
      message: `Invoice vendor "${invoice.vendorName}" does not match PO vendor "${po.vendorName}"`,
      expected: po.vendorName,
      actual: invoice.vendorName
    });
  }
  if (totalReceivedAll <= 0) {
    list.push({
      code: 'MISSING_GOODS_RECEIPT',
      message: 'No goods receipts recorded for this purchase order',
      expected: '> 0 units received',
      actual: 0
    });
  }
  return list;
}

function checkLineQuantities(
  invLine: ThreeWayMatchInput['invoiceLines'][number],
  orderedQty: number,
  receivedQty: number,
  alreadyInvoicedQty: number,
  totalReceivedAll: number,
  qtyToleranceBps: number
): MatchDiscrepancy[] {
  const list: MatchDiscrepancy[] = [];
  if (totalReceivedAll > 0 && receivedQty <= 0) {
    list.push({
      code: 'MISSING_GOODS_RECEIPT',
      sku: invLine.sku,
      message: `No goods receipt recorded for SKU ${invLine.sku}`,
      expected: invLine.invoicedQty,
      actual: 0
    });
  } else if (
    totalReceivedAll > 0 &&
    !withinUpperQtyTolerance(invLine.invoicedQty, receivedQty, qtyToleranceBps)
  ) {
    list.push({
      code: 'QUANTITY_VARIANCE',
      sku: invLine.sku,
      message: `Invoiced qty (${invLine.invoicedQty}) exceeds received qty (${receivedQty}) for SKU ${invLine.sku}`,
      expected: receivedQty,
      actual: invLine.invoicedQty
    });
  }

  const cumulativeQty = alreadyInvoicedQty + invLine.invoicedQty;
  const exceedsCumulativeReceived =
    totalReceivedAll > 0 &&
    receivedQty > 0 &&
    !withinUpperQtyTolerance(cumulativeQty, receivedQty, qtyToleranceBps);
  const exceedsOrdered = cumulativeQty > orderedQty;
  if ((alreadyInvoicedQty > 0 && exceedsCumulativeReceived) || exceedsOrdered) {
    const cap = Math.min(orderedQty, receivedQty);
    list.push({
      code: 'OVER_INVOICED_CUMULATIVE',
      sku: invLine.sku,
      message: `Cumulative invoiced qty (${cumulativeQty}) exceeds billable limit (${cap}) for SKU ${invLine.sku} (${alreadyInvoicedQty} previously invoiced)`,
      expected: Math.max(0, cap - alreadyInvoicedQty),
      actual: invLine.invoicedQty
    });
  }
  return list;
}

function evaluateSingleLine(
  invLine: ThreeWayMatchInput['invoiceLines'][number],
  poLine: ThreeWayMatchInput['poLines'][number] | undefined,
  receivedQty: number,
  alreadyInvoicedQty: number,
  totalReceivedAll: number,
  policy: ThreeWayMatchInput['policy']
): { result: LineMatchResult; expectedLineCents: number } {
  const lineTotalCents = computeLineTotalCents(invLine.invoicedQty, invLine.unitPriceCents);

  if (!poLine) {
    const d: MatchDiscrepancy = {
      code: 'UNKNOWN_SKU',
      sku: invLine.sku,
      message: `SKU ${invLine.sku} does not exist on the purchase order`,
      actual: invLine.sku
    };
    return {
      expectedLineCents: 0,
      result: {
        sku: invLine.sku,
        description: invLine.description ?? invLine.sku,
        orderedQty: 0,
        receivedQty: 0,
        alreadyInvoicedQty: 0,
        remainingInvoicableQty: 0,
        invoicedQty: invLine.invoicedQty,
        poUnitPriceCents: 0,
        invoiceUnitPriceCents: invLine.unitPriceCents,
        lineTotalCents,
        status: 'VARIANCE_DETECTED',
        discrepancies: [d]
      }
    };
  }

  const lineDiscrepancies = checkLineQuantities(
    invLine,
    poLine.orderedQty,
    receivedQty,
    alreadyInvoicedQty,
    totalReceivedAll,
    policy.qtyToleranceBps
  );

  if (!withinBpsTolerance(invLine.unitPriceCents, poLine.unitPriceCents, policy.priceToleranceBps)) {
    const tolerancePct = (policy.priceToleranceBps / 100).toFixed(2);
    lineDiscrepancies.push({
      code: 'UNIT_PRICE_VARIANCE',
      sku: invLine.sku,
      message: `Unit price ${formatUsdCents(invLine.unitPriceCents)} differs from PO unit price ${formatUsdCents(poLine.unitPriceCents)} beyond ${tolerancePct}% tolerance for SKU ${invLine.sku}`,
      expected: poLine.unitPriceCents,
      actual: invLine.unitPriceCents
    });
  }

  const remainingInvoicableQty = Math.max(
    0,
    Math.min(poLine.orderedQty, receivedQty) - alreadyInvoicedQty
  );

  return {
    expectedLineCents: computeLineTotalCents(invLine.invoicedQty, poLine.unitPriceCents),
    result: {
      sku: invLine.sku,
      description: invLine.description ?? poLine.description,
      orderedQty: poLine.orderedQty,
      receivedQty,
      alreadyInvoicedQty,
      remainingInvoicableQty,
      invoicedQty: invLine.invoicedQty,
      poUnitPriceCents: poLine.unitPriceCents,
      invoiceUnitPriceCents: invLine.unitPriceCents,
      lineTotalCents,
      status: lineDiscrepancies.length > 0 ? 'VARIANCE_DETECTED' : 'MATCHED',
      discrepancies: lineDiscrepancies
    }
  };
}

function checkDuplicateSignature(
  invoice: ThreeWayMatchInput['invoice'],
  actualTotalCents: number,
  signatures: ReadonlyArray<ActiveInvoiceSignature> | undefined
): MatchDiscrepancy | null {
  if (!invoice.invoiceDate || !signatures || signatures.length === 0) {
    return null;
  }
  const normVendor = invoice.vendorName.trim().toLowerCase();
  const match = signatures.find(
    (sig) =>
      sig.vendorName.trim().toLowerCase() === normVendor &&
      sig.totalCents === actualTotalCents &&
      sig.invoiceDate === invoice.invoiceDate &&
      sig.invoiceNumber !== invoice.invoiceNumber
  );
  if (!match) {
    return null;
  }
  return {
    code: 'DUPLICATE_SUSPECTED',
    message: `Potential duplicate of invoice ${match.invoiceNumber} for ${formatUsdCents(actualTotalCents)} dated ${invoice.invoiceDate}`,
    expected: 'Unique vendor/amount/date invoice',
    actual: match.invoiceNumber
  };
}

export function evaluateThreeWayMatch(input: ThreeWayMatchInput): MatchEvaluationResult {
  const { po, poLines, totalReceivedBySku, alreadyInvoicedBySku, invoice, invoiceLines, policy } =
    input;
  const totalReceivedAll = Object.values(totalReceivedBySku).reduce((acc, q) => acc + q, 0);
  const discrepancies = checkHeaderDiscrepancies(po, invoice, totalReceivedAll);
  const poLineBySku = new Map(poLines.map((l) => [l.sku, l]));
  const lineResults: LineMatchResult[] = [];
  const computedLineTotals: number[] = [];
  let expectedTotalCents = 0;

  for (const invLine of invoiceLines) {
    const evaluated = evaluateSingleLine(
      invLine,
      poLineBySku.get(invLine.sku),
      totalReceivedBySku[invLine.sku] ?? 0,
      alreadyInvoicedBySku?.[invLine.sku] ?? 0,
      totalReceivedAll,
      policy
    );
    computedLineTotals.push(evaluated.result.lineTotalCents);
    expectedTotalCents += evaluated.expectedLineCents;
    lineResults.push(evaluated.result);
    discrepancies.push(...evaluated.result.discrepancies);
  }

  const actualTotalCents = invoice.totalCents ?? sumCents(computedLineTotals);
  const varianceCents = actualTotalCents - expectedTotalCents;

  if (Math.abs(varianceCents) > policy.amountToleranceCents) {
    discrepancies.push({
      code: 'TOTAL_AMOUNT_VARIANCE',
      message: `Invoice total ${formatUsdCents(actualTotalCents)} differs from expected PO-priced total ${formatUsdCents(expectedTotalCents)} by ${formatUsdCents(Math.abs(varianceCents))} (tolerance ${formatUsdCents(policy.amountToleranceCents)})`,
      expected: expectedTotalCents,
      actual: actualTotalCents
    });
  }

  const dup = checkDuplicateSignature(invoice, actualTotalCents, input.existingActiveSignatures);
  if (dup) {
    discrepancies.push(dup);
  }

  return {
    matchStatus: discrepancies.length === 0 ? 'MATCHED' : 'VARIANCE_DETECTED',
    discrepancies,
    lines: lineResults,
    expectedTotalCents,
    actualTotalCents,
    varianceCents
  };
}

export function isMatchingBlocked(result: MatchEvaluationResult): boolean {
  return result.discrepancies.length > 0;
}

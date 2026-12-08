import { InvoiceStatus } from './state-machine.js';

export type AgingBucket = 'OVERDUE' | 'DUE_SOON' | 'ON_TRACK' | 'SETTLED';

export interface InvoiceAging {
  dueDate: string;
  daysUntilDue: number;
  agingBucket: AgingBucket;
}

function parseUtcDateDays(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86400000);
}

export function computeInvoiceAging(
  dueDate: string,
  status: InvoiceStatus,
  referenceIsoDate?: string
): InvoiceAging {
  const todayIso = referenceIsoDate ?? new Date().toISOString().slice(0, 10);
  const daysUntilDue = parseUtcDateDays(dueDate) - parseUtcDateDays(todayIso);

  let agingBucket: AgingBucket;
  if (status === 'PAID' || status === 'REJECTED') {
    agingBucket = 'SETTLED';
  } else if (daysUntilDue < 0) {
    agingBucket = 'OVERDUE';
  } else if (daysUntilDue <= 3) {
    agingBucket = 'DUE_SOON';
  } else {
    agingBucket = 'ON_TRACK';
  }

  return {
    dueDate: dueDate.slice(0, 10),
    daysUntilDue,
    agingBucket
  };
}

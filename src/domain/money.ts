export function assertSafeCents(value: number, label = 'amount'): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer in cents`);
  }
}

export function computeLineTotalCents(qty: number, unitPriceCents: number): number {
  if (!Number.isSafeInteger(qty) || qty < 0) {
    throw new RangeError('quantity must be a non-negative safe integer');
  }
  assertSafeCents(unitPriceCents, 'unitPriceCents');
  const total = qty * unitPriceCents;
  if (!Number.isSafeInteger(total)) {
    throw new RangeError('line total overflows safe integer cents');
  }
  return total;
}

export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const val of values) {
    assertSafeCents(val, 'line total');
    total += val;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError('sum overflows safe integer cents');
    }
  }
  return total;
}

export function withinBpsTolerance(
  actual: number,
  expected: number,
  toleranceBps: number
): boolean {
  if (expected === 0) {
    return actual === 0;
  }
  const diff = BigInt(Math.abs(actual - expected));
  return diff * 10000n <= BigInt(expected) * BigInt(toleranceBps);
}

export function formatUsdCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}$${dollars.toLocaleString('en-US')}.${rem}`;
}

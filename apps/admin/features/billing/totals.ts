type Charge = { amount: number; amountRefunded: number };

/** Sums in öre. No previous period exists in the data, so no change figure is derived from these. */
export function totals(charges: readonly Charge[]): { charged: number; refunded: number; left: number } {
  const charged = charges.reduce((n, c) => n + c.amount, 0);
  const refunded = charges.reduce((n, c) => n + c.amountRefunded, 0);
  return { charged, refunded, left: charges.reduce((n, c) => n + Math.max(0, c.amount - c.amountRefunded), 0) };
}

export const refundState = (c: Charge): 'full' | 'part' | 'none' => (c.amountRefunded === 0 ? 'none' : c.amountRefunded >= c.amount ? 'full' : 'part');

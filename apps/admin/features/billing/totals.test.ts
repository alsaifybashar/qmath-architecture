import { describe, expect, it } from 'vitest';
import { billingView } from './billing-view-messages';
import { refundState, totals } from './totals';

describe('billing totals', () => {
  it('sums charged, refunded and what is left, never below zero per charge', () => {
    expect(totals([{ amount: 9900, amountRefunded: 900 }, { amount: 4900, amountRefunded: 4900 }, { amount: 100, amountRefunded: 300 }])).toEqual({ charged: 14900, refunded: 6100, left: 9000 });
    expect(totals([])).toEqual({ charged: 0, refunded: 0, left: 0 });
  });

  it('names the refund state of a charge', () => {
    expect([{ amount: 100, amountRefunded: 0 }, { amount: 100, amountRefunded: 40 }, { amount: 100, amountRefunded: 100 }].map(refundState)).toEqual(['none', 'part', 'full']);
  });

  it('has the same keys in both languages', () => {
    expect(Object.keys(billingView.sv).sort()).toEqual(Object.keys(billingView.en).sort());
    expect(Object.keys(billingView.sv.refundBadge).sort()).toEqual(Object.keys(billingView.en.refundBadge).sort());
  });
});

import { CostSourceError, type CostSource } from './cost-snapshot.js';

export interface VercelCostOptions {
  /** A Vercel access token with billing read access for the team, from the environment. */
  token: string;
  teamId: string;
  fetch?: typeof globalThis.fetch;
}

/**
 * Vercel's billing API, `GET /v1/billing/charges`: one FOCUS 1.3 JSON record per line for the team. The day's cost is
 * the sum of `BilledCost` over the records; per-project attribution is not available, so it is a `total` line.
 */
export function vercelCostSource(options: VercelCostOptions): CostSource {
  const doFetch = options.fetch ?? globalThis.fetch;
  return {
    name: 'vercel',
    async daily(day, signal) {
      const from = new Date(`${day}T00:00:00.000Z`);
      const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
      const url = new URL('https://api.vercel.com/v1/billing/charges');
      url.searchParams.set('teamId', options.teamId);
      url.searchParams.set('from', from.toISOString());
      url.searchParams.set('to', to.toISOString());
      const response = await doFetch(url, { headers: { authorization: `Bearer ${options.token}` }, signal });
      if (!response.ok) throw new CostSourceError(`vercel billing HTTP ${response.status}`, response.status >= 500 || response.status === 429);
      let total = 0;
      for (const line of (await response.text()).split('\n')) {
        if (line.trim() === '') continue;
        let record: { BilledCost?: unknown; BillingCurrency?: unknown };
        try {
          record = JSON.parse(line) as typeof record;
        } catch {
          throw new CostSourceError('vercel billing: a line is not JSON', false);
        }
        if (record.BillingCurrency !== 'USD') throw new CostSourceError('vercel billing: currency is not USD', false);
        const cost = Number(record.BilledCost);
        if (!Number.isFinite(cost)) throw new CostSourceError('vercel billing: BilledCost is not a number', false);
        total += cost;
      }
      return [{ scope: 'total', amountUsd: total }];
    },
  };
}

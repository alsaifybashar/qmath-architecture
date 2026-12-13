import type { GamificationComponents } from '@qmath/contracts/api';

type Schemas = GamificationComponents['schemas'];
export type City = Schemas['City'];
export type Achievement = Schemas['Achievement'];
export type PointsSummary = Schemas['PointsSummary'];

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number; detail?: string };

/** One same-origin call to the gamification module. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`/api/gamification/v1${path}`, {
      ...init,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'application/json', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (response.ok) return { ok: true, body: body as T };
    const detail = (body as { detail?: unknown } | undefined)?.detail;
    return { ok: false, status: response.status, ...(typeof detail === 'string' ? { detail } : {}) };
  } catch {
    return { ok: false, status: 0 };
  }
}

export const cityApi = {
  city: () => call<City>('/city'),
  place: (buildingType: string, x: number, y: number) => call<City>('/city/placements', { method: 'POST', body: JSON.stringify({ buildingType, x, y }) }),
  achievements: () => call<{ items: Achievement[] }>('/achievements'),
  points: () => call<PointsSummary>('/points'),
};

// shortcut: costs and grid size mirror packages/modules/src/gamification/domain/city.ts because the API does not expose
// them; the server re-checks every placement, so a drift shows as a refused placement. Move to GET /v1/city when added.
export const BUILDING_COST: Readonly<Record<string, number>> = { house: 10, park: 15, school: 30, library: 50 };
export const BUILDING_TYPES = Object.keys(BUILDING_COST);

export function gridSize(level: number): number {
  return Math.min(8 + 2 * (Math.max(1, level) - 1), 24);
}

/** The building on each occupied cell, keyed `x,y`. */
export function occupancy(city: City): Map<string, City['buildings'][number]> {
  return new Map(city.buildings.map((b) => [`${b.x},${b.y}`, b]));
}

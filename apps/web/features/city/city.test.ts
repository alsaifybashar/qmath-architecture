import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { BUILDING_TYPES, call, gridSize, occupancy } from './api';
import { cityMessages } from './messages';

describe('gridSize', () => {
  it('matches the module: 8 at level 1, two more per level, at most 24', () => {
    expect([1, 2, 5, 9, 50].map(gridSize)).toEqual([8, 10, 16, 24, 24]);
    expect(gridSize(0)).toBe(8);
  });
});

describe('occupancy', () => {
  it('keys buildings by cell', () => {
    const map = occupancy({ level: 1, population: 0, buildPoints: 0, buildings: [{ buildingType: 'park', x: 2, y: 3 }] });
    expect(map.get('2,3')?.buildingType).toBe('park');
    expect(map.has('3,2')).toBe(false);
  });
});

describe('call', () => {
  it('posts a placement same-origin and returns the new city', async () => {
    const city = { level: 1, population: 0, buildPoints: 5, buildings: [{ buildingType: 'house', x: 0, y: 0 }] };
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(city), { status: 201 }));
    expect(await call('/city/placements', { method: 'POST', body: '{"buildingType":"house","x":0,"y":0}' }, fetchImpl)).toEqual({ ok: true, body: city });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/gamification/v1/city/placements');
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' } });
  });

  it('returns status and detail of a refusal, and status 0 offline, without throwing', async () => {
    const refusal = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ status: 409, code: 'CONFLICT', detail: 'Not enough build points' }), { status: 409 }));
    expect(await call('/city/placements', {}, refusal)).toEqual({ ok: false, status: 409, detail: 'Not enough build points' });
    expect(await call('/city', {}, vi.fn<typeof fetch>(async () => new Response('<html>', { status: 502 })))).toEqual({ ok: false, status: 502 });
    expect(await call('/city', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, status: 0 });
  });
});

describe('city messages', () => {
  it('has every string, building and source in both locales', () => {
    const [en, sv] = LOCALES.map(cityMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
    for (const type of BUILDING_TYPES) for (const m of [en, sv]) expect(m?.buildings[type]).toMatch(/\S/);
    expect(Object.keys(sv?.sources ?? {})).toEqual(Object.keys(en?.sources ?? {}));
  });
});

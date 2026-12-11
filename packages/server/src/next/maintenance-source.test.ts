import { describe, expect, it, vi } from 'vitest';
import { postgrestMaintenanceSource } from './maintenance-source.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('postgrestMaintenanceSource', () => {
  it('serves traffic (no flag) when Supabase is not configured', async () => {
    await expect(postgrestMaintenanceSource({})('exams')).resolves.toBeUndefined();
  });

  it('reads the module row from the admin schema with the anon key', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{ enabled: true, until: null }]));
    const source = postgrestMaintenanceSource({ url: 'https://proj.supabase.co/', anonKey: 'anon', fetch: fetchMock });
    await expect(source('exams')).resolves.toEqual({ enabled: true, until: null });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      'https://proj.supabase.co/rest/v1/maintenance?module=eq.exams&select=enabled,until,message_en,message_sv&limit=1',
    );
    expect(init?.headers).toMatchObject({ 'accept-profile': 'admin', apikey: 'anon', authorization: 'Bearer anon' });
  });

  it('returns undefined when the module has no row', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([]));
    const source = postgrestMaintenanceSource({ url: 'https://p.supabase.co', anonKey: 'k', fetch: fetchMock });
    await expect(source('exams')).resolves.toBeUndefined();
  });

  it('throws on an HTTP error so the checker keeps the last good value', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'nope' }, 401));
    const source = postgrestMaintenanceSource({ url: 'https://p.supabase.co', anonKey: 'k', fetch: fetchMock });
    await expect(source('exams')).rejects.toThrow('HTTP 401');
  });
});

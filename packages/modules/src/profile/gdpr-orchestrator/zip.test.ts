import { describe, expect, it } from 'vitest';
import { unzip } from './zip.test-helper.js';
import { zip } from './zip.js';

describe('zip', () => {
  it('writes deflated entries with UTF-8 names that read back byte for byte', () => {
    const files = { 'README.txt': 'Formla – dina personuppgifter\n', 'profile.json': JSON.stringify({ a: 'x'.repeat(5000) }), 'empty.json': '' };
    const archive = zip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) })), new Date('2026-12-20T10:11:12Z'));
    expect(unzip(archive)).toEqual(files);
    expect(archive.length).toBeLessThan(1000);
    // DOS date 2026-12-20 and time 10:11:12 in the first local header
    expect(archive.readUInt16LE(12)).toBe(((2026 - 1980) << 9) | (12 << 5) | 20);
    expect(archive.readUInt16LE(10)).toBe((10 << 11) | (11 << 5) | 6);
  });

  it('writes an empty archive', () => {
    expect(zip([], new Date('2026-12-20T00:00:00Z'))).toEqual(Buffer.from([0x50, 0x4b, 5, 6, ...new Array<number>(18).fill(0)]));
  });
});

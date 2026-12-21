import { crc32, inflateRawSync } from 'node:zlib';

/** Reads every entry back through the central directory, as an unzip tool does, checking signatures, sizes and CRCs. */
export function unzip(archive: Buffer): Record<string, string> {
  const check = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`bad zip: ${what}`);
  };
  const end = archive.length - 22;
  check(archive.readUInt32LE(end) === 0x06054b50, 'end of central directory');
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const files: Record<string, string> = {};
  for (let i = 0; i < count; i += 1) {
    check(archive.readUInt32LE(at) === 0x02014b50, 'central header');
    const crc = archive.readUInt32LE(at + 16);
    const size = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const offset = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    check(archive.readUInt32LE(offset) === 0x04034b50 && archive.readUInt32LE(offset + 14) === crc, `local header of ${name}`);
    const start = offset + 30 + archive.readUInt16LE(offset + 26);
    const data = inflateRawSync(archive.subarray(start, start + size));
    check(data.length === archive.readUInt32LE(at + 24) && crc32(data) === crc, `data of ${name}`);
    files[name] = data.toString('utf8');
    at += 46 + nameLength;
  }
  return files;
}

import { crc32, deflateRawSync } from 'node:zlib';

/**
 * A deflated ZIP archive (PKWARE APPNOTE 6.3, no ZIP64) of in-memory files, with UTF-8 names. Exports are small JSON
 * files, so Node's zlib is enough and no archive dependency is needed. Throws above the ZIP32 limits.
 */
export function zip(files: readonly { name: string; data: Uint8Array }[], at: Date): Buffer {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2);
  const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const body = deflateRawSync(file.data);
    if (offset + body.length > 0xffff_fff0 || file.data.length > 0xffff_ffff) throw new Error('export archive exceeds ZIP32 limits');
    // version 2.0, flag bit 11 (UTF-8 names), method 8 (deflate)
    const common = [20, 0x0800, 8, time, date] as const;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    common.forEach((v, i) => local.writeUInt16LE(v, 4 + i * 2));
    local.writeUInt32LE(crc32(file.data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    common.forEach((v, i) => central.writeUInt16LE(v, 6 + i * 2));
    local.copy(central, 16, 14, 26);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

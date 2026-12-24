// A zip file with stored (not compressed) text files: all that WordPress needs to install a plugin.
import { crc32 } from "node:zlib";

export function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], index: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), path = Buffer.from(name);
    // The fields both headers share: version, flags (UTF-8 names), method, time, date (1 Jan 2026), checksum, sizes, name length.
    const common = Buffer.alloc(26);
    [20, 0x800, 0, 0, (46 << 9) | (1 << 5) | 1].forEach((v, i) => common.writeUInt16LE(v, i * 2));
    common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(data.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(path.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), common, path, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    index.push(Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([20, 0]), common, tail, path]));
    parts.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt16LE(index.length, 8); end.writeUInt16LE(index.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// Wraps the chosen raw deflate bytes (fixtures/entry.deflate) in a minimal but spec-valid
// zip so the yauzl tier needs no 579 KB jar and no download. yauzl validates these headers
// strictly, so CRC-32 (of the *uncompressed* data), sizes, central directory and EOCD must
// all be correct. CRC/sizes come from entry.meta.json captured at extraction time.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixturesDir, loadFixture } from './_harness.mjs';

const { deflate, meta } = loadFixture();
const name = Buffer.from(meta.fileName, 'utf8');
const crc = meta.crc32 >>> 0;
const cSize = deflate.length;
const uSize = meta.uncompressedSize;

const local = Buffer.alloc(30 + name.length);
local.writeUInt32LE(0x04034b50, 0); // local file header signature
local.writeUInt16LE(20, 4); // version needed
local.writeUInt16LE(0, 6); // general purpose flags
local.writeUInt16LE(8, 8); // method: deflate
local.writeUInt16LE(0, 10); // mod time
local.writeUInt16LE(0, 12); // mod date
local.writeUInt32LE(crc, 14);
local.writeUInt32LE(cSize, 18);
local.writeUInt32LE(uSize, 22);
local.writeUInt16LE(name.length, 26);
local.writeUInt16LE(0, 28); // extra length
name.copy(local, 30);

const central = Buffer.alloc(46 + name.length);
central.writeUInt32LE(0x02014b50, 0); // central directory header signature
central.writeUInt16LE(20, 4); // version made by
central.writeUInt16LE(20, 6); // version needed
central.writeUInt16LE(0, 8); // flags
central.writeUInt16LE(8, 10); // method
central.writeUInt16LE(0, 12); // mod time
central.writeUInt16LE(0, 14); // mod date
central.writeUInt32LE(crc, 16);
central.writeUInt32LE(cSize, 20);
central.writeUInt32LE(uSize, 24);
central.writeUInt16LE(name.length, 28);
central.writeUInt16LE(0, 30); // extra length
central.writeUInt16LE(0, 32); // comment length
central.writeUInt16LE(0, 34); // disk number start
central.writeUInt16LE(0, 36); // internal attrs
central.writeUInt32LE(0, 38); // external attrs
central.writeUInt32LE(0, 42); // relative offset of local header
name.copy(central, 46);

const localAndData = Buffer.concat([local, deflate]);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
eocd.writeUInt16LE(0, 4); // disk number
eocd.writeUInt16LE(0, 6); // disk with central dir
eocd.writeUInt16LE(1, 8); // entries this disk
eocd.writeUInt16LE(1, 10); // total entries
eocd.writeUInt32LE(central.length, 12); // central dir size
eocd.writeUInt32LE(localAndData.length, 16); // central dir offset
eocd.writeUInt16LE(0, 20); // comment length

const zip = Buffer.concat([localAndData, central, eocd]);
const out = join(fixturesDir, 'fixture.zip');
writeFileSync(out, zip);
console.log(`wrote ${out} ${zip.length} bytes (entry ${meta.fileName}, ${uSize} B uncompressed)`);

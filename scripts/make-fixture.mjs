// Generates the committed, fully-synthetic, license-clean fixture: a poorly-compressible
// ~256 KB payload (seeded PRNG, no Math.random/Date.now so it is byte-for-byte deterministic)
// deflate-compressed so its compressed region spans several reads. The bug is size/shape
// driven, not content driven (see README), so synthetic bytes reproduce it just as the real
// jar entry does — without shipping any third-party data.
//
// Commit the OUTPUT, not just this script: zlib.deflateRawSync output can vary across zlib
// versions, and the cross-version comparison must run on identical input bytes.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

import { fixturesDir } from './_harness.mjs';

const UNCOMPRESSED = 384 * 1024;

// xorshift32 — tiny deterministic PRNG. We build *semi-compressible* data (mostly a repeating
// structure with periodic PRNG noise) so it mimics a real class file: it deflates to ~100 KB,
// which spans two 64 KB reads. The hang drops the final read, so a large, obvious fraction of
// the decompressed output goes missing (like the real jar entry's ~95%), not just a few bytes.
function fill(buf, seed) {
	let x = seed >>> 0;
	for (let i = 0; i < buf.length; i++) {
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		// ~1 in 6 bytes is random noise; the rest is a low-entropy ramp -> compresses ~3-4x.
		buf[i] = x % 6 === 0 ? x & 0xff : (i >> 4) & 0x3f;
	}
}

// CRC-32 (IEEE) of the uncompressed data, for the zip headers built by make-zip.mjs.
function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		crc ^= buf[i];
		for (let b = 0; b < 8; b++) {
			crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

const raw = Buffer.allocUnsafe(UNCOMPRESSED);
fill(raw, 0x9e3779b9);
const deflate = zlib.deflateRawSync(raw, { level: 6 });

writeFileSync(join(fixturesDir, 'entry.deflate'), deflate);
const meta = {
	source: 'synthetic (scripts/make-fixture.mjs, xorshift32 seed 0x9e3779b9)',
	fileName: 'synthetic.bin',
	compressionMethod: 8,
	crc32: crc32(raw),
	compressedSize: deflate.length,
	uncompressedSize: raw.length,
	capturedDeflateBytes: deflate.length,
};
writeFileSync(join(fixturesDir, 'entry.meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
console.log('wrote fixtures/entry.deflate', deflate.length, 'bytes (deflate),', raw.length, 'uncompressed');
console.log(meta);

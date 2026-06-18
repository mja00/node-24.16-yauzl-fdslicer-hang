'use strict';
// Node 24.16.0 regression: a Readable that sets `this.destroyed = true` immediately before
// `push(null)` (and pushes its data asynchronously) loses its final chunk when piped through
// zlib.createInflateRaw() — inflate never receives the deflate end-marker, never emits 'end'.
//
// This is the minimal essence of a hang seen via yauzl / extract-zip (whose fd-slicer
// dependency uses exactly this Readable pattern). No third-party deps, no files, no network.
//
// Run:  node node-repro.cjs
//   Node <= 24.15.0          -> "OK end fired: 393216/393216 bytes"
//   Node 24.16.0 / 26.1.0    -> "BUG: no 'end'; delivered 295677/393216 (75.2%)"
const { Readable } = require('node:stream');
const zlib = require('node:zlib');

// Build a ~384 KB semi-compressible buffer (deterministic), deflate it to ~170 KB so the
// compressed stream spans several 64 KB reads. Content is irrelevant; size/chunking is not.
const raw = Buffer.allocUnsafe(384 * 1024);
let x = 0x9e3779b9 >>> 0;
for (let i = 0; i < raw.length; i++) {
	x ^= x << 13;
	x ^= x >>> 17;
	x ^= x << 5;
	x >>>= 0;
	raw[i] = x % 6 === 0 ? x & 0xff : (i >> 4) & 0x3f;
}
const compressed = zlib.deflateRawSync(raw, { level: 6 });

// A Readable that reproduces the two load-bearing details of fd-slicer's ReadStream._read:
//   1. data chunks are pushed ASYNCHRONOUSLY (here via setImmediate; fd-slicer uses fs.read),
//   2. on the end path it assigns the MANAGED `destroyed` property before calling push(null).
// Removing line (2) — or piping into a PassThrough instead of inflateRaw — makes the hang vanish.
class FdSliceLikeReadable extends Readable {
	constructor(buf) {
		super();
		this.buf = buf;
		this.pos = 0;
		this.ended = false;
	}

	_read(n) {
		if (this.ended) return;
		const toRead = Math.min(this._readableState.highWaterMark, n, this.buf.length - this.pos);
		if (toRead <= 0) {
			this.destroyed = true; // <-- the trigger; comment this out and 'end' fires normally
			this.ended = true;
			this.push(null);
			return;
		}
		const start = this.pos;
		this.pos += toRead;
		setImmediate(() => this.push(this.buf.subarray(start, start + toRead)));
	}
}

let bytes = 0;
const inflate = new FdSliceLikeReadable(compressed).pipe(zlib.createInflateRaw());
inflate.on('data', (chunk) => {
	bytes += chunk.length;
});
inflate.on('end', () => console.log(`OK end fired: ${bytes}/${raw.length} bytes`));
inflate.on('error', (err) => console.log(`ERROR: ${err.message}`));

// On 24.16+ no handle keeps the loop alive once the tail is dropped, so the process exits
// with 'end' never having fired — the "unsettled await" symptom real apps hit.
process.on('exit', () => {
	if (bytes !== raw.length) {
		console.log(`BUG: no 'end'; delivered ${bytes}/${raw.length} (${((bytes / raw.length) * 100).toFixed(1)}%)`);
	}
});

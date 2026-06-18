// Tier C (PRIMARY, zero third-party deps): a faithful clone of fd-slicer 1.x's ReadStream
// piped into createInflateRaw. Built-in modules only, so nodejs/node maintainers run it
// with nothing but `node scripts/repro-zero-dep.mjs`.
//
// The load-bearing detail (verified against fd-slicer's source) is the END PATH: it mutates
// the *managed* `destroyed` property to true immediately before push(null), and it pushes
// data asynchronously from inside an fs.read callback. Plain fs.createReadStream never does
// this, which is why every plain-fs pipeline works on 24.16 while this one hangs.
import fs from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

import { consume, fixturesDir, loadFixture } from './_harness.mjs';

const { meta } = loadFixture();
const file = join(fixturesDir, 'entry.deflate');
const size = fs.statSync(file).size;

// Mirrors fd-slicer@1.x ReadStream: reads fd byte ranges via fs.read (async), advances pos,
// and on the end path sets `this.destroyed = true` before `this.push(null)`.
class FdSliceReadStream extends Readable {
	constructor(fd, { start = 0, end, ...options } = {}) {
		super(options);
		this.fd = fd;
		this.pos = start;
		this.endOffset = end; // exclusive, like fd-slicer
		this.destroyedByUs = false;
	}

	_read(n) {
		if (this.destroyedByUs) return;
		let toRead = Math.min(this._readableState.highWaterMark, n);
		if (this.endOffset != null) {
			toRead = Math.min(toRead, this.endOffset - this.pos);
		}
		if (toRead <= 0) {
			// The fd-slicer antipattern: flip the managed `destroyed` flag, then signal end.
			this.destroyed = true;
			this.destroyedByUs = true;
			this.push(null);
			return;
		}
		// allocUnsafe is behavior-equivalent to fd-slicer's deprecated `new Buffer(toRead)`
		// (both uninitialized) but avoids the deprecation warning; push() only exposes the
		// written slice, so the uninitialized tail is never observed.
		const buffer = Buffer.allocUnsafe(toRead);
		fs.read(this.fd, buffer, 0, toRead, this.pos, (err, bytesRead) => {
			if (err) {
				this.destroy(err);
			} else if (bytesRead === 0) {
				this.destroyed = true;
				this.destroyedByUs = true;
				this.push(null);
			} else {
				this.pos += bytesRead;
				this.push(buffer.subarray(0, bytesRead));
			}
		});
	}
}

console.log(`node ${process.version} | tier=zero-dep file=entry.deflate size=${size}`);

fs.open(file, 'r', (err, fd) => {
	if (err) {
		console.log(`RESULT=crash label=zero-dep msg=${JSON.stringify(err.message)}`);
		process.exit(2);
	}
	const readStream = new FdSliceReadStream(fd, { start: 0, end: size });
	const inflate = zlib.createInflateRaw();
	readStream.on('error', (e) => console.log(`read err ${e.message}`));
	consume(readStream.pipe(inflate), meta.uncompressedSize, 'zero-dep');
});

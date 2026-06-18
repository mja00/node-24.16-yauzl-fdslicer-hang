// Tier B (yauzl-free): drives fd-slicer's ReadStream directly into createInflateRaw, with
// no yauzl in the chain. Isolates fd-slicer's hand-rolled Readable as the sole component
// that differs from the plain-fs pipelines that all WORK on 24.16 (see README).
import fs from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

import FdSlicer from 'fd-slicer';

import { consume, fixturesDir, loadFixture } from './_harness.mjs';

const { meta } = loadFixture();
const file = join(fixturesDir, 'entry.deflate');
const size = fs.statSync(file).size;

console.log(`node ${process.version} | tier=fd-slicer file=entry.deflate size=${size}`);

fs.open(file, 'r', (err, fd) => {
	if (err) {
		console.log(`RESULT=crash label=fd-slicer msg=${JSON.stringify(err.message)}`);
		process.exit(2);
	}
	const slicer = FdSlicer.createFromFd(fd);
	const readStream = slicer.createReadStream({ start: 0, end: size });
	const inflate = zlib.createInflateRaw();
	readStream.on('error', (e) => console.log(`read err ${e.message}`));
	consume(readStream.pipe(inflate), meta.uncompressedSize, 'fd-slicer');
});

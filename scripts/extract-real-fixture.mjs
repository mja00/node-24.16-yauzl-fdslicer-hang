// Pulls the raw (still-deflated) bytes of the largest deflate entry out of a zip/jar,
// plus the metadata needed to rebuild a minimal valid zip around it. Cross-check fixture
// against the synthetic one; the original report's trigger is `collective.jar`.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import yauzl from 'yauzl';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, '..', 'fixtures');
const JAR = process.argv[2] || '/tmp/collective.jar';

yauzl.open(JAR, { lazyEntries: true, autoClose: false }, (err, zip) => {
	if (err) {
		console.error('open error:', err.message);
		process.exit(1);
	}
	let best = null; // largest deflate entry by uncompressedSize
	const entries = [];
	zip.on('entry', (entry) => {
		// compressionMethod 8 === deflate; we want a large one so its compressed region spans many reads.
		if (entry.compressionMethod === 8) {
			entries.push(entry);
			if (!best || entry.uncompressedSize > best.uncompressedSize) best = entry;
		}
		zip.readEntry();
	});
	zip.on('end', () => {
		if (!best) {
			console.error('no deflate entries found in', JAR);
			process.exit(1);
		}
		// Re-open the chosen entry without decompression to capture its raw deflate bytes.
		zip.openReadStream(best, { decompress: false }, (e, stream) => {
			if (e) {
				console.error('openReadStream error:', e.message);
				process.exit(1);
			}
			const bufs = [];
			stream.on('data', (c) => bufs.push(c));
			stream.on('end', () => {
				const deflate = Buffer.concat(bufs);
				writeFileSync(join(fixturesDir, 'entry.deflate'), deflate);
				const meta = {
					source: JAR,
					fileName: best.fileName,
					compressionMethod: best.compressionMethod,
					crc32: best.crc32 >>> 0,
					compressedSize: best.compressedSize,
					uncompressedSize: best.uncompressedSize,
					capturedDeflateBytes: deflate.length,
				};
				writeFileSync(join(fixturesDir, 'entry.meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
				console.log('wrote fixtures/entry.deflate', deflate.length, 'bytes');
				console.log(meta);
				zip.close();
				process.exit(0);
			});
		});
	});
	zip.readEntry();
});

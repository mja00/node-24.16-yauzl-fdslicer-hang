// Tier A (oracle): the real yauzl@2.10 pipeline. This is the exact path that hangs in
// production (and in extract-zip, nodejs/node#63487). Opens fixtures/fixture.zip and reads
// the single large deflate entry. Confirms the regression bracket on our committed fixture.
import { join } from 'node:path';

import yauzl from 'yauzl';

import { consume, fixturesDir, loadFixture } from './_harness.mjs';

const { meta } = loadFixture();
const ZIP = process.argv[2] || join(fixturesDir, 'fixture.zip');

console.log(`node ${process.version} | tier=yauzl zip=${ZIP}`);

yauzl.open(ZIP, { lazyEntries: true }, (err, zip) => {
	if (err) {
		console.log(`RESULT=crash label=yauzl msg=${JSON.stringify(err.message)}`);
		process.exit(2);
	}
	zip.on('entry', (entry) => {
		if (entry.compressionMethod === 8 && entry.uncompressedSize >= 120000) {
			zip.openReadStream(entry, (e, stream) => {
				if (e) {
					console.log(`RESULT=crash label=yauzl msg=${JSON.stringify(e.message)}`);
					process.exit(2);
				}
				consume(stream, entry.uncompressedSize, 'yauzl');
			});
		} else {
			zip.readEntry();
		}
	});
	zip.readEntry();
});

void meta;

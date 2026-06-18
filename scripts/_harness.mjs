// Shared result-reporting harness for all three repro tiers, so the PASS/HANG contract is
// defined once. Each repro builds its own pipeline and hands the final (endpoint) stream
// here; we count bytes and emit a single machine-readable RESULT line the matrix parses.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const fixturesDir = join(here, '..', 'fixtures');

// Exit codes double as the git-bisect predicate: 0 = good (clean `end`), nonzero = bad.
export const EXIT = { end: 0, hang: 1, error: 3, short: 4 };

export function loadFixture() {
	const deflate = readFileSync(join(fixturesDir, 'entry.deflate'));
	const meta = JSON.parse(readFileSync(join(fixturesDir, 'entry.meta.json'), 'utf8'));
	return { deflate, meta };
}

function timeoutMs() {
	// REPRO_TIMEOUT_MS=0 => "pure" mode: no timer, so the authentic event-loop-drains symptom
	// shows through (process exits with the await unsettled). Default: a referenced timer that
	// represents the real-world pending handle (app's own timeout/server) which turns the
	// dropped `end` into an observable infinite hang, and bounds the run for the matrix.
	const v = process.env.REPRO_TIMEOUT_MS;
	if (v === undefined) return 8000;
	const n = Number(v);
	return Number.isFinite(n) ? n : 8000;
}

function activeHandles() {
	if (typeof process.getActiveResourcesInfo !== 'function') return 'n/a';
	return `[${process.getActiveResourcesInfo().join(',')}]`;
}

// Consume `stream`, expecting `expected` decompressed bytes. Reports RESULT and exits.
export function consume(stream, expected, label) {
	let bytes = 0;
	let settled = false;
	const startedAt = process.hrtime.bigint();

	const finish = (result, extra) => {
		if (settled) return;
		settled = true;
		const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
		const pct = expected ? ((bytes / expected) * 100).toFixed(1) : '0';
		console.log(
			`RESULT=${result} label=${label} bytes=${bytes} expected=${expected} pct=${pct} ms=${ms.toFixed(0)}` +
				(extra ? ` ${extra}` : ''),
		);
		process.exit(result === 'end' ? EXIT.end : result === 'error' ? EXIT.error : result === 'end-short' ? EXIT.short : EXIT.hang);
	};

	stream.on('data', (c) => {
		bytes += c.length;
	});
	stream.on('end', () => finish(bytes === expected ? 'end' : 'end-short'));
	stream.on('error', (e) => finish('error', `msg=${JSON.stringify(e.message)}`));

	const ms = timeoutMs();
	if (ms > 0) {
		setTimeout(() => finish('hang', `handles=${activeHandles()}`), ms);
	} else {
		// Pure mode: no timer keeps us alive. If the loop drains before `end`, that IS the bug.
		process.on('exit', () => {
			if (!settled) {
				const pct = expected ? ((bytes / expected) * 100).toFixed(1) : '0';
				console.log(`RESULT=hang label=${label} bytes=${bytes} expected=${expected} pct=${pct} reason=event-loop-drained`);
			}
		});
	}
}

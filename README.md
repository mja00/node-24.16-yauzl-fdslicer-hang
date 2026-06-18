# Node 24.16.0 regression: `Readable` that sets `destroyed = true` before `push(null)` drops its tail through `createInflateRaw`

A `Readable` stream that **assigns the managed `destroyed` property to `true` immediately
before `push(null)`** (and pushes its data asynchronously) **loses its final chunk** when
piped through `zlib.createInflateRaw()`. Inflate never receives the deflate end-marker, so
it **never emits `end`**. Once the dropped tail leaves nothing else on the event loop, the
awaiting promise simply never settles ("Detected unsettled top-level await").

Introduced in **Node 24.16.0**, **still present in 26.1.0**. Last good release: **24.15.0**.

This is the root cause behind real-world hangs in **[`yauzl`](https://github.com/thejoshwolfe/yauzl)**
and **[`extract-zip`](https://github.com/maxogden/extract-zip)** (see
[nodejs/node#63487](https://github.com/nodejs/node/issues/63487)): both go through
[`fd-slicer`](https://github.com/andrewrk/node-fd-slicer), whose `ReadStream._read` uses
exactly this pattern.

## Minimal reproduction (no dependencies, no files, no network)

[`snippet/node-repro.cjs`](snippet/node-repro.cjs) — built-in modules only:

```js
const { Readable } = require('node:stream');
const zlib = require('node:zlib');

const raw = Buffer.allocUnsafe(384 * 1024);
let x = 0x9e3779b9 >>> 0;
for (let i = 0; i < raw.length; i++) {
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
  raw[i] = x % 6 === 0 ? (x & 0xff) : ((i >> 4) & 0x3f);
}
const compressed = zlib.deflateRawSync(raw, { level: 6 });

class FdSliceLikeReadable extends Readable {
  constructor(buf) { super(); this.buf = buf; this.pos = 0; this.ended = false; }
  _read(n) {
    if (this.ended) return;
    const toRead = Math.min(this._readableState.highWaterMark, n, this.buf.length - this.pos);
    if (toRead <= 0) {
      this.destroyed = true;   // <-- the trigger; remove this line and 'end' fires normally
      this.ended = true;
      this.push(null);
      return;
    }
    const start = this.pos; this.pos += toRead;
    setImmediate(() => this.push(this.buf.subarray(start, start + toRead))); // async, like fs.read
  }
}

let bytes = 0;
const inflate = new FdSliceLikeReadable(compressed).pipe(zlib.createInflateRaw());
inflate.on('data', (c) => { bytes += c.length; });
inflate.on('end', () => console.log(`OK end fired: ${bytes}/${raw.length} bytes`));
process.on('exit', () => {
  if (bytes !== raw.length) console.log(`BUG: no 'end'; delivered ${bytes}/${raw.length}`);
});
```

```
$ node snippet/node-repro.cjs
# Node <= 24.15.0:        OK end fired: 393216/393216 bytes
# Node 24.16.0 / 26.1.0:  BUG: no 'end'; delivered 295677/393216 (75.2%)
```

## Affected versions (measured on this machine)

| Node | Result |
|------|--------|
| 22.22.2 | PASS |
| 24.13.0 | PASS |
| 24.15.0 | PASS — last good |
| **24.16.0** | **HANG — first bad** |
| 26.1.0 | **HANG — still broken on latest** |

24.16.0 shipped no zlib changes, but a batch of stream-internals backports (suspects in
[`bisect/README.md`](bisect/README.md)).

## Mechanism — what isolates the trigger

Two facts pin it down precisely:

1. **It is not the bytes, and not the pipe shape.** Feeding the *same* deflate bytes through
   plain `fs.createReadStream → createInflateRaw`, a chunk-size sweep, a byte-range read
   stream, yauzl's exact `PassThrough → Transform → inflateRaw → Transform` *shape*, and
   backpressured sinks **all work** on 24.16. The only thing that hangs is fd-slicer's
   hand-rolled `Readable`.
2. **It is the `destroyed = true` assignment.** Removing only that one line from the repro
   (an ablation) makes the identical script complete on 24.16.0. Likewise, swapping
   `createInflateRaw` for a `PassThrough` makes the hang vanish — so **both** the
   `destroyed`-mutating async source **and** the inflate transform are required.

So: a `Readable` mutates the managed `destroyed` flag, then `push(null)`. On 24.16+ the
chunk already buffered ahead of that `null` never drains downstream into inflate, which then
sits forever waiting for the end-marker. fd-slicer does exactly this in its `_read`:

```js
// node-fd-slicer/index.js
if (toRead <= 0) { self.destroyed = true; self.push(null); self.context.unref(); return; }
```

Captured mid-hang, the only active libuv handles are the two `PipeWrap`s of the pipe and
whatever timer the app happens to hold — no `fs` request is outstanding, matching the
"event loop idle, promise abandoned" signature.

## Tiers in this repo

| Script | Deps | Purpose |
|--------|------|---------|
| `snippet/node-repro.cjs` | none | **The repro to file upstream** — in-memory, single file |
| `scripts/repro-zero-dep.mjs` | none | Same trigger, reading a committed deflate fixture off an fd |
| `scripts/repro-fdslicer.mjs` | `fd-slicer` | Drives the real fd-slicer `ReadStream` (the actual culprit), no yauzl |
| `scripts/repro-yauzl.mjs` | `yauzl@2.10` | Oracle: the real production pipeline on a minimal committed zip |

```bash
node snippet/node-repro.cjs          # zero-dep, in-memory (recommended)
npm install                          # only needed for the fd-slicer / yauzl tiers
npm run repro:yauzl                  # ground-truth oracle
bash scripts/run-all-versions.sh snippet   # PASS/HANG/ERROR/CRASH table across fnm versions
```

### Fixtures

`fixtures/entry.deflate` + `fixtures/fixture.zip` are committed and **synthetic** (generated
by `scripts/make-fixture.mjs`, no third-party content). `scripts/make-zip.mjs` wraps the
deflate bytes in a minimal valid zip for the yauzl tier. `scripts/extract-real-fixture.mjs`
can instead capture the original trigger (`GlobalVariables.class` from
`collective-1.18.2-6.53.jar`) for cross-checking; the synthetic fixture reproduces
identically.

## Bisecting the exact commit

See [`bisect/README.md`](bisect/README.md). `bisect/bisect-run.sh` is a ready-to-use
`git bisect run` predicate against a nodejs/node checkout (not run here — each step compiles
Node).

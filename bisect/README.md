# Bisecting the exact Node commit

This pins the commit between `v24.15.0` (good) and `v24.16.0` (bad) that introduced the
hang. **Not run here** — each step compiles Node from source (~20–40 min on a typical
machine), which needs a C/C++ toolchain, Python, and several GB of disk.

## Steps

```bash
git clone https://github.com/nodejs/node.git
cd node
git bisect start v24.16.0 v24.15.0        # bad, then good
git bisect run /path/to/node-regression-repro/bisect/bisect-run.sh
```

`bisect-run.sh` builds each candidate and runs the dependency-free snippet
(`snippet/node-repro.cjs`): exit 0 = good (`OK end fired`), 1 = bad (hang), 125 = skip
(build failure). `git bisect` prints the first bad commit when it converges.

## Prime suspects (24.16.0 stream-internals backports)

The trigger is a `Readable` that assigns the managed `destroyed` property to `true`
immediately before `push(null)`; the buffered tail chunk then never drains through
`createInflateRaw`. Most likely candidates:

- **nodejs/node#62557** — noop pause/resume on destroyed streams (top suspect)
- **nodejs/node#62559 / #62824** — duplexify refactor / cross-destruction
- **nodejs/node#62556** — nested compose error propagation

To shortcut, you can `git bisect good`/`bad` manually around these commits first.

## Speed tips

- Set `JOBS` to taste (defaults to `nproc`).
- `ccache` dramatically cuts rebuild time across steps.
- The build dir is reused incrementally between steps; don't `make clean` between them.

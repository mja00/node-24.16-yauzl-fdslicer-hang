#!/usr/bin/env bash
# `git bisect run` predicate for a nodejs/node checkout. Builds the candidate Node and runs
# the dependency-free snippet under it.
#   exit 0   -> GOOD (snippet printed "OK end fired")
#   exit 1   -> BAD  (snippet hung / printed "BUG")
#   exit 125 -> SKIP (this commit failed to build)
#
# Usage, from inside a nodejs/node git checkout:
#   git bisect start v24.16.0 v24.15.0
#   git bisect run /path/to/this/repo/bisect/bisect-run.sh
set -u

SNIPPET="${REPRO_SNIPPET:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/snippet/node-repro.cjs}"
JOBS="${JOBS:-$(nproc)}"

# Configure once; subsequent bisect steps reuse the build dir incrementally.
if [[ ! -x ./node ]] || [[ configure -nt config.status ]]; then
	./configure || exit 125
fi
make -j"$JOBS" || exit 125

out="$(timeout 30 ./node "$SNIPPET" 2>&1)"
echo "$out"
if printf '%s\n' "$out" | grep -q '^OK end fired'; then
	exit 0
fi
exit 1

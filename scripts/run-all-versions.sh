#!/usr/bin/env bash
# Runs a repro tier across every fnm-installed Node version and prints a PASS/HANG/ERROR/CRASH
# table. Each repro self-times-out (REPRO_TIMEOUT_MS) and we also wrap in `timeout` as a
# backstop, so a genuine hang can never wedge the matrix. Outcome is read from the RESULT=
# token the script prints (or the timeout's exit 124).
set -u

TIER="${1:-zero-dep}"        # zero-dep | fdslicer | yauzl | snippet
VERSIONS=(22.22.2 24.13.0 24.15.0 24.16.0 26.1.0)
SCRIPT_TIMEOUT_MS=8000       # in-script timer (must be < harness timeout below)
HARNESS_TIMEOUT_S=20         # external backstop

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(dirname "$here")"

case "$TIER" in
	snippet) target="$repo/snippet/node-repro.cjs" ;;
	*)       target="$repo/scripts/repro-$TIER.mjs" ;;
esac

if [[ ! -f "$target" ]]; then
	echo "no such tier: $TIER ($target)" >&2
	exit 2
fi

printf '%-10s %-7s %s\n' "VERSION" "STATUS" "DETAIL"
printf '%-10s %-7s %s\n' "-------" "------" "------"

for v in "${VERSIONS[@]}"; do
	out="$(REPRO_TIMEOUT_MS="$SCRIPT_TIMEOUT_MS" timeout "$HARNESS_TIMEOUT_S" fnm exec --using="$v" node "$target" 2>&1)"
	code=$?
	line="$(printf '%s\n' "$out" | grep -oE 'RESULT=[a-z-]+ .*' | tail -1)"

	# The standalone snippet prints its own OK/BUG lines instead of a RESULT= token.
	snippet_line="$(printf '%s\n' "$out" | grep -oE '^(OK end fired|BUG: no).*' | tail -1)"

	if [[ $code -eq 124 ]]; then
		status="HANG"; detail="killed by external timeout (${HARNESS_TIMEOUT_S}s)"
	elif [[ "$snippet_line" == OK\ end* ]]; then
		status="PASS"; detail="$snippet_line"
	elif [[ "$snippet_line" == BUG:* ]]; then
		status="HANG"; detail="$snippet_line"
	elif [[ "$line" == RESULT=end\ * ]]; then
		status="PASS"; detail="$line"
	elif [[ "$line" == RESULT=hang* ]]; then
		status="HANG"; detail="$line"
	elif [[ "$line" == RESULT=error* ]]; then
		status="ERROR"; detail="$line"
	elif [[ "$line" == RESULT=end-short* ]]; then
		status="HANG"; detail="$line"
	else
		status="CRASH"; detail="$(printf '%s' "$out" | tr '\n' ' ' | cut -c1-120)"
	fi
	printf '%-10s %-7s %s\n' "$v" "$status" "$detail"
done

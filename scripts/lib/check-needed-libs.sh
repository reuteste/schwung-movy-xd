#!/usr/bin/env bash
# check-needed-libs.sh <elf>... — every shared library a shipped binary asks for
# must be one that EVERY AbletonOS has. A missing one is not a build error and
# not a crash either: the program just never starts (movy-link and libatomic,
# AbletonOS 3.16). Link a library that is not on this list statically.
set -euo pipefail
READELF="${CROSS_PREFIX:-aarch64-unknown-linux-gnu-}readelf"
OK=" libc.so.6 libm.so.6 libdl.so.2 libpthread.so.0 librt.so.1 libgcc_s.so.1 ld-linux-aarch64.so.1 "
bad=0
for f in "$@"; do
    # Read first: a readelf that fails must not look like "needs nothing".
    dyn="$("$READELF" -d "$f")" || { echo "ERROR: cannot read $f" >&2; exit 1; }
    for lib in $(printf '%s\n' "$dyn" | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p'); do
        case "$OK" in *" $lib "*) ;; *) echo "ERROR: $(basename "$f") needs $lib, which not every Move has" >&2; bad=1 ;; esac
    done
done
exit $bad

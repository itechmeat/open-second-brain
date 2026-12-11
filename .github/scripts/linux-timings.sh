#!/usr/bin/env bash
# Refreshes `.github/linux-test-timings.json` from a CI run's `linux-timings-*`
# artifacts. Usage: .github/scripts/linux-timings.sh [run-id]. See test-timings.sh.
exec "$(dirname "$0")/test-timings.sh" linux "$@"

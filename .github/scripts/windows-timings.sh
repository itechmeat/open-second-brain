#!/usr/bin/env bash
# Refreshes `.github/windows-test-timings.json` from a CI run's `windows-timings-*`
# artifacts. Usage: .github/scripts/windows-timings.sh [run-id]. See test-timings.sh.
exec "$(dirname "$0")/test-timings.sh" windows "$@"

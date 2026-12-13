#!/usr/bin/env bash
# Folds a CI run's `linux-timings-*` artifacts into
# `.github/test-timings/linux/<run-id>.json`.
# Usage: .github/scripts/linux-timings.sh [run-id]. See test-timings.sh.
exec "$(dirname "$0")/test-timings.sh" linux "$@"

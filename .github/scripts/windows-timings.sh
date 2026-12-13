#!/usr/bin/env bash
# Folds a CI run's `windows-timings-*` artifacts into
# `.github/test-timings/windows/<run-id>.json`.
# Usage: .github/scripts/windows-timings.sh [run-id]. See test-timings.sh.
exec "$(dirname "$0")/test-timings.sh" windows "$@"

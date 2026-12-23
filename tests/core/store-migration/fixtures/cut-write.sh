#!/usr/bin/env bash
# Run a command whose writes the kernel refuses past 8 KiB, as a full disk does.
trap '' XFSZ
ulimit -f 8
exec "$@"

# Tasks

## 1. Files of other programs

- [x] 1.1 Failing tests: mode, link, absent and unreadable configuration of each host, install and uninstall, temporary files included.
- [x] 1.2 The atomic writer keeps the access of an existing file and can follow a link.
- [x] 1.3 The adapters, the permission rules, the machine configuration and the upgrade use it.
- [x] 1.4 Snapshot archives are private.

## 2. Git history

- [x] 2.1 Failing tests: a bound below the range, merges, a rewritten history, an interrupted run, commits passed over earlier.
- [x] 2.2 The watermark moves only over a range read whole; the rest is reported.
- [x] 2.3 Manual, reference, help text and feature catalogue say so.

- [x] 2.4 A named bound brings the newest commits, the digest orders by commit time, and the whole history is listed only when a gap is possible.

## 3. Guards

- [x] 3.1 Tests of the migration gate of `brain init` and of the write guards of the explicit upgrade and the git ingest; each fails when its guard is removed.

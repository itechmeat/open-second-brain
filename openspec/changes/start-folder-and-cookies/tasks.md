# Tasks

## 1. The start folder

- [x] 1.1 Hand Bun the flags in every launcher, in the package's own launcher and in the native forwarder, and ship the empty file for Windows (`start-folder`, first requirement: `tests/scripts/start-folder-flags.test.ts`; the shared tool server: `tests/mcp/shared/forwarder.test.ts`).
- [x] 1.2 Leave exported variables alone, and read a file named in `BUN_OPTIONS` (second requirement: `tests/scripts/start-folder-flags.test.ts`).
- [x] 1.3 Hold the list equal in every file that starts Bun, and carry it into the processes the product starts itself (third requirement: `tests/scripts/start-folder-flags.test.ts`, `tests/core/maintenance/o2b-command.test.ts`, `tests/python/test_memory_provider.py`).
- [x] 1.4 Register Grok Build and the hosts of a registry install with the flags, and read registrations with and without them (fourth requirement: `tests/core/install/grok-asset.test.ts`, `tests/core/install/grok-hook-timeout.test.ts`, `tests/core/install/registry-command.test.ts`, `tests/core/install/registry-install.test.ts`, `tests/scripts/registry-install.test.ts`, `tests/core/install/command-probe.test.ts`).

## 2. The redactor

- [x] 2.1 Hide a login cookie by its place, in text and in structured data (`secret-redaction`, first requirement: `tests/core/redactor-cookies.test.ts`).
- [x] 2.2 Leave cookie files, other programs, prose and code as they are (second requirement: `tests/core/redactor-cookies.test.ts`).
- [x] 2.3 Hide the tokens of more vendors by the shapes the vendors publish (third requirement: `tests/core/redactor-cookies.test.ts`).
- [x] 2.4 Bound every run of the new expressions (fourth requirement: `tests/core/redactor-cookies-linear.test.ts`).

## 3. Records

- [x] 3.1 Rebuild the OpenClaw bundle and the list of packed files.
- [x] 3.2 Documents and changelog, with the two gaps that remain.

## 4. Open

- [ ] 4.1 Settle the findings that are still open on the code.
- [ ] 4.2 Merge the change into `main`.

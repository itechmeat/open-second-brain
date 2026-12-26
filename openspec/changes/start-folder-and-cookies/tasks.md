# Tasks

## 1. The start folder

- [x] 1.1 Hand Bun the flags in every launcher, in the package's own launcher and in the native forwarder, and ship the empty file for Windows (`start-folder`, first requirement: `tests/scripts/start-folder-flags.test.ts`; the shared tool server: `tests/mcp/shared/forwarder.test.ts`).
- [x] 1.2 Leave exported variables alone, and read a file named in `BUN_OPTIONS` (second requirement: `tests/scripts/start-folder-flags.test.ts`).
- [x] 1.3 Hold the list equal in every file that starts Bun, and carry it into the processes the product starts itself (third requirement: `tests/scripts/start-folder-flags.test.ts`, `tests/core/maintenance/o2b-command.test.ts`, `tests/python/test_memory_provider.py`).
- [x] 1.4 Register Grok Build and the hosts of a registry install with the flags, and read registrations with and without them (fourth requirement: `tests/core/install/grok-asset.test.ts`, `tests/core/install/grok-hook-timeout.test.ts`, `tests/core/install/registry-command.test.ts`, `tests/core/install/registry-install.test.ts`, `tests/scripts/registry-install.test.ts`, `tests/core/install/command-probe.test.ts`).

- [x] 1.5 Follow a project's link only where this machine made it, in the product and in the memory provider for Hermes, and tell a person once (fifth and sixth requirement: `tests/core/brain/pointer.test.ts`, `tests/python/test_resolver_parity.py`, `tests/cli/start-folder-notices.test.ts`).
- [x] 1.6 Name a registration that is not the one this version writes, in the update and in the doctor (seventh requirement: `tests/core/install/update.test.ts`, `tests/cli/start-folder-notices.test.ts`).
- [x] 1.7 Ask git about a folder through one call that starts no program of the folder (ninth requirement: `tests/core/brain/git/folder-programs.test.ts`).
- [x] 1.8 Link `o2b-mcp` with the other commands, and keep the linked commands of a registry install from the folder's files (first requirement: `tests/cli/install-cli.test.ts`, `tests/scripts/registry-install.test.ts`).
- [x] 1.9 Install missing packages once, from every launcher, hook and registered command (`checkout-packages`: `tests/scripts/cold-checkout-start.test.ts`, `tests/core/maintenance/dependency-tree.test.ts`, `tests/python/test_memory_provider.py`).

- [x] 1.10 Keep what the user changed by hand in a registration, by a hash of what was written, and tell it from the text of a release that kept none (seventh and eighth requirement: `tests/cli/update-hand-edits.test.ts`, `tests/core/install/released-registrations.test.ts`, `tests/core/install/adapters/grok.test.ts`, `tests/core/install/adapters/codex.test.ts`).
- [x] 1.11 Name a project by its link only where this machine made the link (fifth requirement: `tests/core/brain/project-identity.test.ts`, `tests/core/brain/scope-identity.test.ts`).
- [x] 1.12 Leave a host with the brain it was registered for last, and name the command that updates it there (tenth requirement: `tests/core/install/released-registrations.test.ts`, `tests/core/install/adapters/codex.test.ts`, `tests/cli/update-hand-edits.test.ts`).

## 2. The redactor

- [x] 2.1 Hide a login cookie by its place, in text and in structured data (`secret-redaction`, first requirement: `tests/core/redactor-cookies.test.ts`).
- [x] 2.2 Leave cookie files, other programs, prose and code as they are (second requirement: `tests/core/redactor-cookies.test.ts`).
- [x] 2.3 Hide the tokens of more vendors by the shapes the vendors publish (third requirement: `tests/core/redactor-cookies.test.ts`).
- [x] 2.4 Bound every run of the new expressions (fourth requirement: `tests/core/redactor-cookies-linear.test.ts`).

## 3. Records

- [x] 3.1 Rebuild the OpenClaw bundle and the list of packed files.
- [x] 3.2 Documents and changelog, with the two gaps that remain.

## 4. Open

- [ ] 4.1 Merge the change into `main`.

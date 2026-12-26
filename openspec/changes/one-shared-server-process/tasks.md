# Tasks

Each check is written and seen failing before the code it guards.

## 1. The models

- [x] 1.1 `verification/shared-process-start/` and `verification/shared-process-session/`: source packet, invariants with their pairs, decisions, model, controls, `checks.json`, mapping.
- [x] 1.2 Every check of `bun run verify:models` for the two with its expected word; the times in `decisions.md`.

## 2. The lifecycle on Linux and macOS

- [x] 2.1 `tests/mcp/shared/lock.test.ts`: held, no locks in the folder, a folder that cannot be written, a file removed under the lock; `lock.ts` (D2) and its readers in `mcp-shared.ts`, `shared-doctor.ts`, `shared-update.ts`.
- [x] 2.2 `tests/verification/shared-process-start/interleavings.test.ts` and its twin for the session, with the faults of the table; `takePlace` (D3) in the start of the process.
- [x] 2.3 The order of the stop (D4) in `server.ts`, with a long call and a held clock.
- [x] 2.4 The turn that does not come (D6) in `stdio.ts` and `server.ts`, with a held clock.
- [x] 2.5 The compared variables and the refusals in the status and the doctor (D7).
- [x] 2.6 `forwarder.test.ts`, `forwarder-start.test.ts`: a process that exits with 2, 0 and by force, a draining refusal, one budget, the count of losses; `o2b-forward.c` (D5).
- [x] 2.7 `forwarder-silence.test.ts`: a silent process is given up; `surroundings.test.ts`: what a process inherited is compared (D6, D7).
- [x] 2.8 `lock-stretch.test.ts`, `stretch.test.ts`: the bound of a synchronous wait, a held lock and a hung command (D6).

## 3. The switch and the launchers

- [x] 3.1 `tests/scripts/shared-switch.test.ts`: every launcher and reader with one table of values and words.
- [x] 3.2 `sharedServerWanted`, its readers, the shell file, the setting `mcp_shared_server`.
- [x] 3.3 `bin/_launch.js` (D10) with its test on a package laid out like an install.

## 4. Windows

- [x] 4.1 `forward-core.h` cut out of `o2b-forward.c`; the forwarder tests stay green.
- [x] 4.2 `tests/mcp/shared/address.test.ts` and `lock.test.ts` for Windows: the address file, the word, the owner (a foreign one only where the account may give a folder away), the key, the lock with a second reader, a holder ended by force.
- [x] 4.3 `win32.ts`, `lock.ts`, `shared-socket.ts`, `server.ts`, `control.ts`, `connection-context.ts`: D8 and the lock of D9.
- [x] 4.4 `tests/mcp/shared/forwarder-windows.test.ts`: two sessions, race, crash, own server, end of input, a foreign word, a busy pipe.
- [x] 4.5 `o2b-forward-win.c`, `build.sh`, `o2b.cmd`, `o2b-mcp.cmd`.
- [x] 4.6 The build and release workflows, the package list, the doctor, the ownership row, the watch service on Windows.

## 5. Documents and generated files

- [x] 5.1 `docs/mcp.md`, `docs/updating.md`, `docs/architecture.md`, `docs/cli-reference.md`, the module page, the feature catalogue, `CHANGELOG.md` under Unreleased.
- [x] 5.2 The regeneration commands of the repository.

## 6. Numbers and default

- [x] 6.1 The measurement of D11 with the finished code; the numbers in `docs/mcp.md`.
- [x] 6.2 The default stays off on every system, and the guides and the changelog say so.

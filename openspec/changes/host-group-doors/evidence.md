# Evidence

Runs on scratch homes and vaults only. A disabled-behaviour run changes the named code, runs the named test, reads the failed assertion and restores the code.

## Loads of the base

Files under `src/` that one fresh process resolves, traced on the base of the first pull request before its first change. The first fourteen rows are the limits of the load test in `tests/cli/install-verb.test.ts`; the test stands there because that file starts the command line already. A limit is never raised.

| Route | Files | Exit |
| --- | --- | --- |
| `o2b --version` | 122 | 0 |
| `o2b doctor` | 252 | 1 |
| `o2b doctor --readiness` | 497 | 1 |
| `o2b install` | 500 | 0 |
| `o2b install --check` | 500 | 0 |
| `o2b install --target cursor` | 500 | 0 |
| `o2b install --target cursor --apply --yes` | 532 | 0 |
| `o2b uninstall --target cursor` without an installation | 501 | 2 |
| `o2b onboarding` | 575 | 0 |
| `o2b status` | 576 | 0 |
| `o2b aider --help` | 293 | 0 |
| `o2b brain settings list` | 360 | 0 |
| `o2b brain pulse --json` | 471 | 0 |
| `o2b brain note-history` of an absent note | 310 | 0 |
| `o2b install --target cursor --apply --yes` with a key kept in the store | 539 | 0 |
| `o2b onboarding` with a key kept in the store | 581 | 0 |
| `o2b brain git ingest` | 336 | 0 |
| `o2b brain architect` | 335 | 0 |
| the tool `brain_note_history` | 1496 | 0 |
| the tool `brain_codegraph_report` | 1495 | 0 |
| the tool `brain_status` | 1523 | 0 |

The hooks keep their pins in `tests/hooks/hook-load-pins.test.ts`. Not traced yet: setup, update, bootstrap, the upgrade, and the routes the design calls not traced.

## Promises and the tests that hold them

| Promise | Test |
| --- | --- |
| G7, G8 for installs | `tests/contract/host-two-vaults.test.ts` |
| G9 | `tests/contract/openclaw-reach.test.ts` |
| G1, G2, G3 | `tests/core/install/write-guards.test.ts`, from the correction |
| G4 | `tests/contract/host-missing-operation.test.ts` |
| Install: a second apply, a check, the user's entries, a malformed JSON configuration | `tests/contract/install-promises.test.ts`, which names the tests of the other promises |
| Serving: a transport without its operations refuses | `tests/mcp/transport-contract.test.ts` |
| Serving: the door loads no transport | `tests/cli/entry-lazy.test.ts` |
| Serving: an unknown profile is refused | `tests/mcp/profiles.test.ts` |
| Serving: a foreign host and an open bind without a credential are refused | `tests/mcp/http-transport.test.ts` |
| Serving: an unreadable token map refuses callers and the shared key still answers; a token of one vault is none for another | `tests/mcp/http-token-auth.test.ts` |

The record of installs in the vault takes the time of a second run for aider, generic, grok and pi; the specification says so. One sentence of it does not hold for every adapter today, and no test claims it:

- A malformed configuration is refused by the adapters of JSON hosts. The adapters of grok and aider add their part to a TOML or YAML file that does not parse. The text of the user stays, and an uninstall restores the file.

## Disabled behaviour

| Test | Behaviour disabled | Failed assertion |
| --- | --- | --- |
| `tests/hooks/pretool-host-backup.test.ts`, the ignore file of the first project backup | the line `!.gitignore` of the marker in `src/core/install/pretool-host-backup.ts` | the text the hook writes equals the text of the core file |
| `tests/cli/install-ownership-close.test.ts`, a key given in the environment | the secrets door is opened for every key | no custody file is loaded |
| `tests/contract/project-history-door.test.ts` | the opener imports a group file statically; a member is wrapped; a tool imports the opener itself | the load of the door; the identical binding; the one path of the tool |
| `tests/contract/openclaw-reach.test.ts` | `src/core/install/launcher-check.ts` imports the serving door; the same file imports a program starter | the list of host files; the list of starters |
| `tests/contract/host-two-vaults.test.ts` | the settings come from the environment of the process; the settings of the first run are kept for the second | the profile of the run; the profile of the second vault |
| `tests/contract/install-promises.test.ts` | an apply counts its runs in the file; other servers are dropped; a file that does not parse is read as empty; a check writes a file | a second apply, the user's entries, the refusal, the check, each for the four JSON hosts |
| `tests/cli/install-verb.test.ts`, the host routes | the registry of adapters loads the search indexer | the limits of seven routes |
| `tests/core/install/write-guards.test.ts` | the migration gate of `brain init`; the guard of the upgrade; the guard of the ingest; the guard of the record store | the refusal, or no write before it, in the test of that writer |
| `tests/contract/host-missing-operation.test.ts` | the check of the install settings; the check of the claim; the rethrow in the readiness probes, the update and `brain init` | the refusal by the name of the operation |
| `tests/contract/serving-door.test.ts` | the loaders of the transports import the HTTP transport statically; a value is exported beside the pinned names | the load of the door; the names |
| `tests/contract/install-door.test.ts` | a value is exported beside the opener; the dispatcher imports an inner file | the names; the one path of the dispatcher |
| `tests/mcp/http-token-auth.test.ts`, two servers | the token map of the first vault is read for every vault | the token of the other vault is refused |
| `tests/cli/install-verb.test.ts`, the host routes | the installer of the watch service imports `web-port.ts` again | the limits of seven routes |

The rethrow in `src/cli/setup.ts` can be removed without a failure of the table test, because the command refuses earlier, where it opens the reader. The census in `tests/contract/search-refusals.test.ts` holds that line.

Each was run with `bun test --isolate <file>`, and the code was restored after it.

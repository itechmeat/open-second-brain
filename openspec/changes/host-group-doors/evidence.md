# Evidence

Runs on scratch homes and vaults only. A disabled-behaviour run changes the named code, runs the named test, reads the failed assertion and restores the code.

## Loads of the base

Files under `src/` that one fresh process resolves, traced on the base of the first pull request before its first change. The first fourteen rows were the first limits of the load test in `tests/cli/install-verb.test.ts`; the test stands there because that file starts the command line already. A limit is never raised. The limits are now the lower figures of the head in "Loads beside the doors of the dream and the topics".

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

The hooks keep their pins in `tests/hooks/hook-load-pins.test.ts`. The hooks are outside the first pull request but for these pins. Not traced: the shared server and its clients, the installed watch service, the migration workers.

## Loads after the first pull request

Every command, tool and transport of Decision 6, on the base that holds the merged corrections and on the head of the first pull request. Each route ran in a fresh process on its own copy of one scratch vault, 129 steps on either side. No route grew, and no step differs in its exit code, its output or the files it leaves under the home folder and in the vault, once the setup is compared at the same outcome of its self-test.

| Route | Base | Head |
| --- | --- | --- |
| `o2b --version`, `setup --help` | 122 | 122 |
| `o2b doctor` | 252 | 239 |
| `o2b doctor --readiness` | 497 | 486 |
| `o2b install`, its check, one target | 500 | 476 |
| `o2b install --apply` | 532 | 503 |
| `o2b uninstall` of one target, with and without an installation | 501 | 477 |
| `o2b setup` of one target, plan | 508 | 484 |
| `o2b update` | 725 | 713 |
| `o2b onboarding` | 575 | 560 |
| `o2b bootstrap` of one target, with and without a new token | 367 | 353 |
| `o2b aider` | 293 | 278 |
| `o2b brain settings list` | 360 | 344 |
| `o2b status` | 576 | 558 |
| `o2b brain init` of an existing store | 520 | 501 |
| `o2b init` of a new brain | 629 | 616 |
| `o2b brain upgrade`, plan and apply | 520 | 500 |
| `o2b brain git ingest` | 336 | 319 |
| `o2b brain architect` | 335 | 319 |
| `o2b brain board` | 485 | 468 |
| `o2b brain pulse --json`, one round of the watch, the watch | 471 | 456 |
| `o2b brain note-history` | 310 | 294 |
| MCP over standard input | 1584 | 1570 |
| the same, writer scope | 1560 | 1546 |
| MCP over HTTP | 1583 | 1572 |
| MCP over HTTP, refused open bind | 315 | 304 |
| `o2b mcp token list` | 367 | 279 |
| the tool `brain_note_history` | 1497 | 1492 |
| the tool `brain_codegraph_report` | 1496 | 1494 |
| the tool `brain_status` | 1524 | 1519 |
| `o2b setup --apply` of one target | 1570 | 1552 |
| `o2b doctor selftest` | 391 | 376 |

The files a route loads now and did not load before are doors and openers, the four files of the policy door, and at a transport over HTTP the files of the secrets door with `core/strings.ts`. All are in the table of Decision 6. `accepted-loads.json` holds the thirteen that the load comparison asks for.

The comparison of what the installer writes ran for all ten adapters in this order: plan, apply, second apply, check of one target, check of all, update, plan of the removal, removal. Printed text, bytes, modes and links are the same on both sides.

## Loads beside the upkeep door

Traced again after the search module and the upkeep door were joined. The base is the tree with both and without this change. Each route ran in a fresh process on its own copy of one scratch vault. No route grew. The limits of the host routes, the commands, the tools and the hooks were set to the figures of the head.

| Route | Base | Head |
| --- | --- | --- |
| `o2b --version`, `setup --help` | 122 | 122 |
| `o2b doctor` | 244 | 238 |
| `o2b doctor --readiness` | 485 | 480 |
| `o2b doctor selftest` | 376 | 371 |
| `o2b install`, its check, one target | 489 | 474 |
| `o2b install --target cursor --apply --yes` | 519 | 499 |
| `o2b uninstall --target cursor` without an installation | 490 | 475 |
| `o2b setup` of one target, plan | 497 | 482 |
| `o2b setup --apply` of one target | 1484 | 1472 |
| `o2b update` | 719 | 708 |
| `o2b onboarding` | 564 | 555 |
| `o2b status` | 561 | 553 |
| `o2b aider --help` | 281 | 276 |
| `o2b brain settings list` | 347 | 341 |
| `o2b brain pulse --json` | 459 | 453 |
| `o2b brain note-history` of an absent note | 296 | 290 |
| `o2b brain init` of an existing store | 505 | 496 |
| `o2b brain upgrade`, plan | 504 | 494 |
| `o2b brain board` | 473 | 465 |
| `o2b mcp token list` | 355 | 277 |
| MCP over standard input | 1496 | 1488 |
| the same, writer scope | 1471 | 1463 |
| the tool `brain_note_history` | 1414 | 1409 |
| the tool `brain_codegraph_report` | 1413 | 1411 |
| the tool `brain_status` | 1461 | 1456 |

The comparison of the load points against that base reports nothing beyond `accepted-loads.json`, which is unchanged. The routes over HTTP and the watch were not traced again.

The ownership statement has one point where both changes meet. The correction opens what the statement needs before the first write, and the statement itself now opens the secrets door for a key that is a reference. That late load cannot lose the receipt of an install: a failure is reported as a check that could not run.

## Loads beside the doors of the dream and the topics

Traced again after both doors were joined with this change. The base is the tree with the two doors and without this change. Each route ran in a fresh process on its own copy of one scratch vault. Of the 333 routes, hooks and tools that the load tests trace, none loads more files than on the base or than on this change before the join, and the limits are set to the figures of the head.

| Route | Base | Head |
| --- | --- | --- |
| `o2b --version` | 122 | 122 |
| `o2b doctor` | 244 | 238 |
| `o2b doctor --readiness` | 485 | 480 |
| `o2b install`, its check, one target | 484 | 469 |
| `o2b install --target cursor --apply --yes` | 514 | 494 |
| `o2b uninstall --target cursor` without an installation | 485 | 470 |
| `o2b setup` of one target, plan | 492 | 477 |
| `o2b update` | 710 | 693 |
| `o2b onboarding` | 563 | 554 |
| `o2b status` | 560 | 552 |
| `o2b aider --help` | 281 | 276 |
| `o2b brain settings list` | 343 | 337 |
| `o2b brain pulse --json` | 454 | 448 |
| `o2b brain note-history` of an absent note | 296 | 290 |
| `o2b init` without a vault, a new store or an existing one | 562 | 557 |
| `o2b init` with a vault, a new store or an existing one | 612 | 607 |
| `o2b brain init` without a vault | 500 | 493 |
| `o2b brain init` with a vault | 500 | 478 |
| `o2b store init` | 519 | 511 |

The claim of the dream now comes from the door of the dream. `o2b brain init` opens it only without a vault, because only then does it create a store. The text the six forms of the last five rows print is the same on both sides.

The comparison of the load points against that base reports nothing beyond `accepted-loads.json`, which is unchanged.

## Loads after the second pull request

Traced on the base that holds both boards, the view, the installers, the serving unit, the migration and the diagnosis, and on the head of the second pull request. Each route ran in a fresh process on its own copy of one scratch vault. Of the 408 traced runs of commands, hooks and tools that exist on both sides, none loads more files than on the base. The limits of the load tests were lowered to the figures of the head in 367 places, and none was raised.

| Route | Base | Head |
| --- | --- | --- |
| `o2b --version` | 9 | 9 |
| `o2b doctor` | 234 | 232 |
| `o2b doctor --readiness` | 475 | 473 |
| `o2b install`, its check, one target | 428 | 424 |
| `o2b install --target cursor --apply --yes` | 453 | 449 |
| `o2b uninstall --target cursor` without an installation | 429 | 425 |
| `o2b setup` of one target, plan | 436 | 432 |
| `o2b update` | 654 | 650 |
| `o2b init` | 508 | 504 |
| `o2b onboarding` | 440 | 436 |
| `o2b status` | 459 | 453 |
| `o2b aider --help` | 273 | 269 |
| `o2b brain settings list` | 333 | 327 |
| `o2b brain pulse --json` | 375 | 372 |
| `o2b brain note-history` of an absent note | 287 | 281 |
| hook session capture, plain, marked, a replayed call, a handoff note | 481, 481, 494, 477 | 478, 478, 491, 474 |
| hook recall inject, off and on | 295, 530 | 288, 523 |
| hook navigation inject, off and on | 217, 315 | 210, 308 |
| hook neighbour updates | 347 | 340 |
| hook pulse reply | 292 | 288 |
| hook sub-agent inject, both forms | 361, 394 | 354, 387 |
| hook active inject | 750 | 692 |
| hook log catch-up | 221 | 215 |
| hook view render | 456 | 454 |
| hook answer quote check | 263 | 259 |
| hook hygiene digest, off and on | 80, 490 | 74, 484 |
| hook pulse session end | 281 | 280 |
| hook gap promotion, off and on | 281, 454 | 275, 448 |
| hooks host backup, after a write, pulse gate | 0, 14, 12 | 0, 14, 12 |

The comparison of the load points against that base reports four more declared modules, 29 in all, and nothing beyond `accepted-loads.json`: 198 files at 60 load points, each of them one of the seven light files of the runtime, `short-name.ts`, the opener of a door, a file of the policy door or `board/constants.ts`. Decision 6 names each group with its reason. No `inner`, `later` or `shim` line is left for the four modules.

Traced later: `o2b doctor`, `o2b brain status` and the other 15 routes of the diagnosis load exactly the figure of the base or fewer after `brain/doctor/review-obligation-exit.ts` got its file back. It had been folded into its check for room; the comparison showed that the exit table then gained 140 files at its own load point, most of them of the store.

Joined with the release of the store engine and the later corrections of the store migration: `bun run boundaries:measure -- --compare <dir> --raw` against this change before the join reports no added file at any load point, doors and kernel files counted, and 77 points load fewer files. The pages take the store descriptor and the path of a partition from the door of the store engine, which ends one exception of the module. The limits of the load tests were measured again and lowered in 200 places, none was raised, so the figures of the head above are upper bounds for the joined tree.

Not traced: the shared server and its clients, the installed watch service, the migration workers on a second machine.

## Promises and the tests that hold them

| Promise | Test |
| --- | --- |
| G7, G8 for installs | `tests/contract/host-two-vaults.test.ts` |
| G8 for the project history, and its reads that change nothing and store once | `tests/contract/project-history-promises.test.ts` |
| G10 | `tests/core/runtime/garbage-and-quote-modes.test.ts` |
| G9 | `tests/contract/openclaw-reach.test.ts` |
| G1, G2, G3 | `tests/core/install/write-guards.test.ts`, from the correction |
| G4 | `tests/contract/host-missing-operation.test.ts` |
| Install: a second apply, a check, the user's entries, a malformed configuration | `tests/contract/install-promises.test.ts`, which names the tests of the other promises |
| Serving: a transport without its operations refuses | `tests/mcp/transport-contract.test.ts` |
| Serving: the door loads no transport | `tests/cli/entry-lazy.test.ts` |
| Serving: an unknown profile is refused | `tests/cli/mcp-scope-arg.test.ts`; `tests/mcp/profiles.test.ts` holds that the name is reported |
| Serving: a foreign host on a loopback bind and an open bind without a credential are refused | `tests/mcp/http-transport.test.ts` |
| Serving: an unreadable token map refuses callers and the shared key still answers; a token of one vault is none for another | `tests/mcp/http-token-auth.test.ts` |
| Runtime: arguments, deadline, a program that cannot start | `tests/core/process/run-program.test.ts` |
| Runtime: the folder and the environment of a connection; an unpublished limit | `tests/contract/runtime-promises.test.ts` |
| Maintenance: a failed step is reported and stops nothing | `tests/core/maintenance/ensure-current.test.ts` |
| Maintenance: a start waits for no worker | `tests/core/maintenance/ensure-current-auto-migrate.test.ts` |
| Maintenance: one worker, the cooldown and its end | `tests/core/maintenance/self-heal-upgrade.test.ts` |
| Maintenance: values, order and comments; a malformed file; a held gate; two vaults | `tests/contract/maintenance-promises.test.ts` |
| Maintenance and project history: a frozen vault | `tests/core/install/write-guards.test.ts` |
| Maintenance: a fault in the reads of the quote check costs the ledger entry and not the injection; pages that cannot be loaded or rendered do not stop the repairs; an operation the check of the pass misses stops them before the first write | `tests/contract/host-load-failures.test.ts` |
| Project history: a commit id; no history and an empty one; the text of the operator | `tests/core/brain/git/reader.test.ts`, `tests/core/brain/git/ingest.test.ts`, `tests/core/brain/architect.test.ts` |
| Pages: local reach, the private partition, the configuration given | `tests/contract/pages-promises.test.ts` |
| Pages: owner only; one publisher; the token | `tests/core/board/state-modes.test.ts`, `tests/core/board/html-publish-fence.test.ts` and `html-publish-review.test.ts`, `tests/core/pulse/web-server.test.ts` |

The record of installs in the vault takes the time of a second run for aider, generic, grok and pi; the specification says so. A malformed configuration is refused by the adapters of JSON hosts only. The files of grok and aider are not judged, because the built-in parsers refuse files these hosts load; the change `index-dates-and-host-config` holds the comparison.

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
| `tests/core/runtime/garbage-and-quote-modes.test.ts` | the memory threshold; the settings records of a switched vault | no collection below the threshold; the modes of the switched vault |
| `tests/contract/project-history-promises.test.ts` | the stored commits are forgotten before an append; the folder of the first vault serves every vault | a commit is stored once; the second vault starts its own reading |
| `tests/contract/runtime-promises.test.ts` | the folder of the process instead of that of the connection; a published limit of none for a host that publishes nothing | the folders of two connections; the list of limits |
| `tests/contract/runtime-door.test.ts` | the door imports the install door; it exports a name of another file | the load of the door; the listed names |
| `tests/core/process/run-program.test.ts` | a shell is used; the signal goes to the leader alone; a missing program reads as ended | the arguments; the child of the program; the status |
| `tests/core/runtime/garbage-and-quote-modes.test.ts`, `tests/core/store-migration/device-config.test.ts` | the check of the reads; the check of the token paths | the refusal by name |
| `tests/contract/pages-door.test.ts` | the opener imports the publication statically | the load of the door; the imports of a group |
| `tests/contract/pages-promises.test.ts` | the check of local reach; all checks of the private partition; the configuration of the page server | the refusal and the unchanged page; the refusal; the settings of the given file |
| `tests/core/board/state-modes.test.ts`, `html-publish.test.ts`, `html-publish-review.test.ts` | mode 0600 of the page; mode 0700 of its folder; the check of the lock before the rename | the modes; nothing renamed by the publisher that lost its lock |
| `tests/core/pulse/web-server.test.ts` | no request is asked for the token | the refusal with 401 |
| `tests/contract/maintenance-door.test.ts` | the opener imports the upgrade statically | the load of the door; the imports of a group |
| `tests/contract/maintenance-promises.test.ts` | the settings are replaced and not merged; the plan accepts a file that does not parse; the migration gate; one folder of failures for all vaults | the lines of the user; the error of the plan; the refusal; the record of the other vault |
| `tests/contract/host-load-failures.test.ts` | the fault in the reads is not caught; the load of the page is not caught; the error of a render is dropped; the check of the pass before the repairs | the injection of the session start; the repairs that go on; the line on standard error; nothing written before the refusal |
| `tests/core/maintenance/self-heal-upgrade.test.ts` | failures are not counted; an upgrade clears nothing; a second worker goes on | the doubled cooldown; the cleared record; the worker lock |
| `tests/core/maintenance/ensure-current.test.ts`, `ensure-current-auto-migrate.test.ts` | a failed step is thrown; the first step waits 200 ms | the reported error; the started worker one turn later |
| `tests/contract/host-missing-operation.test.ts`, second pull request | the check of the plan; the check of the migration host | the refusal by name |
| `tests/cli/mcp-stdio-vault-refresh.test.ts`, `tests/hooks/active-inject-dream-day.test.ts` | the line on standard error for a refused refresh | the name of the member |
| `tests/contract/search-refusals.test.ts` | the rethrow in the loader of the board page | the census of the catches |
| `tests/core/install/write-guards.test.ts`, second pull request | the guard of the upgrade; the guard of the ingest | no snapshot; no read of the history |
| `tests/core/brain/git/reader.test.ts`, `ingest.test.ts`, `tests/core/brain/architect.test.ts` | a short commit id is accepted; no history reads as an empty one; the old note is not read | the refusal; the error; the text of the operator |
| `tests/contract/store-door/inventory.test.ts` | a row left with the predicate of the runtime | the expired row |
| `tests/mcp/lane-private-partition-reach-census.test.ts` | the census does not know the maintenance opener as a door | the classified writes; the number of rows without a handler |
| `bun run boundaries:check` | `commitments/agenda.ts` imports `runtime/platform-dirs.ts` | a new bypass of the door, refused with no entry |

The rethrow in `src/cli/setup.ts` can be removed without a failure of the table test, because the command refuses earlier, where it opens the reader. The census in `tests/contract/search-refusals.test.ts` holds that line.

Each was run with `bun test --isolate <file>`, and the code was restored after it.

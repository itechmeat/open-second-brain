# Evidence

## Traced loads of the seams part

Files each route and hook entry resolves in a fresh process under the resolve tracer of `tests/helpers/route-load-trace.ts`, against a copy of the store of `tests/helpers/rules-output-fixture.ts` at `ROUTE_NOW_ISO`. Hooks run with the minimal payload of their event, the two `subagent-inject` rows on their two events, and the `SessionStart` entry `active-inject` on an indexed copy. The seams part is stacked on the second pull request of `notes-module` (its design Decision 10), which stands on the light rules door; the figures below were measured on that tree. "Base" is that head without the seams part. "Now" is the tree with the whole seams part. Both trees were traced by one script in one run, each row with the same arguments and the same fixture. No figure of "Now" is above its "Base" figure, no route or hook gains a file, and the last column names the files that left the row, in the short forms below the table. Every pin of the route and hook tests is set to the figure of "Now", so a growth of one file fails its test.

| Route or hook | Base | Now | Files that left |
| --- | --- | --- | --- |
| `brain export --json` | 376 | 374 | session codec, stamp read |
| `brain export --format json` | 376 | 374 | session codec, stamp read |
| `brain codec --compress` | 328 | 326 | codec forwarder, session codec |
| `brain codec --expand` | 328 | 326 | codec forwarder, session codec |
| `brain sources --json` | 355 | 354 | session codec |
| `brain graph-export` | 334 | 334 | none |
| `brain graph-import` | 497 | 495 | policy forwarder, session codec |
| `brain bank-export` | 421 | 419 | session codec, stamp read |
| `brain bank-import` | 514 | 511 | policy forwarder, session codec, stamp read |
| `brain okf-export` | 349 | 348 | stamp read |
| `vault map --json` | 500 | 498 | policy forwarder, session codec |
| `vault map` | 500 | 498 | policy forwarder, session codec |
| `brain feedback` | 539 | 536 | policy forwarder, session codec, stamp read |
| `brain apply-evidence` | 370 | 369 | stamp read |
| `brain retention` | 400 | 398 | session codec, stamp read |
| `brain reject` | 540 | 537 | policy forwarder, session codec, stamp read |
| `brain merge` | 530 | 527 | policy forwarder, session codec, stamp read |
| `brain audit` | 370 | 369 | stamp read |
| `brain lifecycle` | 541 | 538 | policy forwarder, session codec, stamp read |
| `brain expire` | 521 | 518 | policy forwarder, session codec, stamp read |
| `brain rules` | 339 | 339 | none |
| `brain standing-rules` | 414 | 414 | none |
| `brain extract-signals` | 550 | 548 | policy forwarder, session codec |
| `brain signal` | 402 | 400 | session codec, stamp read |
| `brain lessons` | 535 | 532 | policy forwarder, session codec, stamp read |
| `brain note` | 463 | 461 | session codec, stamp read |
| `brain moc-audit` | 455 | 451 | policy forwarder, pack stamp, session codec, stamp read |
| `brain bridges accept` | 704 | 701 | pack stamp, session codec, stamp read |
| `brain bridges list` | 641 | 638 | pack stamp, session codec, stamp read |
| `brain inbox-drain` | 628 | 624 | policy forwarder, pack stamp, session codec, stamp read |
| `brain note-lifecycle move` | 707 | 704 | pack stamp, session codec, stamp read |
| `brain session submit` | 434 | 434 | none |
| `brain session approve` | 434 | 434 | none |
| `brain panel submit` | 434 | 434 | none |
| `brain claims` | 443 | 442 | session codec |
| `brain tension list` | 466 | 465 | session codec |
| `brain schema report` | 704 | 700 | policy forwarder, pack stamp, session codec, stamp read |
| `brain today` | 535 | 533 | policy forwarder, session codec |
| `brain scan-citations` | 500 | 498 | policy forwarder, session codec |
| `brain scan-inline` | 538 | 535 | policy forwarder, session codec, stamp read |
| `brain apply-markers` | 514 | 512 | policy forwarder, session codec |
| `brain pending list` | 431 | 430 | session codec |
| `brain page-dedup` | 404 | 402 | session codec, stamp read |
| `brain writes` | 407 | 407 | none |
| `brain secret list` | 341 | 341 | none |
| `brain session list` | 420 | 420 | none |
| `brain project list` | 325 | 325 | none |
| `brain doctor` | 1112 | 1107 | all five |
| `brain digest` | 653 | 649 | policy forwarder, pack stamp, session codec, stamp read |
| `brain links` | 630 | 627 | pack stamp, session codec, stamp read |
| `brain upgrade` | 734 | 731 | pack stamp, session codec, stamp read |
| `brain hygiene` | 763 | 760 | pack stamp, session codec, stamp read |
| `brain dream` | 925 | 920 | all five |
| `search` | 891 | 886 | all five |
| `status` | 731 | 726 | all five |
| `brain_feedback` | 1669 | 1664 | all five |
| `brain_apply_evidence` | 1668 | 1663 | all five |
| `brain_expire` | 1691 | 1686 | all five |
| `brain_retention` | 1667 | 1662 | all five |
| `brain_audit` | 1667 | 1662 | all five |
| `brain_extract_signals` | 1710 | 1705 | all five |
| `brain_lifecycle` | 1673 | 1668 | all five |
| `brain_rules` | 1667 | 1662 | all five |
| `brain_note` | 1665 | 1660 | all five |
| `brain_moc_audit` | 1665 | 1660 | all five |
| `brain_bridges` accept | 1688 | 1683 | all five |
| `brain_bridges` list | 1665 | 1660 | all five |
| hook `session-capture` | 667 | 663 | policy forwarder, pack stamp, session codec, stamp read |
| hook `recall-inject` | 560 | 557 | pack stamp, session codec, stamp read |
| hook `nav-inject` | 540 | 537 | pack stamp, session codec, stamp read |
| hook `neighbour-updates` | 572 | 569 | pack stamp, session codec, stamp read |
| hook `counterparty-brief` | 256 | 255 | session codec |
| hook `pulse-reply` | 549 | 546 | policy forwarder, vault map forwarder, stamp read |
| hook `reground-deliver` | 164 | 164 | none |
| hook `post-write-reminder` | 84 | 84 | none |
| hook `subagent-inject` | 685 | 680 | all five |
| hook `subagent-inject` (`SubagentStart`) | 732 | 727 | all five |
| hook `pretool-orient` | 218 | 218 | none |
| hook `pretool-host-backup` | 74 | 74 | none |
| hook `pulse-gate` | 76 | 76 | none |
| hook `active-inject` | 987 | 982 | all five |
| hook `gap-agenda` | 242 | 242 | none |
| hook `backlog-nudge` | 175 | 175 | none |
| hook `log-catchup` | 229 | 229 | none |
| hook `view-render` | 502 | 499 | policy forwarder, vault map forwarder, stamp read |
| hook `stop-log-guardrail` | 525 | 522 | policy forwarder, vault map forwarder, stamp read |
| hook `answer-quote-check` | 271 | 271 | none |
| hook `hygiene-digest` | 164 | 164 | none |
| hook `stop-advisory-deliver` | 95 | 95 | none |
| hook `pulse-session-end` | 540 | 537 | policy forwarder, vault map forwarder, stamp read |
| hook `gap-promote` | 555 | 552 | pack stamp, session codec, stamp read |

The short forms: "session codec" is `src/core/rules/lifecycle/session-codec.ts`, "stamp read" is `src/core/rules/trust/pack-stamp-read.ts`, "codec forwarder" is `src/core/brain/portability/codec.ts`, "vault map forwarder" is `src/core/brain/portability/vault-map-document.ts`, "policy forwarder" is `src/core/brain/policy/vault-map-document.ts` and "pack stamp" is `src/core/brain/portability/pack-stamp.ts`, which stays and is no longer reached by `src/core/search/result-filters.ts`, since that file takes the stamp read from the text door. "All five" is the four deleted files besides the codec forwarder together with the pack stamp. Nothing takes the place of a file that left: `src/core/text/plain-text.ts` and `src/core/text/session-stamp.ts` were already in every set that read the codec or the stamp, through the text door.

`brain export --json` is not a valid form of the command (the format flag is `--format json`), so its row measures the refusal path only and ends with exit code 2; the row `brain export --format json` measures the export itself. On this fixture `brain merge` and `brain extract-signals` end with exit code 1, the codes the rules route tests capture, `brain moc-audit` (a hub it does not find), `brain links` and `brain hygiene` with exit code 1, and `brain bank-import` with exit code 0 on the bundle `brain bank-export` writes from the fixture (the run on the tree before the light rules door gave a bundle of an unsupported schema and exit code 1). Every route ends with the same exit code in both columns.

The pins: `tests/cli/rules-door.test.ts` and `tests/mcp/rules-door.test.ts` hold the thirteen owned commands, the eight owned tools and `brain note` and `brain_note`; `tests/cli/notes-routes.test.ts`, `tests/cli/link-graph-routes.test.ts` and `tests/mcp/link-graph-routes.test.ts` hold the notes and link graph routes of the table; `tests/hooks/hook-load-pins.test.ts` holds its 24 rows; all at the figures of "Now". Each pin equals its figure: in a copy of the tree with every pin lowered by one, all 58 pinned rows fail (14, 9, 4, 4, 3 and 24, in the order the files are named here). The ceilings and figures of earlier bases (`BASE_PINS`, `BRAIN_NOTE_BASE`, `BASE_FIGURES`, `INBOX_DRAIN_BASE` and the `base` figures) are unchanged.

## Stacked on the notes policy context

Both changes take names out of the groups of the rules handle and add names to the kernel doors. What the two share was derived again on the stacked tree:

- `src/core/rules/open.ts` holds neither the page axes, which `notes-module` lowered into `core/paths`, nor the session codec, which this part lowers into `core/text`: the `Pick` of `./lifecycle/session-codec.ts` in `RulesFactsGroup`, its literal dynamic import in `facts()` and the five member lines are gone. The `facts` group holds 36 members from 13 files (41 from 14 on the base), and the eighteen groups hold 307 members (312 on the base). The group tables of `tests/contract/rules-door.test.ts` and `tests/contract/rules-loads.test.ts` list neither file, and the inventory of the door test has neither row. No generator writes these files; the door test and the load test pin the shape.
- The door test states the removal the way it states its inventory: the text door exports each of the five names; the loaded door carries none of them; no inventory file contributes one; no group of the handle, each loaded through `openRules()`, holds one.
- `src/core/text/plain-text.ts` holds the wiki-link output formats of the base and the session codec of this part, and the text door exports both, with the stamp read beside the session stamp; the inventory of the kernel door test holds the names of both changes.
- The two consumers of the `facts` group, `src/core/brain/sessions/validate-feedback.ts` and `src/mcp/brain/evidence-tools.ts`, read no codec member.
- The records are generated or derived on the stacked tree, as section "Records" states, and the pins are at the figures of the table above.

## Edges that raise the load

Measured on the tree before the light rules door and before `notes-module`, where the rules door was eager; this is the basis of the decision to lower the two pure facts, and it was not measured again, because on the light rules door the door and its opener are 2 files and a group loads at execution, which part 2b measures at its task 5.1b for `loadVaultMap`. The rules door form of the seams part raised six owned or foreign routes, by the static value closure of the eager rules door:

| Edge | Routes that grow |
| --- | --- |
| `src/core/brain/portability/graph.ts` to the rules door (static) | `brain graph-export` 373 to 560, `brain graph-import` 499 to 632, `brain bank-export` 422 to 566, `brain bank-import` 515 to 638 |
| `src/cli/brain/verbs/codec.ts` to the rules door (at execution) | `brain codec` 367 to 556 |
| `src/cli/vault/verbs/map.ts` to the rules door (at execution) | `vault map` 502 to 635 |

The census of the static value closures gave the same edges on that tree: `graph.ts` to the rules door grows `bank-export.ts` and `bank-import.ts` by 129 and `graph-export.ts` and `graph-import.ts` by 131; `src/cli/brain/verbs/codec.ts` to the rules door grows that load point by 133; `src/cli/vault/verbs/map.ts` to the rules door grows `src/cli/vault.ts` by 131.

## The load-neutral forms

- **The session codec.** `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` and `expand` are pure: constants and string functions with no import. Their bodies moved unchanged into the existing kernel file `src/core/text/plain-text.ts` and are exported from the text door; `src/core/rules/lifecycle/session-codec.ts` and `src/core/brain/portability/codec.ts` are deleted. The rules files `memory-pages.ts` and `signal.ts`, the `brain codec` command and the tests take the names from the text door, and the rules door no longer carries them. On the light rules door the opener's literal import of the codec file was a load point of one file; it is the one load point the part removes. Traced: every route that loaded the codec file loads one file less, and `brain codec` two.
- **The pointer forwards.** `pointer.ts` no longer re-exports `findVaultPointer`, `readVaultPointer`, `VAULT_POINTER_FILE`, `VAULT_POINTER_MAX_BYTES` and the types `PointerProbe` and `VaultPointer`. `src/cli/install/pulse-watch-unit.ts`, `src/core/pulse/outdated-facts.ts`, `src/cli/brain/verbs/project.ts` and five tests take them from the paths door. The comparison prints `added 0`.
- **The stub forward.** `graph.ts` drops `export { renderStub }`, which had no importer.
- **The vault map reader.** Not load-neutral on either base. `loadVaultMap` reads the operator's setting, the legacy file and the device-local archive, so it is no kernel fact, and the callers of `importVaultGraph` and the `vault map` command take no context that could carry it without loading a rules group: every form loads the `checks` group of the rules handle on `brain graph-import`, `brain bank-import` and `vault map`. `role-tokens.ts` keeps forwarding the four names until part 2b composes the reader at the demand point (design, open question 5).

## Cold start

`brain codec --compress` on one file of 200 lines, three rounds of 30 runs after three warm runs, base and tree interleaved, load average 2.6: the medians of the rounds are 52.3, 51.8 and 52.3 ms on the base and 52.3, 51.9 and 51.9 ms on the tree with the seams part. The part removes two files from the route, and the difference stays within the run-to-run noise.

## Records

- `bun run boundaries:update -- --base HEAD` removes nine entries of `boundaries/baseline/core/brain/portability.jsonl`, the only baseline file that changes, and adds none; a second run writes nothing. The nine are the D1 entries of the two deleted forwarders `codec.ts` and `vault-map-document.ts`, the D1 entry of `pack-stamp.ts`, which stays and no longer re-exports the stamp read, and the six R4 entries of the time shim.
- `docs/modules/forwarding-paths.md`: the row of the time shim `src/core/brain/time.ts` counts 110 importers and 101 under `withheld` (116 and 107 on the base), because the six files of Decision 4 no longer import it; `tests/core/architecture/forwarding-paths.test.ts` holds the counts to the tree.
- `bun run boundaries:measure -- --compare` against the saved base: `load points 383 added 0 removed 1 findings 0`, with no accept file; the removed point is the opener's literal import of `src/core/rules/lifecycle/session-codec.ts`, and the three figures (`declared`, `proposals`, `unlisted`) are unchanged. The listing of the module prints six inner files of `core/rules`, as design Decision 3 states, and no `shim`, `later`, `host` or `forbidden` line; its two `reachable` lines, from `src/core/config.ts` to `pointer.ts` and `profiles.ts`, are those of the base.
- `package-files.txt` loses the five deleted files and its two maxima are measured again (2463 packed paths). The OpenClaw bundle is rebuilt with the pinned Bun in a clean copy with its own install, and a second clean copy gives the same bytes: `openclaw/index.js` changes, because the text door now evaluates the codec constants beside the wiki-link formats.
- `docs/module-catalogue.json` and `docs/module-catalogue.md`: the undeclared rows `core/store-migration` and `core/pulse` no longer list `core/brain/portability`, reconciled with `python3 -I scripts/catalogue/measure.py fill` and the rendered table rows.

## Traced loads of the declaration

Source files loaded in a fresh process under the resolve tracer, on the declaration of notes and on the tree with this part.

| Owned command | Base | Tree |
| --- | --- | --- |
| `brain export` (`json`, `llms-txt`) | 367 | 360 |
| `brain bank-export` | 410 | 374 |
| `brain bank-import` | 448 | 443 |
| `brain graph-export` | 327 | 324 |
| `brain graph-import` | 406 | 376 |
| `brain okf-export`, `brain okf-import` | 342 | 342 |
| `brain knowledge-pack list` | 488 | 415 |
| `brain knowledge-pack export`, `preview` | 488 | 431 |
| `brain knowledge-pack install` | 513 | 490 |
| `brain knowledge-pack uninstall` | 488 | 474 |
| `brain project list`, `status` | 319 | 320 |
| `brain sources` | 347 | 349 |
| `brain source list` | 320 | 320 |
| `brain codec` | 320 | 318 |
| `vault profile list` | 327 | 325 |

| Other route | Base | Tree |
| --- | --- | --- |
| `vault map` | 409 | 375 |
| `vault status` | 370 | 365 |
| `brain explorer --export` | 1111 | 1111 |
| `search` | 876 | 871 |
| `status`, `doctor`, `brain digest` | 719, 1073, 584 | 717, 1071, 582 |
| `brain today`, `brain note` | 462, 423 | 460, 421 |

| Tool | Base | Tree |
| --- | --- | --- |
| `brain_sources` | 1618 | 1618 |
| `brain_switch_vault` | 1618 | 1615 |
| `second_brain_wiring` (`projects`) | 1618 | 1615 |
| `second_brain_wiring`, `brain_backlinks`, `brain_brief` | 1618 | 1612 |
| `brain_note`, `brain_search` | 1620, 1635 | 1614, 1629 |

No hook loads more. `session-capture` goes from 654 to 652, `recall-inject` 553 to 548, `gap-promote` 546 to 541, `active-inject` 937 to 935, `subagent-inject` 673 to 671 and `stop-advisory-deliver` 95 to 92; `post-write-reminder` (84), `pretool-host-backup` (74) and `pulse-gate` (76) are unchanged, and every other measured hook loads two files less.

Three owned results load more, `project list` and `project status` one file and `sources` two: the door and its opener, less what the vault pointer edge saves. The compensation came first: the transcript reader, the guard and the gates left the branches that do not use them, and `brain export` loads 360 files where the door alone gave 373. The output and exit code of each route equal those of the base, apart from temporary paths and the digest of a pack made from a vault with a random name.

The route pins of the rules, notes, claims and link graph tests are upper bounds and stay at the figures of those changes; every one of those routes passes.

## Comparison of the declaration

`bun run boundaries:measure -- --compare` with `--declared 1` and no accept file prints `load points 470 added 16 removed 0 findings 0`, `declared 12 13`, `proposals 40 40` and `unlisted 2 2`. Of the 454 load points of the base, 371 load fewer files and none loads more: the MCP entry 1621 to 1615, the OpenClaw entry 121 to 119, `src/core/config.ts` 84 to 81, `src/cli/vault.ts` 334 to 329.

## Known violations

Each was made alone in a disposable copy, the last two in a detached worktree of the head, and the named check failed:

| Violation | Failing check |
| --- | --- |
| The door exports `probeOriginReach` | the inventory of the door test |
| `OKF_VERSION` or `OKF_SCHEMA_VERSION` changed | the format test |
| The `name=` and `version=` lines of the pack digest swapped | the written-out digest of the format test |
| The member check of the restore, or of the exports, removed | the refusal tests |
| The check of the trial window removed | the refusal test of the window |
| A group loads one more file | the load test |
| A denied rule carried by an export | promise 4 |
| An eighth promise on the contract page | the page test |
| A handler imports an inner file | rule D1 |
| An exception deleted, or an unused module in `allow` | rule M2 |
| A condition in the wrong form | rule M1 |
| An exception in the form `the import is removed`, with the base | rule M1, naming the file and the expected form |
| `src/core/rules/memory-pages.ts` imports the door by type | the module cycle test names the edge; the listing prints it as `reachable`; the comparison prints a new proposal, `proposals 40 41` and `unlisted 2 3`, and exits 1 |

A verb that takes a page exporter through the handle without the class filter is a control inside the content-class census, in each form the census follows.

## The published SDK call

The test file of the last release for `src/core/brain/sdk.ts`, which calls `createBrain(vault)` and the methods with the released options, passes on this tree with one import path changed (6 pass). `tests/core/brain/sdk-published-call.test.ts` holds the exports, the imports of a bundle and a graph, the source methods and the note, and the configuration the default gate and the default neutralization mode follow. The file is no load point and no file under `src/` imports it, so the comparison and every traced figure are those stated above.

## Records of the declaration

- The baseline gains the five D1 entries of `src/core/brain/sdk.ts` and `src/core/brain/explorer.ts` and those of test files, and loses the thirteen D1 entries of the module's own files. `boundaries/recorded.txt` gains the module.
- `package-files.txt` gains the door, the opener and `module.json` and loses `role-tokens.ts`.
- The OpenClaw bundle is rebuilt with the pinned Bun from a clean copy with its own install: `src/core/config.ts` now takes the vault pointer reads from the paths door.
- Both catalogue forms state the declared `allow` and the intended modules, and `core/runtime` no longer lists this module.

## On the tree with the link graph door

The tables above are measured on the base of this part. With the link graph module declared as well, every traced command and tool loads the same number of files or fewer than on either tree before the two were joined. The table states the figures measured when the two were joined; later changes below this one lowered them further, and the pins in `tests/cli/portability-door.test.ts` and `tests/mcp/portability-door.test.ts` hold the current ones:

| Command or tool | Before | Joined |
| --- | --- | --- |
| `brain export` (`json`, `llms-txt`) | 360 | 358 |
| `brain bank-export` | 374 | 372 |
| `brain bank-import` | 443 | 439 |
| `brain okf-export`, `brain okf-import` | 342 | 340 |
| `brain knowledge-pack list` | 415 | 412 |
| `brain knowledge-pack export`, `preview` | 431 | 427 |
| `brain knowledge-pack install` | 490 | 486 |
| `brain knowledge-pack uninstall` | 474 | 471 |
| `brain sources` | 349 | 347 |
| `brain explorer --export` | 1111 | 1108 |
| `brain_sources` | 1618 | 1603 |
| `brain_switch_vault`, `second_brain_wiring` (`projects`) | 1615 | 1600 |

The other pinned commands kept their figures at that point. The comparison with either tree gives no finding; the modules declared go from 13 to 14, and the proposals and unlisted figures stay at 40 and 2.

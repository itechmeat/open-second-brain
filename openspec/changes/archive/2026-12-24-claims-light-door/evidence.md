# Evidence

Measured with Bun 1.5.0 on the head of this change against its base, the tree that holds the light rules door, the notes operations taken from their callers and the seams of the portability module. Static load sets: `bun run boundaries:measure -- --save` of both trees. Traced loads: the `src/` files a fresh process loads, by the route and hook tests run on both trees against fresh copies of the rules output fixture.

## Static load sets

`bun run boundaries:measure -- --compare <base> --accept openspec/changes/claims-light-door/accepted-loads.json` prints `load points 426 added 43 removed 0 findings 0`. The claims door goes from 308 files to 2. Of the points both trees hold, only the door gains a file, `open.ts`; 255 shrink, the session and panel commands by 4 files each.

## Traced loads (files)

| Route or hook | Base | Head |
| --- | --- | --- |
| CLI `bridges accept`, `bridges list`, `moc-audit`, `inbox-drain` | 686, 635, 448, 607 | 636, 633, 447, 568 |
| CLI `session submit`, `session approve`, `panel submit` | 427 each | 427, 423, 423 |
| CLI `scan-inline`, `apply-markers`, `note-lifecycle move`, `page-dedup --apply` | 535, 485, 696, 402 | 482, 428, 694, 401 |
| CLI `pending list`, `pending list --lane notes`, `pending apply` of a `sig-` id, of a page, as a preview | 427, 403, 432, 408, 403 | 425, 401, 430, 406, 401 |
| CLI `claims`, `schema report`, `dead-end list`, `design-note`, `tension list` | 420, 695, 474, 525, 436 | 342, 656, 401, 478, 363 |
| CLI `entity set`, `entity list`, `entity list --status`, `entity lexicon rebuild`, `entity merge --dry-run` | 476 each | 420, 420, 421, 407, 413 |
| CLI `label --show`, `label` assign, `attr --show`, `attr` assign | 426, 475, 414, 463 | 334, 418, 325, 378 |
| CLI `truth ingest`, `sweep`, `events` | 469, 469, 518 | 404, 404, 487 |
| CLI `truth slots`, `conflicts`, `aggregate`, `collisions`, `state` | 469 each | 429 each |
| CLI `facts decompose`, with `--ingest` | 414, 414 | 352, 354 |
| CLI `feedback`, `reject`, `merge`, `lifecycle`, `expire`, `extract-signals`, `lessons` | 531, 532, 515, 522, 513, 543, 515 | 478, 482, 463, 470, 460, 491, 464 |
| CLI `apply-evidence`, `retention`, `audit`, `rules`, `standing-rules`, `signal`, `note` | 364, 394, 364, 336, 410, 397, 458 | 363, 393, 363, 335, 408, 396, 457 |
| MCP `brain_claims`, `brain_dead_ends`, `brain_tension`, `brain_entity`, `brain_labels` show | 1678 each | 1656, 1656, 1655, 1655, 1653 |
| MCP `brain_truth` ingest, events | 1678, 1679 | 1655, 1666 |
| MCP `brain_truth` slots, conflicts, aggregate, collisions, state | 1678 each | 1660 each |
| MCP `brain_design_note`, `schema_inspect` | 1679, 1678 | 1662, 1658 |
| MCP `brain_bridges` accept, list; `brain_moc_audit` | 1678, 1655, 1655 | 1656, 1653, 1653 |
| MCP `brain_trigger` scan, `brain_hygiene` refresh, `brain_hygiene` apply, `brain_scaffold_stub` write, `brain_ingest_source` | 1681, 1679, 1681, 1682, 1679 | 1663, 1661, 1663, 1664, 1661 |
| MCP `brain_expire`, `brain_extract_signals` | 1681, 1700 | 1663, 1682 |
| MCP `brain_write_session` submit | 1656 | 1656 |
| MCP `brain_feedback`, `brain_apply_evidence`, `brain_retention`, `brain_audit`, `brain_lifecycle`, `brain_rules`, `brain_note` | 1659, 1658, 1657, 1657, 1663, 1657, 1655 | 1657, 1656, 1655, 1655, 1661, 1655, 1653 |
| Hooks `active-inject`, `subagent-inject` at a sub-agent start, `subagent-inject` after a tool, `session-capture` | 975, 714, 676, 659 | 942, 677, 674, 657 |
| The other 20 hook rows | 74 to 568 | equal or up to 2 below |

No route and no hook loads more files than on the base. Every pin is set to its head figure, and none is above its former value.

`brain session submit` gains `src/core/claims/index.ts` and `src/core/claims/open.ts` and loses `src/core/claims/schema-vocab.ts` and `src/core/brain/note-path.ts`. `brain_write_session` with `submit` gains and loses the same files.

## Inner imports of notes

`boundaries/baseline/core/brain/notes.jsonl` holds no D1 entry. The saved graph has no import, by value or by type, from a file under `src/core/brain/notes/` to an inner file of `core/claims`, `core/rules`, `core/brain/policy` or `core/brain/secrets`. In a disposable copy, adding to `write-session/engine.ts` an import of `claims/schema-pack.ts`, `rules/signal.ts`, `policy/load.ts` or `secrets/store.ts` makes `bun run boundaries:check` print `new D1` naming both files, each time.

## Time

Complete processes, interleaved runs of both trees against fresh copies of the fixture, median of 30 after 3 warm-up rounds, three batches, in milliseconds. A start is the command refused at its arguments: on the base `brain claims` opens the door before it reads them, on the head it reads them first and opens no door; `brain bridges` opens no door on either tree.

| Run | Base | Head |
| --- | --- | --- |
| `brain claims`, start | 67.8, 104.1, 66.5 | 60.1, 94.1, 58.8 |
| `brain claims`, complete | 83.6, 103.1, 82.3 | 77.1, 92.4, 76.9 |
| `brain bridges`, start | 84.5, 85.4, 86.5 | 85.1, 84.7, 85.9 |
| `brain bridges accept`, complete | 103.9, 100.4, 102.8 | 99.7, 96.4, 97.9 |

The second batch of `brain claims` ran under other load on the machine, on both trees alike.

## Censuses

The reach table is byte for byte the committed one, and the visibility registry is unchanged. The scan of the real tree gives 524 rows on both trees: no row loses a handler or a read, and 9 rows gain the handler `sessionSubmitOperations`.

Each rule this change adds or turns to two doors was switched off alone in a disposable copy: the second door in either census, the refusal of a shared name for a group, a handle, a member, an opener and the module of a door, the opener that is no caller, the port member resolved through the claims opener and refused in any other form, the claims pick of a notes port and its refusal in any other form, the check of the opener's member block, and each reading of a member in the visibility census. Every one of them fails at least one fixture case.

## Records

`bun run boundaries:update -- --base HEAD` removed ten entries and added none. `bun run scripts/pack-manifest.ts --write` adds `src/core/claims/open.ts`. `bun run catalog:build` and `bun run sync-plugin-mirrors` change nothing, and the derived `allow` lists of `scripts/catalogue/measure.py fill` equal those of `docs/module-catalogue.json`. The OpenClaw bundle was stale, since it holds `reference-privacy.ts`; it is built with Bun 1.4.4 in a clean copy with its own install. `docs/modules/forwarding-paths.md` counts four importers fewer for `src/core/brain/note-path.ts`.

## Tests

Exit code 0 for the type check, the linter, the format check, the strict path check, `boundaries:check` against the base, `boundaries:catalogue`, the command, tool, plugin and search schema surface checks, `catalog:check`, `pack:check`, `sync-plugin-mirrors:check`, `link-ratchet:check` and `openspec validate claims-light-door --strict`.

| Tests | Pass | Fail |
| --- | --- | --- |
| Architecture and contract | 2208 | 0 |
| The two censuses | 60 | 0 |
| Routes and doors of commands and tools, hook load pins | 213 | 0 |
| Notes, write sessions, link graph, entities, truth, portability, decision model, and every test on tensions or labels | 6121 | 0 |
| Verification and install ownership | 399 | 0 |
| Python plugin tests, two of them for Windows alone skipped | 230 | 0 |

The seeded fault gate of the rule lifecycle catches its 8 faults; two of its patches had their line numbers moved to the lines the portability seams left. The whole suite, `bun test --parallel`, fails only cases that fail on the base too: the two HEAD header cases of the pulse page server and the descriptor case of an idle connection.

The test selection reads a call of an opener as a use of every group, and a dynamic import as a use of every name of its module. While `label-suggest.ts` and `tension-verdicts.ts` loaded the door of the decision model by a dynamic import, an edit of `src/core/identity-reminder.ts` selected 60.6 percent of the test files, over the bound of 60: every test that opened the claims handle reached the evaluation reader of the decision model. With their imports by name it selects 49.5 percent, against 50.6 on the base.

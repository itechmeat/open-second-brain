# Evidence

Measured with Bun 1.5.0 on the head of this change against its base, the tree that holds the light rules door and the notes operations taken from their callers. Static load sets: `bun run boundaries:measure -- --save` of both trees. Traced loads: the `src/` files a fresh process loads, by the route and hook tests run on both trees against fresh copies of the rules output fixture.

## Static load sets

`bun run boundaries:measure -- --compare <base> --accept openspec/changes/claims-light-door/accepted-loads.json` prints `load points 427 added 43 removed 0 findings 0`. The claims door goes from 308 files to 2. Of the points both trees hold, only the door gains a file, `open.ts`; 255 shrink, the session and panel commands by 4 files each.

## Traced loads (files)

| Route or hook | Base | Head |
| --- | --- | --- |
| CLI `bridges accept`, `bridges list`, `moc-audit`, `inbox-drain` | 689, 638, 452, 611 | 640, 637, 451, 573 |
| CLI `session submit`, `session approve`, `panel submit` | 427, 427, 427 | 427, 423, 423 |
| CLI `scan-inline`, `apply-markers`, `pending list`, `pending apply` of a `sig-` id | 538, 486, 428, 433 | 485, 430, 426, 431 |
| CLI `pending list --lane notes`, `pending apply` and `reject` of a page, `pending apply --dry-run` | 403, 408, 408, 403 | 401, 406, 406, 401 |
| CLI `note-lifecycle move`, `page-dedup --apply`, `note` | 699, 404, 460 | 698, 403, 459 |
| CLI `claims`, `entity set`, `entity list`, `entity list --status`, `entity lexicon rebuild` | 421, 476, 476, 476, 476 | 343, 420, 420, 421, 407 |
| CLI `schema report`, `dead-end list` | 699, 474 | 661, 401 |
| CLI `label --show`, `label` assign, `attr --show`, `attr` assign | 426, 475, 414, 463 | 334, 420, 325, 378 |
| CLI `design-note`, `tension list`, `facts decompose`, with `--ingest` | 529, 436, 414, 414 | 482, 364, 352, 354 |
| CLI `truth ingest`, `truth sweep` | 472, 472 | 407, 407 |
| CLI `truth slots`, `conflicts`, `aggregate`, `collisions`, `state` | 472 each | 432 each |
| CLI `truth events` | 522 | 491 |
| CLI `feedback`, `reject`, `merge`, `lifecycle` | 534, 535, 518, 525 | 481, 485, 466, 473 |
| CLI `expire`, `extract-signals`, `lessons` | 516, 545, 518 | 463, 493, 468 |
| CLI `apply-evidence`, `retention`, `audit`, `rules`, `standing-rules`, `signal` | 365, 396, 365, 336, 410, 399 | 364, 395, 364, 335, 408, 398 |
| MCP `brain_bridges` accept, list; `brain_moc_audit` | 1683, 1660; 1660 | 1663, 1660; 1660 |
| MCP `brain_claims`, `brain_dead_ends`, `brain_tension`; `brain_entity` | 1683 each | 1663 each; 1662 |
| MCP `brain_truth` ingest; slots, conflicts, aggregate, collisions, state; events | 1683; 1683 each; 1684 | 1662; 1667 each; 1673 |
| MCP `brain_design_note`, `brain_labels` show, `schema_inspect` | 1684, 1683, 1683 | 1669, 1660, 1665 |
| MCP `brain_trigger` scan, `brain_hygiene` refresh, `brain_hygiene` apply | 1686, 1684, 1686 | 1670, 1668, 1670 |
| MCP `brain_scaffold_stub` write, `brain_ingest_source` | 1687, 1684 | 1671, 1668 |
| MCP `brain_expire`, `brain_extract_signals` | 1686, 1705 | 1670, 1689 |
| MCP `brain_note` and the other pinned rules and notes tools | 1660 to 1680 | equal |
| Hooks `active-inject`, `subagent-inject` at a sub-agent start | 980, 719 | 948, 683 |
| The other 22 hook rows | 74 to 681 | equal or up to 2 below |

No route and no hook loads more files than on the base. Every pin is set to its head figure, and none is above its former value.

`brain session submit` gains `src/core/claims/index.ts` and `src/core/claims/open.ts` and loses `src/core/claims/schema-vocab.ts` and `src/core/brain/note-path.ts`.

## Inner imports of notes

`boundaries/baseline/core/brain/notes.jsonl` holds no D1 entry. The saved graph has no import, by value or by type, from a file under `src/core/brain/notes/` to an inner file of `core/claims`, `core/rules`, `core/brain/policy` or `core/brain/secrets`. In a disposable copy, adding to `write-session/engine.ts` an import of `claims/schema-pack.ts`, `rules/signal.ts`, `policy/load.ts` or `secrets/store.ts` makes `bun run boundaries:check` print `new D1` naming both files, each time.

## Time

Complete processes, interleaved runs of both trees against fresh copies of the fixture, median of 30 after 3 warm-up rounds, three batches, in milliseconds. A start is the command refused at its arguments: `brain claims` opens the door before it reads them, `brain bridges` opens no door.

| Run | Base | Head |
| --- | --- | --- |
| `brain claims`, start | 67.4, 68.7, 66.8 | 61.7, 62.3, 61.2 |
| `brain claims`, complete | 81.9, 84.3, 82.2 | 75.8, 78.8, 76.5 |
| `brain bridges`, start | 83.6, 83.9, 83.8 | 84.8, 83.8, 84.4 |
| `brain bridges accept`, complete | 102.8, 101.0, 101.7 | 97.7, 97.1, 96.9 |

## Censuses

The reach table is byte for byte the committed one, and the visibility registry is unchanged. The scan of the real tree gives 524 rows on both trees: no row loses a handler or a read, and 9 rows gain the handler `sessionSubmitOperations`.

Each rule this change adds or turns to two doors was switched off alone in a disposable copy: the second door in either census, the refusal of a shared name for a group, a handle, a member, an opener and the module of a door, the opener that is no caller, the port member resolved through the claims opener, the claims pick of a notes port, the check of the opener's member block, and each reading of a member in the visibility census. Every one of them fails at least one fixture case.

## Records

`bun run boundaries:update -- --base HEAD` removed five entries and added none. `bun run scripts/pack-manifest.ts --write` adds `src/core/claims/open.ts`. `bun run catalog:build` and `bun run sync-plugin-mirrors` change nothing, and the derived `allow` lists of `scripts/catalogue/measure.py fill` equal those of `docs/module-catalogue.json`. The OpenClaw bundle was stale, since it holds `reference-privacy.ts`; it is built with Bun 1.4.4 in a clean copy with its own install. `docs/modules/forwarding-paths.md` counts one importer fewer for `src/core/brain/note-path.ts`.

## Tests

Exit code 0 for the type check, the linter, the format check, the strict path check, `boundaries:check -- --base HEAD`, `boundaries:catalogue`, the command, tool, plugin and search schema surface checks, `catalog:check`, `pack:check`, `sync-plugin-mirrors:check`, `link-ratchet:check` and `openspec validate claims-light-door --strict`.

| Tests | Pass | Fail |
| --- | --- | --- |
| Architecture | 1368 | 0 |
| Contract | 838 | 0 |
| The two censuses | 54 | 0 |
| Routes and doors of commands and tools, hook load pins | 211 | 0 |
| Notes, write sessions, link graph, entities and truth | 1435 | 0 |
| Verification and install ownership | 399 | 0 |
| Whole suite, `bun test --parallel` | 43045 | 4 |

Three of the four failures of the whole suite fail on the base too: the two HEAD header cases of the pulse page server and the descriptor case of an idle connection. The fourth, the refresh lock case of `tests/core/pulse/trigger-dispatch.test.ts`, waits on the clock; it passed in the whole run before it and in three runs of its file alone.

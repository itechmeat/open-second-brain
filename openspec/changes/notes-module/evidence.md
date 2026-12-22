# Evidence

The first part of this page is the policy context of notes (tasks 2.1 to 2.5 and 2.9 to 2.16), the second the rules and claims operations of notes (tasks 1.2, 2.6, 2.17 to 2.25 and 2.27 to 2.29), the third the light door and the declaration, each measured against its own base.

# The policy context of notes

Measured with Bun 1.5.0 on the head of this part (the page axes, tier map facts and rules block markers lowered into `core/paths`, the note mirror below rules, and tasks 2.1 to 2.5 and 2.9 to 2.13), against its base: the committed `HEAD`, which holds the light rules door, the first pull request of the link graph and the rule writers that take the claims operations from their caller, measured the same way in a repository of its own. Static load sets: `bun run boundaries:measure -- --save` of both trees, compared per load point. Traced loads: the `src/` files a fresh process loads, against fresh copies of the rules output fixture (`tests/helpers/rules-output-fixture.ts`), commands, tools and hooks through `tests/helpers/route-load-trace.ts`, by one script on both trees.

## Static load sets

`bun run boundaries:measure -- --compare` prints `load points 384 added 0 removed 2 findings 0`. The two removed points are the deleted files `src/core/rules/lifecycle/page-axes.ts` and `src/core/rules/trust/rules-block-id.ts`, which the opener of the rules door named. Of the 384 points both trees hold, 0 grew and 230 shrank (largest: `src/core/brain/notes/note-walk.ts` by 53 files).

## Traced loads (files)

| Route or hook | Base | Head |
| --- | --- | --- |
| CLI `brain note` | 506 | 463 |
| MCP `brain_note` | 1669 | 1665 |
| MCP `brain_create_note`, `brain_write_batch`, `brain_scaffold_stub`, `brain_writes` | 1694, 1671, 1671, 1671 | 1691, 1667, 1667, 1667 |
| MCP `brain_note_lifecycle` | 1671 | 1668 |
| MCP `brain_write_session` submit, approve | 1671, 1669 | 1668, 1666 |
| CLI `feedback`, `lifecycle`, `standing-rules`, `lessons` | 540, 542, 414, 550 | 539, 541, 414, 535 |
| CLI `apply-evidence`, `retention`, `audit`, `rules`, `signal` | 409, 437, 409, 375, 439 | 370, 400, 370, 339, 402 |
| CLI `reject`, `merge`, `expire`, `extract-signals` | 543, 532, 523, 551 | 540, 530, 521, 550 |
| MCP `brain_feedback`, `brain_apply_evidence`, `brain_lifecycle` | 1672, 1672, 1677 | 1669, 1668, 1673 |
| MCP `brain_retention`, `brain_audit`, `brain_rules` | 1671 each | 1667 each |
| MCP `brain_expire`, `brain_extract_signals` | 1694, 1713 | 1691, 1710 |
| CLI `moc-audit`, `bridges accept`, `bridges list`, `inbox-drain` | 457, 705, 643, 632 | 455, 704, 641, 628 |
| MCP `brain_bridges` accept, list; `brain_moc_audit` | 1691, 1669; 1669 | 1688, 1665; 1665 |
| CLI `claims`, `facts decompose`, `label` | 479, 479, 491 | 443, 443, 455 |
| CLI `tension list`, `schema report` | 504, 705 | 466, 704 |
| CLI `secret list`, `settings show` | 379, 367 | 341, 329 |
| CLI `scaffold-stub` (usage refusal), `open-loops` (usage refusal) | 442, 362 | 400, 324 |
| CLI `session list`, `panel status` | 430, 430 | 420, 420 |
| CLI `today`, `scan-citations`, `apply-markers`, `pending list` | 535, 500, 514, 431 | equal |
| CLI `scan-inline`, `repair-lane`, `page-dedup`, `writes` | 539, 571, 405, 408 | 538, 570, 404, 407 |
| CLI `doctor`, `digest`, `links`, `upgrade`, `hygiene`, `dream` | 1114, 654, 632, 736, 765, 926 | 1112, 653, 630, 734, 763, 925 |
| CLI `note-lifecycle move`, applied (route test) | 711 | 707 |
| CLI `session submit`, `session approve`, `panel submit` (route test) | 430, 430, 430 | 434, 434, 434 (accepted load, design Decision 10 item 7) |
| Hooks `active-inject`, `session-capture`, `subagent-inject` (after a tool, at a sub-agent start) | 988, 669, 687, 733 | 987, 667, 685, 732 |
| Hooks `gap-promote`, `nav-inject`, `neighbour-updates`, `recall-inject` | 557, 542, 574, 562 | 555, 540, 572, 560 |
| Hooks `pulse-reply`, `pulse-session-end`, `stop-log-guardrail`, `view-render` | 550, 541, 526, 503 | 549, 540, 525, 502 |
| The other twelve hooks | 74 to 271 | equal |

No route and no hook loads more files than on the base except the three session and panel branches. The files gained are the policy door's eager closure (the door, `open.ts`, `safeguard.ts`, `protect-targets.ts`) at those three, and `src/mcp/rule-claims-operations.ts`, from which the tools obtain the groups, at `brain_note_lifecycle` and at the submit and approve branches of `brain_write_session`, whose totals fall. `tests/cli/notes-routes.test.ts` pins the three branches and the applied move at their head figures and at most 4 files above their base.

The pins of the rules and link graph routes (`tests/cli/rules-door.test.ts`, `tests/mcp/rules-door.test.ts`, `tests/cli/link-graph-routes.test.ts`, `tests/mcp/link-graph-routes.test.ts`) and of every hook (`tests/hooks/hook-load-pins.test.ts`) are set to the head figures. Each of the 58 pins equals its figure: with every pin lowered by one, all 58 route and hook load tests fail.

## Time

The complete `brain panel submit` of one persona step, each run against a fresh copy of the rules output fixture, median of fifteen after one warm-up, measured twice on each tree: base 99.0 and 98.4 milliseconds, head 101.5 and 99.8.

## Policy values and the configuration of a session commit

The envelopes that read policy operations from their caller refuse a missing value, and one without a member they read, with a `TypeError` naming the member before any read or write (design Decision 10 item 10). `tests/core/brain/notes/policy-operations-required.test.ts` holds one case per envelope and member, each comparing every file of the temporary root before and after, and the case that a fault the policy value raises in the path check stays that fault. `tests/mcp/brain-write-session-config.test.ts` starts the tool with a configuration whose store declares a write binding while the default configuration resolves none, and shows that approve and submit both refuse the target outside it. Controls in a disposable copy of the tree: with the approve branch reading the default configuration again, the approve case fails; with the guard of `createNote`, the guard of `approveSession` and the rethrow of the path check removed, the 10 cases of those three fail. With the default schema version of the configuration raised by one, the template revision hash guard fails, with four further cases of its file.

These checks and the input objects of the session functions add no file to any load point: they lie in files those functions already load.

## The reach census

The census search resolves a call `policy.<member>(` of a member of the policy handle's operation groups or of `RulePolicyPort` to the function the member names by type, as it already did for the claims operations. Against the same tree with that rule switched off, 26 rows change: the decision ledger append keeps its 21 handlers (0 without the rule), and 25 rows gain handlers or `caller:` reads on chains through policy operations taken from a caller, such as `carryOverBrainSetting` and `resolveWriteApprovalLane` (the settings commit, the config write, the store writes and the state moves). Rows with no handler ancestor: 256 with the rule, 257 without; the table is byte for byte the committed one. The fixture case "a policy operation called on the policy a caller passes is the edge of the import it replaces" fails with the rule switched off and passes with it. The rule stands beside the two the search already held, each with its own fixture cases: with the port calls read line by line, only the case of a claims operation split across a line break fails; with the reading of the rules handle removed, the cases of the opener forms and the header count fail.

## Records

`bun run boundaries:update -- --base HEAD` (entries removed only), `bun run scripts/pack-manifest.ts --write` (the two files lowered into `core/paths` leave the list), `bun run catalog:build` and `bun run sync-plugin-mirrors` (no change). The derived `allow` lists of `scripts/catalogue/measure.py fill` equal those of `docs/module-catalogue.json`, and both catalogue forms agree. A build of the OpenClaw bundle with Bun 1.4.4, the version the continuous integration pins, gives the bytes of `openclaw/index.js`, which holds the lowered facts.

# The rules and claims operations of notes

Measured with Bun 1.5.0 by the same scripts, against the tree that holds the policy context of notes. The fixture of the traced commands also holds a note with a feedback marker, two duplicate preferences and a configured note folder, so that the commands reach their operations.

## Inner imports

`boundaries/baseline/core/brain/notes.jsonl` held 40 D1 entries whose file lies in the module and holds one: `write-session/engine.ts` to `src/core/claims/schema-pack.ts` (design Decision 12 item 9). In a trial of this part that took the schema pack from the claims door, `brain session submit`, `brain session approve` and `brain panel submit` loaded 502 files against 434.

## Loads of this part

`bun run boundaries:measure -- --compare` prints `load points 384 added 0 removed 0 findings 0`. Of the 384 points, 0 grew and 290 shrank (largest: `src/cli/brain/verbs/page-dedup.ts` and `lifecycle.ts` by 42 files, `actions.ts` by 41; the claims door by 30).

| Route or hook | Base | Head |
| --- | --- | --- |
| CLI `brain note`; MCP `brain_note` | 463; 1665 | 460; 1660 |
| MCP `brain_create_note`, `brain_append_note`, `brain_write_batch` | 1691 each | 1688 each |
| MCP `brain_note_lifecycle`, `brain_scaffold_stub`, `brain_write_session`, `brain_writes` | 1668, 1667, 1667, 1667 | 1665, 1662, 1662, 1662 |
| CLI `note-lifecycle move` and `move-folder`, applied | 707, 707 | 699, 699 |
| CLI `session submit`, `session approve`, `panel submit` | 434 each | 427 each |
| CLI `scan-inline`, `apply-markers` | 538, 514 | 538, 486 |
| CLI `pending list`, `pending list --lane notes`, `pending apply` of a `sig-` id | 431, 431, 431 | 428, 403, 433 (accepted load, design Decision 12 item 8) |
| CLI `pending apply` of a page, `pending reject` of a page, `pending apply --dry-run` | 431, 431, 431 | 408, 408, 403 |
| CLI `scaffold-stub write`, `writes` | 525, 407 | 504, 403 |
| CLI `page-dedup`, `page-dedup --apply` | 404, 404 | 333, 404 |
| CLI `repair-lane`, `inbox-drain`, `hygiene scan`, `lifecycle correct` | 570, 628, 763, 541 | 562, 611, 752, 529 |
| CLI `doctor`, `doctor --repair`, `health`, `trigger scan` | 1112, 1112, 1083, 1090 | equal |
| CLI `status`, `summary`, `vitals` | 1160, 1130, 1042 | 1158, 1128, 1039 |
| CLI `today`, `scan-citations`, `tension scan`, `tension list` | 535, 500, 518, 466 | 517, 474, 493, 436 |
| CLI `lint`, `actions`, `validate`, `orphan-repair`, `digest`, `dead-letters` | 361, 416, 406, 376, 653, 508 | 356, 371, 395, 359, 641, 508 |
| CLI `search` with no result; MCP `brain_search` | 901; 1684 | 900; 1682 |
| CLI `claims list`, `label list`, `import-session` | 443, 455, 473 | 421, 426, 458 |
| MCP `brain_doctor`, `brain_tension`, `brain_brief`, `brain_claims` | 1691, 1691, 1691, 1690 | 1688, 1689, 1689, 1685 |
| MCP `brain_trigger` `list`, `history`, `dismiss`, `scan` | 1689 each | 1660, 1660, 1660, 1686 |
| MCP `brain_hygiene` `archive_get`, `scan`, `refresh`, `apply` | 1689 each | 1660, 1660, 1684, 1686 |
| MCP `brain_scaffold_stub` `list`, `write`; `brain_ingest_source`; `brain_file_context` | 1665, 1689; 1689; 1682 | 1660, 1687; 1684; 1680 |
| Hooks `active-inject`, `session-capture`, `subagent-inject` (after a tool, at a sub-agent start) | 987, 667, 685, 732 | 980, 663, 681, 719 |
| Hooks `gap-promote`, `nav-inject`, `neighbour-updates`, `recall-inject` | 555, 540, 572, 560 | 552, 538, 571, 559 |
| Hooks `pulse-reply`, `pulse-session-end`, `stop-log-guardrail`, `view-render` | 549, 540, 525, 502 | 544, 536, 522, 498 |
| The other twelve hooks | 74 to 271 | 74 to 268, none above its base |

`brain pending apply` of a `sig-` id is the one traced route that grew. The operations of `brain_trigger` and `brain_hygiene`, a stub write, a source ingest and a file context are traced with arguments they accept, each to a completed answer, except `dismiss`, which names an absent trigger. Each route also answers with the same standard output and exit code on both trees, apart from the times, record ids and index paths two runs differ by. The pins of the notes, rules and link graph routes and of every hook are set to the head figures.

## On the portability seams

The seams part of `portability-module` lowers the session codec and the knowledge pack stamp read into `core/text` and deletes five files. Measured again on the tree that holds both, against the tree with that part and without this one; the pins are set to these figures, and the tables above stay as the figures of the earlier base.

| Route or hook | Base | Head |
| --- | --- | --- |
| CLI rules commands, in the order of `specs/rules-light-door/spec.md` | 536, 369, 398, 537, 527, 369, 538, 518, 339, 414, 548, 400, 532 | 531, 364, 394, 532, 515, 364, 522, 513, 336, 410, 543, 397, 515 |
| MCP rules tools, in the same order | 1664, 1663, 1686, 1662, 1662, 1705, 1668, 1662 | 1659, 1658, 1681, 1657, 1657, 1700, 1663, 1657 |
| CLI `brain note`; MCP `brain_note` | 461, 1660 | 458, 1655 |
| CLI `note-lifecycle move`, `session submit`, `scan-inline`, `apply-markers`, `page-dedup --apply` | 704, 434, 535, 512, 402 | 696, 427, 535, 485, 402 |
| CLI `pending list`, `pending list --lane notes`, `pending apply` of a page, of a `sig-` id, as a preview | 430, 430, 430, 430, 430 | 427, 403, 408, 432, 403 |
| CLI `bridges accept`, `moc-audit`, `inbox-drain` | 701, 451, 624 | 686, 448, 607 |
| MCP `brain_trigger` `list` and `scan`, `brain_hygiene` `scan` and `apply` | 1684, 1684, 1684, 1684 | 1655, 1681, 1655, 1681 |
| MCP `brain_scaffold_stub` `write`, `brain_ingest_source`, `brain_file_context` | 1684, 1684, 1677 | 1682, 1679, 1675 |
| Hooks `active-inject`, `session-capture`, `subagent-inject` (after a tool, at a sub-agent start) | 982, 663, 680, 727 | 975, 659, 676, 714 |

`brain pending apply` of a `sig-` id stays the one traced route that grows, by 2 files. The opener names 77 files and its 20 groups hold 305 members: the 322 the rule lifecycle door exported or gained, without the ten and the two names lowered by the notes changes and without the five codec names.

## Times of this part

Complete operation, interleaved runs of both trees against fresh copies of the fixture, median of 20 after 2 warm-up runs, two batches, in milliseconds.

| Command | Base | Head |
| --- | --- | --- |
| `brain note` | 84.8, 85.0 | 85.6, 85.3 |
| `brain today` | 93.5, 94.6 | 93.6, 94.0 |
| `brain apply-markers` | 85.0, 84.9 | 84.3, 84.6 |
| `brain scan-inline` | 99.6, 99.3 | 102.4, 102.9 |
| `brain pending list` | 76.0, 75.7 | 78.2, 78.1 |
| `brain pending apply --dry-run` | 73.3, 73.7 | 77.2, 77.5 |

The last three belong to the module and are not hot. `scan-inline` and `pending list` load the rules groups at the demand point, 2.2 to 3.6 milliseconds. The preview of `pending apply` loads no group and fewer files than the base (403 against 430); the cause of its 4 milliseconds was not isolated.

## Refusals of this part

`tests/core/brain/notes/rules-operations-required.test.ts` holds a case per entry and member for 27 entries, and the widened `policy-operations-required.test.ts` the new members of the note writers; each compares every file under the temporary root before and after.

## The reach census of this part

The census search resolves the members the notes ports pick from a rules group or the claims door. Against the search of the base tree every row keeps its handlers and none loses one; the composers join the lists, and 256 rows have no handler ancestor on both. With the new rule switched off, 17 rows change and the fixture case fails; with the reading of members passed on as values removed, the same case fails.

# The light door and the declaration

Measured with Bun 1.5.0 on the head of this part against its base, the tree that holds the light claims door and the operations of notes taken from their callers.

## Static load sets of this part

`bun run boundaries:measure -- --compare <base> --module core/brain/notes --declared 1` prints `figure declared 11 12` and `load points 454 added 28 removed 0 findings 0`, without an accept file. Of the points both trees hold, 0 gain a file and 211 shrink; the entry of the tools goes from 1658 files to 1621. The door loads 2 files. The new points are the door, the files the opener names and `src/core/topics/note-topic.ts`, which `brain note` loads only for a note that names a topic.

`--module core/brain/notes` prints eight `allow` lines, 52 `exception` lines and no `shim`, `inner`, `host`, `later` or `carried` line; the level is `declared` with 52 exceptions, 29 recorded edges of shipped files and no exception on the page.

## Traced loads of this part (files)

The routes marked owned belong to the module. Every route of both tables answers with the same exit code and output on both trees, apart from the times, record ids and index paths two runs differ by.

| Route | Base | Head |
| --- | --- | --- |
| CLI `brain note`, without `--topic` (owned) | 457 | 423 |
| MCP `brain_note` (owned) | 1655 | 1620 |
| CLI `writes list`, `destinations`, `revert`, `prune-images` (owned) | 401 each | 401 each |
| CLI `session list`, `session open`, `panel personas` (owned) | 409 each | 409 each |
| CLI `session submit`, `session approve`, `panel submit` (owned) | 427, 423, 423 | 427, 423, 423 |
| CLI `pending list`, `--lane notes`, `apply` of a page, `apply` of a `sig-` id (owned) | 425, 401, 406, 430 | 424, 401, 406, 429 |
| CLI `note-lifecycle move`, `scan-inline`, `apply-markers` (owned) | 695, 482, 429 | 693, 481, 428 |
| CLI `scaffold-stub list`, `write` (owned) | 650, 447 | 630, 444 |
| MCP `brain_writes`, `brain_write_destinations`, `brain_write_session` (owned) | 1655 each | 1625, 1625, 1627 |
| MCP `brain_create_note`, `brain_update_note`, `brain_append_note`, `brain_write_batch` (owned) | 1665 each | 1634, 1638, 1638, 1638 |
| MCP `brain_note_lifecycle`, `brain_scaffold_stub` list and write (owned) | 1658, 1655, 1666 | 1632, 1618, 1637 |
| CLI `feedback`, `tension detect`, `tension list` | 478, 438, 363 | 477, 438, 360 |
| CLI `import-session --propose-backlog`, `lessons`, `today` | 491, 334, 463 | 489, 324, 462 |
| CLI `search` with no result, `doctor --readiness`, `status` | 894, 685, 721 | 890, 683, 719 |
| CLI `upgrade`, `export`, `digest`, `context-pack` | 727, 370, 588, 687 | 721, 367, 584, 681 |
| MCP `brain_feedback`, `brain_search`, `brain_context` | 1659, 1675, 1663 | 1622, 1640, 1626 |
| Hooks `session-capture`, `gap-promote` | 658, 548 | 654, 546 |
| Hooks `active-inject`, `subagent-inject` after a tool and at a sub-agent start, `recall-inject`, `nav-inject`, `neighbour-updates` | 943, 675, 678, 555, 534, 567 | 937, 673, 676, 553, 532, 565 |

No route and no hook loads more files than on the base. A route that opens the door gains `index.ts` and `open.ts` and loses at least two files: the template code and, at a command, `src/core/graph/transport-reach.ts`, or `src/core/rules/scoped-rule-key.ts` where the first stays. `tests/cli/notes-door.test.ts` and `tests/mcp/notes-door.test.ts` hold each owned route and four routes of other modules to these figures; the pins of the rules, claims and link graph routes and of the hooks are not raised. The cases of `brain note` and `brain_note` moved from the rules route tests.

## Times of this part

Complete operation in a fresh process, interleaved runs of both trees, each against its own fixture vault, median of 30 after 3 warm-up rounds for the command and of 20 after 3 for the tool, three batches, in milliseconds, on a quiet machine. The interval is the 95 percent bootstrap interval of the difference of the medians.

| Operation | Base | Head | Difference |
| --- | --- | --- | --- |
| `brain note`, processor time | 106.3, 104.8, 107.8 | 102.7, 100.9, 105.5 | -3.6 [-4.5, -2.3], -3.9 [-5.1, -2.4], -2.3 [-6.3, -0.5] |
| `brain note`, wall time | 77.6, 76.4, 78.5 | 75.1, 74.0, 76.5 | -2.5 [-3.6, -1.7], -2.3 [-3.4, -1.2], -2.1 [-4.4, 0.0] |
| `brain_note`, first call of a server | 10.8, 10.8, 10.9 | 11.3, 11.3, 11.4 | 0.5 [0.3, 0.8], 0.5 [0.1, 0.7], 0.5 [0.3, 0.7] |
| `brain_note`, second call | 1.1, 1.1, 1.2 | 1.2, 1.2, 1.2 | 0.0 in each batch |
| Load of the server modules | 173.1, 169.8, 176.7 | 170.2, 168.2, 173.0 | -2.9 [-5.2, -1.4], -1.7 [-5.9, 2.9], -3.7 [-9.0, 5.9] |

The first `brain_note` call of a server pays about half a millisecond for the opener and the group it loads then, which the server no longer loads at its start; the later calls pay nothing.

The door, the opener and the group of the note writer alone made `brain note` 1.2 to 2.5 milliseconds slower in quiet batches of about 103 milliseconds, because the writer loads after the command instead of with it. The command therefore loads the topic operations, 33 files it used only with `--topic`, where a topic is named.

## Known violations of this part

Each was made in a disposable copy and gave its diagnostic: an inner import in `src/cli/brain/verbs/note.ts` (D1, and the door test names the file); an exception removed (M2), an `until` in another form (M1), an unused `allow` entry (M2), a file that imports its own door (D4), `process.cwd()` in a notes file (C2); `WriteBatchError` or `encodePendingTargetPath` exported from the door (the inventory test); an import of the opener added to `page-meta/page-id.ts` (`added` lines of the load comparison); the notes door taken out of either census (six cases of each fail); the reach search following every group (the write of `inline-rewrite.ts` appears as a row the table lacks).

## Records of this part

`bun run boundaries:update -- --base HEAD` ends the eight R4 entries of the module and records what the declaration records (B1): the edges into the module from tests and from the 23 files of design Decision 13 item 9, and the line of the module. `bun run scripts/pack-manifest.ts --write` drops the deleted files and adds the door, the opener and the declaration. The OpenClaw bundle holds two of the kernel files that gained facts; it is built with Bun 1.4.4 in a clean copy with its own install, twice with the same bytes. The error text of a missing manual template is unchanged and still names the file that held the code before.

## First group of the synchronous importers (design Decision 14)

Measured against the tree of the declaration. The load comparison of `core/brain/notes` prints `findings 0`; its three added load points are the files that now load where a command or tool asks for them: the renderers of the upgrade plan, the dashboard of today and the monthly review. The importers under `src/` that keep a recorded edge fall from 23 to 16 and their edges from 29 to 20.

| Route | Base files | Head files |
| --- | --- | --- |
| CLI `capture`, `distill` | 340, 353 | 340, 353 |
| CLI `today`, `scan-citations`, `lint --consolidate` | 462, 415, 351 | 462, 415, 351 |
| CLI `actions`, `page-dedup`, `page-dedup --apply` | 365, 329, 399 | 364, 325, 399 |
| CLI `digest`, `summary` | 584, 1088 | 583, 1087 |
| CLI `hygiene scan`, `hygiene apply`, `lifecycle correct` | 743, 762, 472 | 738, 760, 469 |
| MCP `brain_distill_source` | 1618 | 1614 |
| MCP `brain_brief` today, digest, operator | 1629, 1626, 1628 | 1629, 1622, 1624 |
| MCP `brain_doctor`, `brain_status` | 1628, 1628 | 1624, 1622 |
| MCP `brain_hygiene` scan and apply, `brain_lifecycle` correct | 1618, 1628, 1634 | 1612, 1625, 1631 |
| MCP resource `o2b://digest/latest` | 1626 | 1622 |
| MCP resources, each of the other eight | 1626 | 1620 |

Every other command under `brain` loads two files fewer and every other tool six. `brain note` loads 421 files, and its time is unchanged: in four interleaved batches of 60 runs against two copies of the base, the median processor time of the head (124.0 to 125.5 milliseconds) lies inside the spread of the two copies (124.5 to 126.4). `capture`, `lint --consolidate` and `today` pay up to about one millisecond of processor time for the door and the opener. Exit code and answer of each route are those of the base. `tests/cli/notes-caller-routes.test.ts` and `tests/mcp/notes-caller-routes.test.ts` pin them; the poll of `telegram-capture` needs the network and is not traced, and it composes its grammar with the same helper as `capture`.

With the change `link-graph-module` on the same tree each of these routes loads no more than either change alone: `brain digest` 580, `brain summary` 1083, `brain_brief` digest 1611 and today 1614, `brain_doctor` 1614, the resource `o2b://digest/latest` 1613 and the other resources 1605, `o2b://backlinks/{id}` 1611. The pins of both sets of route tests are lowered to the figures of this tree, and the importers under `src/` that keep a recorded edge into the module fall to 14 with 18 edges.

## Second group of the synchronous importers (design Decision 15)

Measured against the tree that holds the first group and the change `link-graph-module`. The load comparison of `core/brain/notes` prints `findings 0` with no load point added or removed. The importers under `src/` that keep a recorded edge fall from 14 to 3 and their edges from 18 to 3.

| Route | Base files | Head files |
| --- | --- | --- |
| CLI `doctor`, `doctor --repair`, `doctor --repair --apply` | 1068 each | 1067 each |
| CLI `health`, `status`, `trigger scan`, `explorer` | 1038, 1114, 1046, 1119 | 1036, 1111, 1044, 1116 |
| CLI `summary`, `vitals`, `dead-letters` | 1083, 1015, 440 | 1079, 1008, 439 |
| CLI `validate --paths`, `inbox-drain`, `inbox-drain --apply` | 382, 549, 549 | 382, 549, 549 |
| CLI `note`, `pending list`, `digest`, `hygiene scan` | 419, 418, 580, 733 | 417, 416, 578, 728 |
| MCP `brain_doctor`, `brain_health`, `brain_status` | 1614, 1612, 1612 | 1611 each |
| MCP `brain_ingest_source`, `brain_intake_entities` | 1605, 1597 | 1604, 1597 |
| MCP `brain_create_note`, `brain_update_note`, `brain_append_note` | 1613, 1617, 1617 | 1612, 1616, 1616 |
| MCP `brain_note`, `brain_search`, `brain_feedback` | 1599, 1614, 1612 | 1593, 1608, 1606 |
| MCP resources `o2b://digest/latest`, `o2b://status`, `o2b://backlinks/{id}` | 1613, 1605, 1611 | 1608, 1599, 1605 |

The 23 hook entries load the same number of files as on the base. Exit code, answer and written files of each route are those of the base, apart from times, run ids and index paths. `tests/cli/notes-caller-routes.test.ts` and `tests/mcp/notes-caller-routes.test.ts` pin the routes that take the operations.

## Third group of the synchronous importers (design Decision 16)

Measured against the tree that holds the first two groups and the changes `link-graph-module` and `portability-module`. The load comparison of `core/brain/notes` prints `findings 0`; its five added load points are the files that now load where an event or a tool asks for them: the handoff writer, the feedback check, the response reader, the idea lineage and the note history. No importer under `src/` or `hooks/` keeps a recorded edge into the module.

| Route | Base files | Head files |
| --- | --- | --- |
| Hook `session-capture`: prompt, marked prompt, tool use, session start and end, compaction | 647 each | 645 each |
| Hook `session-capture`: marked prompt handed to the worker | 637 | 635 |
| Hook `session-capture`: replayed feedback call, handoff note | 661, 647 | 661, 647 |
| CLI `session-hook` | 743 | 741 |
| MCP `brain_session_checkpoint`, with and without a diary line | 1593 | 1593 |
| MCP `brain_idea_lineage`, `brain_note_history` | 1585 each | 1583 each |
| MCP `brain_trigger` list, `o2b://status` | 1585, 1593 | 1582, 1590 |

The other hook entries load the same number of files as on the base. In 120 interleaved runs each, the median processor time of the whole hook is 309.1 milliseconds for an ordinary prompt against 308.6 on the base (95 percent intervals 308.8 to 309.7 and 308.0 to 309.5) and 333.9 for a marked prompt against 334.3. Every event leaves the same number of store records as on the base. The route tests pin the plain prompt, the marked prompt, the replayed feedback call and the handoff note of the hook, the command, the tools, the checkpoint with a diary line, and the resource `o2b://status`; the other rows were measured only. The pins of the notes, link graph and portability route tests are lowered to the figures of this tree.

`brain dead-letters recover`, as a forecast of one letter whose item can still be written, and `brain doctor --repair --apply` are pinned as well: 437 files against 440, and 1065 against 1068, where the base is the tree before the second group. The poll of `brain telegram-capture` has no traced pin, because one pass of its loop asks the network for updates; it takes its marker grammar through the same helper as `brain capture`, which is pinned, and `tests/core/brain/notes/marker-grammar-required.test.ts` holds its refusal. Each row of `tests/hooks/hook-load-pins.test.ts` now also names its figure before this group, and no pin lies above it.

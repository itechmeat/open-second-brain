# Evidence

Measured with Bun 1.5.0 on the declaration of the link graph (part B), against its base: the declaration of the notes module with the light claims door. A traced load is the number of `src/` files a fresh process loads for one run of the command, tool or hook over the same fixture.

## Commands and tools

| Route | Before | After |
| --- | --- | --- |
| `brain backlinks` | 465 | 463 |
| `brain bridges list`, `brain bridges accept` | 631, 634 | 625, 631 |
| `brain clusters list`, `run` | 639 | 633 |
| `brain co-occurrence` | 335 | 334 |
| `brain hallways` | 367 | 367 |
| `brain links normalize` | 620 | 617 |
| `brain moc-audit` | 445 | 443 |
| `brain orphan-repair` | 354 | 358 |
| `brain repair-lane` | 505 | 489 |
| `brain synthesise` | 398 | 396 |
| `brain unlinked` | 387 | 387 |
| `brain_backlinks`, `brain_unlinked_mentions` | 1618 | 1609 |
| `brain_bridges list`, `brain_bridges accept` | 1618, 1621 | 1603, 1609 |
| `brain_clusters`, `brain_analytics` | 1618 | 1603 |
| `brain_moc_audit` | 1618 | 1610 |

Routes of other modules that read the graph: `brain inbox-drain` 564 to 551, `brain doctor` 1073 to 1069, `brain health` 1044 to 1040, `brain status` 1120 to 1116, `brain summary` 1088 to 1084, `brain digest` 584 to 581, `brain explorer` 1111 to 1108, `brain trigger scan` 1052 to 1048, `brain vitals` 1027 to 1017, `brain maintenance run` 1024 to 1011, `brain import-session` 489 to 484, `brain session-grep coverage` 378 to 377, `brain deep-synthesis` 836 to 830, `brain ideas` 527 to 522, `brain weekly` 399 to 395, `brain_doctor` and `brain_health` 1628 to 1618. `brain search` keeps its figure in this fixture, which holds no index. The figure of `brain clusters run` in the table is that of its exit without an index too; a run over an index of three notes also loads the door, its opener and the community files, and falls from 641 to 635.

`brain orphan-repair` is the only measured route that grows. It needs the rules and the notes operations, which now come through two doors and two openers in place of inner imports.

## Hooks

Of the 24 rows of `tests/hooks/hook-load-pins.test.ts` 14 fall, by two to five files, and 10 keep their figure. Every pin is lowered to the measured figure.

## Time

Median of 42 runs per side, in interleaved batches of seven.

| Command | Before | After |
| --- | --- | --- |
| `brain orphan-repair`, help only | 53.0 ms | 53.6 ms |
| `brain orphan-repair`, complete | 64.4 ms | 66.4 ms |
| `brain backlinks`, help only | 54.6 ms | 55.2 ms |
| `brain backlinks`, complete | 78.2 ms | 78.7 ms |

## Door, declaration and records

- The door has one value, 15 groups and 46 members, and its static closure is two files.
- The declaration allows seven modules and has 34 exceptions. The sessions declaration loses its mining exception.
- Three shipped inner imports stay recorded: `src/core/brain/index.ts`, `src/core/search/graph-prepass.ts` and `src/core/search/result-filters.ts` (design Decision 5). Beside them 31 test imports from 26 files stay recorded, each of a file from which the test takes at least one name the door does not serve.
- The table of the partition census keeps its bytes. Following the operations a function takes from its caller through the ports of this module restored one read of the repair plan of the doctor, which the census would otherwise have lost.

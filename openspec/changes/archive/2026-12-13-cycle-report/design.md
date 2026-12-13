# Design

## Context

Facts this change is written against. It is the third of three changes in one pull request and builds on `boundaries-gate`; the section "One pull request, three changes" of that design says what the three share. In this pull request that design lies under `openspec/changes/archive/`, in the directory whose name ends in `boundaries-gate`. A number below was measured with a prototype on the day this design was written and is marked "today"; after the implementation the command `bun run boundaries:cycles -- --json` produces it. A number that has drifted is measured again and recorded, old and new; it is never a reason to stop.

1. `fileCycles(graph, set)` and `unitCycles(graph, set, { includeFlatRoots })` return cycles as maximal strongly connected components of at least two members, each sorted, over the edge sets `all`, `runTime` and `value` (`EDGE_SETS`). `stronglyConnected(nodes, successors)` is the function behind both.
2. `docs/module-catalogue.json` lists the planned modules in the planned order: a module may depend only on modules before it. `units` names the units that feed a module whole; `groups` are patterns over flat-root files, and a flat-root file belongs to the first module in order with a matching pattern (the same reading as the host decision of the gate).
3. Today: 82 units; one unit cycle of 61 units without the flat roots and of 74 with them, under each edge set. 41 planned modules, of which 38 form one cycle under each edge set. 683 edges inside that cycle run against the planned order: 608 with a value kind, 22 dynamic without a value kind, 53 type-only. 67 flat-root files are claimed by no group.
4. Today, at file level: no cycle over value edges; two cycles over run-time edges, of 96 files (10 dynamic edges without value, plus 21 type-only edges excluded from file proposals) and of 11 files (13 such edges, all inside `src/cli`); two cycles over all edges, of 223 and 11 files.
5. The gate gives the classes of findings, the update, the base, the successor relation and `boundaries/recorded.txt`.

## Goals / Non-Goals

**Goals:**

1. The members of every cycle can be printed.
2. Whether an edge is proposed for cutting depends on that edge, the catalogue and the cycle its ends lie in, and on nothing else: not on the order in which cycles are found, and not on any other cycle.
3. The cut list is made once and only shrinks; the gate holds every entry to the tree.

**Non-Goals:**

1. A smallest set of edges that breaks a cycle.
2. Failing the gate for a new import inside a cycle, or for a new cycle.
3. Module proposals within one planned module or with an unassigned endpoint, and file proposals for value edges. The two levels are independent.
4. Cutting anything. No file under `src/` changes.

## Decisions

### Decision 1. The planned module of a file

A source file in a unit that is not a flat root belongs to the first module in the catalogue order whose `name` equals its unit or whose `units` includes it. This single ordered search covers planned destinations such as `core/claims` even when they have no feeding units. Fourteen catalogue rows omit their own name from `units`. A flat-root file belongs to the first module in order one of whose `groups` matches it. A file with neither is unassigned. The planned-module graph over an edge set has an edge between two different modules when an edge of the set joins a file of one to a file of the other; unassigned files are no part of it. A module cycle is a strongly connected component of two or more modules of that graph.

### Decision 2. Proposals

A proposal is an import edge between two source files, at one of two levels.

| Level | An edge is proposed when |
| --- | --- |
| `module` | both ends are assigned, their modules differ and lie in one module cycle over the edge set `all`, and the module of the importing file comes before the module of the target in the catalogue order |
| `file` | both ends lie in the same `runTime` file cycle, `EDGE_SETS.runTime(edge)` is true and `EDGE_SETS.value(edge)` is false. Only dynamic edges without value qualify, even if a type-only edge joins the same members |

Every proposal carries `set`, the narrowest edge set its edge belongs to: `value` when its kinds include value, otherwise `runTime` when they include dynamic, otherwise `all`. The cuts that matter for one edge set are the proposals labelled with it or with a narrower one. An edge may be proposed at both levels; it is then two proposals.

Removing every `module` proposal leaves the planned modules without a cycle, because every remaining edge within each original cyclic component runs with the order and edges between components cannot close a cycle. Removing every `file` proposal ends a run-time file cycle that holds no cycle of value edges.

### Decision 3. The form `--cycles`

`bun run scripts/module-boundaries.ts --cycles [--json]` prints and never gates: exit code 0, 1 only for an extraction error or a catalogue that cannot be read, 2 for a usage error. The JSON form is one object, printed with two-space indentation and a final line feed, with these keys in this order:

| Key | Value |
| --- | --- |
| `schema` | 1 |
| `fileCycles`, `unitCycles`, `unitCyclesWithFlatRoots`, `moduleCycles` | each an object with the keys `all`, `runTime`, `value`; each value the list of cycles as the functions of Context item 1 return them, every cycle a sorted list of paths, unit names or module names |
| `unassignedFiles` | the number of source files with no planned module |
| `proposals` | the proposals as objects `{ "level", "set", "from", "to" }`, sorted by `level`, `set`, `from`, `to` in code unit order |
| `listed`, `unlisted` | the number of entries of the cut list, and the number of proposals the list does not hold |

Two runs over one tree give the same bytes. The text form states the same numbers and members in lines; its layout is left to the implementation.

### Decision 4. The cut list

`boundaries/cycle-cuts.jsonl` holds one entry per line, written as a JSON object with exactly these keys in this order and no white space:

```
{"level":"module","set":"value","from":"src/core/store/a.ts","to":"src/core/search/b.ts"}
```

The identity of an entry is its level, `from` and `to`. The lines are sorted by `level`, `set`, `from` and `to` in code unit order, each identity once, each line ended by a line feed. The file exists only while it holds a line. The canonical form and the reading of carriage returns are those of the baseline files of the gate. The recording moment is the line `cuts` of `boundaries/recorded.txt`.

### Decision 5. The gate and the update

These findings join `bun run boundaries:check` with rule id `-`. Name `boundaries/recorded.txt` for a missing recording line and `boundaries/cycle-cuts.jsonl` for list defects, including the edge where available. The cut list is a recognised file under `boundaries/`.

| Class | Raised when |
| --- | --- |
| `unrecorded` | `boundaries/recorded.txt` has no line `cuts` |
| `malformed` | the file is not in canonical form |
| `stale` | an entry is no proposal of the tree (its edge is gone, or is no longer proposed at that level), or its `set` is not the narrowest edge set of its edge |
| `grown` | the base has `cuts` and either the tree lacks that line or a tree entry has neither the same base identity nor a matched predecessor |

A proposal that the list does not hold is no finding. It is counted as `unlisted`.

`bun run boundaries:update`: without the line `cuts` it writes every proposal as an entry and adds the line; that happens once. With the line it keeps the entries that are still proposals, rewrites their `set`, adds, with a base, the successor entries, and adds nothing else.

A successor is a current proposal absent by identity from the base, matched to a listed base identity no longer proposed. Match within each level, treating `from` as file and `to` as source target, with at least one changed endpoint and the other unchanged or also succeeding. Use the same deterministic maximum bipartite matching as `boundaries-gate` Decision 7 in both commands, including exact shim priority and target-only door rewrites from `declared-modules` Decision 11. Reserve surviving identities first regardless of label. No base line may cover two proposals. The last removal deletes the file and retains `cuts`.

### Decision 6. The report

The report gains one key after `modules`, and `schema` rises by one:

```json
"cuts": { "listed": 706, "module": 683, "file": 23, "unlisted": 0 }
```

`module` and `file` count the entries of each level. The numbers are today's, from Context items 3 and 4. `listed` falling to zero is the progress of the cycle work.

### Decision 7. Shared files

1. `package.json` `scripts`, one line directly after `"boundaries:update"`: `"boundaries:cycles": "bun run scripts/module-boundaries.ts --cycles",`. A parallel pull request that edits the block is reconciled by rebasing and keeping both lines.
2. `CLAUDE.md`: the section "Module conventions" gains this paragraph at its end; a parallel edit of the section is reconciled by keeping both texts.

   ```markdown
   `boundaries/cycle-cuts.jsonl` lists the imports to remove so that the
   cycles end: imports against the order of `docs/module-catalogue.json`
   inside a cycle of planned modules, and dynamic imports without a value kind
   inside a run-time cycle of files. Type-only edges never qualify at file
   level. Run `bun run boundaries:update -- --base origin/main` to remove
   obsolete lines and transfer entries after moves.
   `bun run boundaries:cycles` prints the members of every cycle and the
   proposed cuts; a proposal that is not listed is reported and not gated.
   ```

3. The first cut list against a moving `main`: as for the first baseline, until this pull request is merged the branch may delete its `boundaries/cycle-cuts.jsonl` and the line `cuts` and run the update again after a rebase.
4. No change to `.github/workflows/ci.yml` or `.githooks/pre-commit`: the existing gate step covers the list. No line in `CHANGELOG.md`.

### Decision 8. Tests

Every case runs on a tree the test writes into a directory from `tempDirs()`, with its own catalogue; none reads the real tree and none edits a tracked file. The starting tree, called T, has three planned modules `core/a`, `core/b`, `core/c` in that order, abbreviated below as `a`, `b`, `c` and fed by their own units to avoid Y2, with value imports `a` to `b`, `b` to `c` and `c` to `a`, one type-only import `a` to `c`, a flat-root file claimed by `b` that a file of `a` imports, a flat-root file no group claims, and two files of `c` that import each other, one of them with a dynamic `import()`. Keep the module ring on separate files from the file cycle. Every negative check must exit 1 and name the indicated class and path.

| # | Case | Must hold |
| --- | --- | --- |
| 1 | `--cycles --json` on T | the members of each cycle; `proposals` equal to a table in the test: the edges `a` to `b`, `a` to `c` (labelled `all`), `b` to `c` and the edge to the claimed flat-root file at level `module`, not the edge `c` to `a`, and the dynamic edge at level `file` labelled `runTime`; `unassignedFiles` 1 |
| 2 | the proposals of T computed from a graph whose `files` and `edges` are given in reverse order | the same bytes as case 1 |
| 3 | T with a second, unrelated cycle of two more modules and two more files added | every proposal line of case 1 is present byte for byte and in the same relative order |
| 4 | `--update` on T, then `--check` | the file of Decision 4 with the lines of case 1, the line `cuts`, exit 0; before the update `--check` gives `unrecorded` |
| 5 | after 4, only the type-only import from `a` to `c` removed | `stale` naming the edge; after `--update` the line is gone and the others are unchanged |
| 6 | after 4, the import `c` to `a` removed, so that no module cycle is left | every `module` entry is `stale` |
| 7 | after 4, a new import against the order inside the cycle | exit 0, `unlisted` 1, and `--update` adds no line |
| 8 | base is 4; the new import of 7 with its line written by hand; `--check --base` | `grown` |
| 9 | base is 4; a file at the end of a listed edge moved within its unit to a path the base lacks; `--update --base`, `--check --base` | the entry names the new path, exit 0 |
| 10 | after 4, change the listed type-only module edge to value, then separately the listed dynamic file edge to value | `stale` for the old label or lost proposal respectively. Update relabels the first and removes the second |
| 11 | lines out of order, a repeated identity, an unknown key, empty file, missing final LF, invalid level or set, bare carriage return, conflict marker | `malformed`; `--update` repairs the first two and refuses the marker without writes. CRLF reads pass and writes use LF |
| 12 | the report of 4 | `cuts` with the hand counts; `schema` one above that of `declared-modules` |
| 13 | a three-file run-time ring with a separate type-only chord, then add a dynamic import on the chord, then a value import too | no file proposal for the pure type edge, exactly one labelled `runTime` for dynamic plus type, none once value is present |
| 14 | set `units: []` on `core/b` with files under `src/core/b/`. Also move a listed endpoint from a feeding unit into that root with a base | same assignment and cycle, update transfers the entry and check passes. A competing earlier feeding row wins in a separate order test |
| 15 | `--cycles` in text and JSON with each extraction error of gate case 18a, then a missing or broken catalogue | exit 1 each time |
| 16 | `--cycles --base HEAD`, `--cycles` with an unknown argument or with another form | exit 2, usage on stderr, empty stdout |
| 17 | base is 4. Remove `cuts` alone and check with base. Then add the unlisted import of 7 and run update before checking again with base | first `grown` and `unrecorded` for the line, then `grown` for the newly listed edge |
| 18 | end both cycles of 4 and run update | no cut file, `cuts` retained, check passes. Another update after a new cycle leaves its proposals unlisted |
| 19 | two listed module edges have importing files moved as in gate case 27 within their original unit, one shim and one deletion | update and check with base preserve both entries regardless of traversal order. A third proposal is unlisted and manually listing it fails as `grown` |
| 20 | reorder the catalogue to reverse a listed edge inside a cycle | old proposal is stale, update removes it and leaves newly exposed proposals unlisted |

## Risks / Trade-offs

1. The `module` proposals follow the catalogue. Where the plan removes an import by relocating a file and not by cutting the import, the entry still leaves the list when the edge is gone, so the list is the scope either way.
2. A change of the catalogue order makes entries stale and creates proposals that cannot be listed. The report shows them as `unlisted`; they are not lost, only not tracked line by line.
3. The run-time cycle of 11 files inside `src/cli` is closed by lazy imports of commands. Its 13 edges are listed like the others; whether that cycle is to be cut is decided by the work that uses the list, which may also end it by another edge.
4. Cycles inside one planned module and edges at unclaimed flat-root files yield no module proposal. File proposals remain independent. Their members are printed.

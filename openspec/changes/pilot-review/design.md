# Design

## Context

Evidence: the merged sessions change (`sessions-module`, declared only), the archived change `pulse-verification-pilot`, the merged change `relocate-serving-and-migration`, and fourteen unmerged graduation designs: `link-graph-module`, `policy-module`, `notes-module`, `portability-module`, `secret-custody-module`, `claims-module`, `rule-lifecycle-module`, `store-migration-module`, `dream-module`, `decision-model-module`, `search-module`, `topics-module`, `host-group-module` and `diagnostics-module`. Each needed an answer the conventions did not give.

| Question | What the evidence shows |
| --- | --- |
| Level | All fifteen reach "declared". "Graduated" is defined five ways: sessions by four conditions, test edges excluded; policy, notes, portability, claims, rules and dream by three; secret custody and claims add the end of a stated S1 exception, secret custody also no C2 entry; decision model and topics omit the shims or the files; diagnostics counts test edges and the module's own breaches. |
| Door load | Sessions accepts a stated load at a stated point. Link graph, portability, claims, rules and dream load the door by a literal dynamic import in owned handlers; notes and topics stop a route above 75 added files; rules pins about 600 per route in its route tests; search accepts growth at 56 load points that already load the old barrel; host group admits doors only; policy keeps its door light with a handle that loads each operation group on demand. Claims holds forced moves (M2) to the load rule, the others exempt them. Six designs reject a lighter door because a second module breaks L2 or the catalogue's 38. |
| Root | In place: sessions, topics, decision model, secret custody, diagnostics. Claims into an existing unit: policy, notes, link graph, portability, search. New root: claims, rules, dream, project history. A row renamed instead of a unit moved: `core/machine` to `core/runtime`. |
| R1 and R3 | The serving relocation states one R1 and one R3 exception; store migration states an R3 exception with a fallback split; host group and diagnostics split move and rewrite strictly; notes moves a file that reads its own location without a shim; host group refills the scanned `allow` of undeclared rows in a relocation, which the catalogue aid requires. |
| S1 and carried breaches | Notes, claims, decision model, search and secret custody keep module-level memos under an S1 exception stated only in the pull request; topics argues its memo is a pure table. Secret custody keeps one C2 entry and search fourteen; dream, rules, decision model and search keep L1 entries. The gate already tolerates them (`declared-modules`, "A portable declaration with existing entries"); the draft template said to clear them. |
| Two vaults | Sessions (host) wrote the test by choice; host group gives it to maintenance and history; portability writes it with no module state. |
| Pull requests | Twelve designs span two to nine pull requests with one change; `openspec/project.md` maps one change to one pull request, and three merged changes stay active on `main`. |
| Measuring | Each design pastes its own programs; store migration compares counts, which sessions rejected because a swapped file keeps the count; the catalogue aid is named by a variable in one place and by its archive path in others. |
| Verification | The pulse model could not hold every row in `model.qnt` within the time: Apalache does not instantiate a module with an operator, and Quint flattens every module of a loaded file. The job timeout went from 10 to 30 minutes, traces are rederived on the TypeScript simulator, a guided run that stops early exits 0, and a fault was staged by copying the one patched file. |

## Decision 1. Two levels

New rules G1 and G2 in the conventions. **G1**: a module is declared when its valid `module.json` exists; a graduation change names declared as its level. **G2**: a declared module is graduated exactly when (1) every file its catalogue row plans lies under its root, (2) `exceptions` is empty, (3) the baseline holds no entry for a breach in a file of the module and no entry for an import edge into a file of the module other than its door whose importing file lies outside `tests/`, (4) no shim targets a file of the module, and (5) its contract page records no exception to a Review rule. G2 is Static: the boundaries report computes it.

Test edges stay out of (3): D5 keeps recorded test edges, so counting them would force rewrites made only to conform. Hooks, scripts and plugins count, because they ship. Graduation is reached by later changes (sweeps, lower declarations, shim removals); no change has to reach it.

## Decision 2. Door load

New rule D6 (Review). Load points: `src/cli/main.ts`, `src/mcp/index.ts`, `src/openclaw/index.ts`, every top-level file of `hooks/`, and the literal target of every dynamic import. A change that declares a module or moves an importer to a door adds, to no load point that exists before it, a file other than a door of a declared module or a file of a declared kernel module, unless the design names that point and the exact files as an accepted load with its reason. Sets are compared, never counts.

Kernel files are admitted and other allowed modules are not: a kernel file obeys C2 and C3, while a file of a host module such as `core/runtime` may start programs (host group). An owned handler takes the door by a literal `await import` inside its async function; that target is a demand point whose load is measured per route in a fresh process and stated, with no ceiling in the conventions, because only that route pays it and the alternative, a second door, breaks L2. A design may set a ceiling with its fallback, as notes, topics and rules do. Forced moves (D1, M2) follow D6 too: a growth they cause is an accepted load, never a reason to keep a unit undeclared. The page names the three remedies for a heavy door: a demand point, a handle whose methods load operation groups by literal dynamic imports of inner files (policy, serving), and lowering pure facts into a lower module by a cut (host group lowered the adapter ids into `core/paths`).

## Decision 3. Roots, relocations and shims

The root of a module is the unit its row names when it exists; otherwise the existing unit that holds more than half of the row's files, and the row is renamed to it; otherwise a new root named by the row. A feeder unit becomes a subdirectory under its last path segment, without a prefix equal to the root's last segment (`dream-queue` to `queue`); a flat-root file keeps its basename, and a collision is renamed in the plan.

R1 takes no exception any more. Its list gains: the units, groups and scanned `allow` of rows the move changes, in both catalogue forms; entries of registries keyed by path (destructive sites, censuses, inventory rows), which follow the moved file. R5 gains paths a test assembles from segments, path fragments a census matches, and messages that name the path. A file whose behaviour depends on its own location moves like an entry point, in one change with the resources it reads and without a shim. A behaviour-preserving cut lands in a pull request before the relocation, never inside it: the move must be compared against a base that already holds the cut.

R3 allows steps one and two in one pull request (the serving relocation and store migration showed that the shims keep open branches working either way); step three never shares a pull request with step one. Step two rewrites every importer, tests included, to the new path while the unit is undeclared, or to the door when the importer moves; the design may put a large rewrite in a part of its own. A shim at the path of the root `index.ts` of the unit being declared is replaced by the door in the declaring change, and its R4 entries end (search).

## Decision 4. Exceptions and carried breaches

M1 fixes the `until` of an entry by its target, with the owner the catalogue plans for the file; the gate checks the form.

| Target | `until` |
| --- | --- |
| A shim | `the import is rewritten from this shim to the door of <owner of its target>` |
| A file planned into this module | `this file is claimed into this module` |
| A file planned for a module this one may import by layers and order | `<owner> claims this file and the import uses its door` |
| A file planned for a module this one may not import | `the import is removed` |
| A file planned for no module | `a module claims this file and the import uses its door` |

"Claims" covers both a declaration with the file and a later claim, so an entry stays true when its owner is declared first (the sessions form "is declared with this file" did not). The 34 sessions entries are rewritten in these forms here.

An exception to a Review rule is stated in its pull request and, for a declared module, recorded on its contract page under `## Exceptions` as `- <rule id> <subject>: until <condition>`; a module with one has a contract page whatever its tier. A declaration may carry C2, C3, L1 and D2 breaches its files have in the baseline; they stay tolerated, only shrink, and keep the module from G2; each is named on the contract page with its end condition. S1 is stated precisely: a value keyed by a resolved root, a path or an identity depends on them however it revalidates or bounds itself; a value keyed by immutable content that holds no root, handle or identity is a pure lookup table.

## Decision 5. Tiers

T3: tier 2 evidence follows `docs/verification.md` and is complete no later than the pull request that declares the module; it may land earlier against the code where it lies (pulse, store migration). T4: every module of tier 1 or 2 whose door touches a vault or a store, host modules included, has "Vaults do not affect each other" as its last promise, with one test of two temporary vaults with separate stores in one process that also exercises every value under a recorded S1 exception.

## Decision 6. One change, several pull requests

`openspec/project.md` keeps one change per pull request and adds the exception the evidence needs: a change may span parts when its design names every part with its own acceptance, `tasks.md` has one section per part, no part leaves a requirement of `openspec/specs/` false, and the last part archives the change. Its delta becomes true only in the archiving part, so `openspec/specs/` still describes `main`. The active changes on `main` fall under this rule.

## Decision 7. Measurement

`scripts/module-boundaries.ts` gains a form `--measure`, run as `bun run boundaries:measure`:

- `-- --module <name> [--json]` prints `file`, `planned` (a row file outside the root), `allow`, `exception <path> <owner|unassigned>`, the markers `later`, `shim`, `inner` and `host` for targets a declaration cannot carry, `incoming <from> <to> <kinds> <class>` with class `planned`, `reachable`, `forbidden` or `eligible`, `door <file> <name> value|type` for the inventory, and `level` with an `unmet` line per G2 condition.
- `-- --save <dir>` writes the load listing (each load point with its sorted file set), the report and the cycles form of the tree.
- `-- --compare <dir> [--module <name>] [--accept <file>] [--declared <n>]` prints each added file that D6 does not admit and the accept file does not list, `route <point> <files>` for every new demand point, the figures (declared count changed by `n`, unlisted cuts and proposals not higher, no new member of a module cycle), and `load points N added A removed R findings F`; it exits 1 on a finding.

The report gains `modules.levels` and `modules.graduated` under a higher schema number. The catalogue aid is copied unchanged to `scripts/catalogue/measure.py`, and `bun run catalogue:check` runs its `check` and `doc`; the archive keeps its copy. It stays out of CI: an undeclared row must equal its scan, so every change that moves imports between rows would fail.

## Decision 8. Verification rules

- Rule 4: a seeded fault runs in a disposable copy of the tracked tree, or in the patched file staged alone with each relative import rewritten to the exact checkout file it resolves to, never a door; the unpatched staged copy agrees with the checkout on every property and trace, and a missing patch is refused. Each counter reaches at least ten histories per situation with a fixed seed.
- Rule 5: traces are rederived in CI on a backend that downloads nothing; a guided run narrows only choice selection and schedule indexing, in forms the protocol's `decisions.md` records; the exporter fails a run shorter than its schedule. Once the module is declared, the adapter reaches the code only through its door; an action it cannot express there is a missing door name.
- New rule 13, budget: the warm time of the model checks, their self-test and the trace rederivation stays within half of the verification job's timeout in force, on the developer machine and on the pull request's run. An overrun is `INCONCLUSIVE`. Escalations, each a contract change under rule 7: a job timeout of at least twice the measured time, bounded concurrency of the runner or of the rederivation, reuse of the checker server. A bound is never lowered to fit.
- Rule 12: a protocol may keep one file per invariant under `rows/` with shared definitions beside it when one model file cannot be checked within the budget; `checks.json` names the file per check, and a test holds the row copies identical apart from names and the control's rule.

## Decision 9. Catalogue and the sessions questions

Both catalogue forms name `scripts/catalogue/measure.py` and drop the variable. Open question 3 of the sessions change is closed with today's date: no module for the session formats; the ceiling of 38 stays; a format name a module below the host layer needs moves to a kernel file by a cut, as host group does for the adapter ids, and other importers take the door at a demand point. Hypothesis 17 records it. Open question 4 keeps its assumption: the feedback validator stays, and the MCP entry's 4 files become an accepted load when that importer moves.

## The fixed template

`docs/module-graduation.md` holds admission and twelve steps; draft step 1 becomes step 1, draft step 2 becomes steps 2 to 4, and draft steps 3, 5, 4, 6, 7, 8 and 9 become steps 5 to 11 in that order (own imports now come before the declaration, as D1 requires); draft steps 10 and 11 become step 12.

- **Admission.** Prerequisite changes merged and named; `boundaries:check -- --base origin/main` passes on `main`; no open change relocates the files (`relocate.ts --other`); the catalogue row's layer and tier stand.
1. **Measure** with `boundaries:measure` on the merged base; every part re-measures at its task 0, and the program, not a forecast, decides.
2. **Level**: declared; the design lists each unmet G2 condition with its count.
3. **Root** by Decision 3.
4. **Parts**, in kinds: relocations (R1 only), seams (context, host inputs, state, own imports, the door before `module.json`), tier 2 evidence (any time up to the declaration), declaration, routes (may join the declaration), shim removal. Each part has its own acceptance, starts from the merged part before it, and needs no later relocation. A part holds 70 to 90 changed files; a smaller one says why nothing compatible fits, and the design fixes in advance which whole items move when a part passes 90 at its task 0.
5. **Clear**: incoming M2 entries; `later` lines cut first; `host` lines cut, since the gate does not see an import of an undeclared host file; C1 context; S1 and S2 by handles or recorded exceptions; C2, C3 and L1 cleared or carried by Decision 4, never added; `forbidExternal` omitted while undeclared code still reaches the target, with the condition that adds it.
6. **Own imports**: sibling shims to siblings; kernel shims and inner files of declared modules to their doors with explicit context; a missing name is added to that door as a stated contract addition, its door test widened.
7. **Declare**: catalogue layer and tier, `allow` as listed, `exceptions` in the M1 forms.
8. **Door**: the names outside source files, top-level hooks, scripts and plugins import from module files, counting importers not planned into the module, not reachable from it, and permitted by layers, order and the cut list; one export per binding from its defining file; nothing forwarded from another module; names only tests use stay private, except names already taken through the path the door replaces; pinned literally in the door test.
9. **Importers**: forced moves happen under D6; a voluntary move needs the three conditions and D6; every other importer has one disposition: claimed with the row, a named cut, the door when its own module is declared, an accepted load, or a dated open question.
10. **Routes**: owned handlers by Decision 2, bindings passed to synchronous helpers, type imports static; a value read when a table is built takes the door statically only within D6, otherwise keeps a recorded edge pinned by name in the door test; registrations unchanged; text censuses recognise static and literal dynamic door imports with equal populations; in-process route tests written first and passing on base and head; per-route load stated.
11. **Contract and tests**: page of at most 80 lines with `## State`, three to seven promises and `## Exceptions` when any; door, promise and two-vault tests; tier 2 evidence through the door.
12. **Records and acceptance**: `boundaries:update -- --base origin/main`, never by hand; both catalogue forms and `catalogue:check`; package list; the OpenClaw bundle only when its bytes change. Each acceptance row has a command, a success condition and a known violation made in a disposable copy (`git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy"`, `node_modules` linked), where the gate runs without `--base`; a control that needs the base runs in a detached worktree of the part's head.

## Acceptance

Run on the final tree. Make each violation in a disposable copy as in step 12.

| Command | Success | Known violation that must fail |
| --- | --- | --- |
| `bun run boundaries:check -- --base origin/main` | `boundaries: ok`, exit 0 | In the copy, `bun run boundaries:check`: the `until` of `core/brain/continuity/store.ts` in the sessions declaration naming `core/rules`, and in a second copy reading `core/audit is declared with this file`, each give an M1 finding naming the file and the planned owner `core/audit` |
| `bun run boundaries:report -- --json` | `modules.levels` holds the five declared modules, each `declared`; `modules.graduated` is 0 | `bun test tests/scripts/boundaries-levels.test.ts`: a synthetic tree meeting all five conditions reports `graduated`, and each single unmet condition, a test-only edge excepted, reports `declared` |
| `bun run boundaries:measure -- --module core/brain/sessions` | `allow core/paths` and 34 `exception` lines equal to the declaration; no `later`, `shim`, `inner` or `host` line; `level declared` with `unmet` lines for conditions 1 to 3 | In the copy, an import of `src/core/fs/fs-stamp.ts` from a sessions file prints an `inner` line, and the gate gives D1 |
| `--save` on the base, then `--compare` with `--module core/brain/sessions` | `findings 0` | In the copy, the session import of `src/mcp/brain/feedback-tool.ts` pointed at the sessions door gives findings at `src/mcp/index.ts`; an accept file listing exactly those files gives exit 0, and one missing a file gives exit 1 |
| `bun test tests/scripts/boundaries-*.test.ts tests/contract/module-pages.test.ts` | Pass | In the copy, an eighth promise, an 81st line or an `## Exceptions` line without `until` fails the page test naming the page |
| `bun run catalogue:check` | `RESULT pass` twice | On a JSON copy whose sessions row has `allow` `[]`, `check` and `doc` fail |
| `wc -l docs/module-conventions.md` | At most 400 | |
| `bun test tests/contract --timeout 60000`, `bun run scripts/{cli,mcp,plugin}-surface.ts --check`, `bun run scripts/store-golden.ts --check`, `bun run verify:models --json`, `bun run pack:check` | Pass with snapshots, fixtures and models unchanged | Their existing negative controls |
| `openspec validate pilot-review --strict` | Valid | |

## Open questions

1. **No ceiling on owned routes.** Assumption: stated and measured per route, no ceiling in the conventions; a design may set one. The alternative, a pinned figure per route, breaks on any growth of an unrelated module.
2. **Test edges and G2.** Assumption: excluded, by D5. Diagnostics counts them.
3. **No R1 exception.** Assumption: the serving exceptions ended with their pull request, and a cut lands first.
4. **A committed measurement command.** Assumption: worth adding here, since every design depends on it; the alternative is snippets in the template.

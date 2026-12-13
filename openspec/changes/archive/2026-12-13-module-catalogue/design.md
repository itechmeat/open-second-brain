# Design

## Context

Facts this change is written against. Each one is checked again in task section 0, because the tree moves.

1. The conventions are in `docs/module-conventions.md`. This change uses their vocabulary and cites their rule ids. The points that bind the catalogue:
   - A unit follows from a path alone (L3): `src/cli`, `src/mcp` and `src/openclaw` are entry units; each directory directly under `src/core` other than `src/core/brain`, and each directory directly under `src/core/brain`, is a unit. The files directly in `src/core` and in `src/core/brain` are the two flat roots, which are not modules and never become one.
   - A module is a unit that is not a flat root and whose root holds a `module.json` (L2). Its name is the path of its root relative to `src/`, for example `core/store`. A unit is never subdivided into modules. A part of a unit that should become a module of its own is relocated to a new unit directory (L4, R1 to R5).
   - The catalogue may plan one module from one or more existing units; the module exists once its files lie under one unit root with a `module.json`.
   - `module.json` has `layer` (`kernel`, `storage`, `domain`, `composition`, `host`), `tier` (`0`, `1`, `2`, always written), `allow`, and the optional `forbidExternal` and `exceptions` (M1). `allow` is exactly the set of other declared modules that files of the module import; an import of a file that lies in no declared module is allowed only as a listed entry of `exceptions` (M2).
   - Layer directions (Y1): kernel imports kernel; storage imports kernel and storage; domain imports kernel, storage and domain; host imports kernel, storage, domain and host; composition imports kernel, storage, domain and host, never another composition module. Kernel, storage and domain modules are portable. The graph of `allow` entries has no cycle (Y3). For code outside declared modules the directions hold by top directory (Y2): nothing under `src/core` imports an entry unit.
   - Declaration is bottom-up except for listed temporary dependencies, and a group of units that import each other can stay partly undeclared until its dependencies are separated (M2).
   - Existing breaches are tolerated only as recorded in the baseline (B1). The catalogue records no breach and is not the baseline.
   - Authority: the catalogue defines the planned modules with their layers, tiers and dependencies. For a declared module its valid `module.json` is what is enforced, and the catalogue entry of a declared module agrees with it.
   - Context and state (C1 to C3, S1, S2): a portable module receives the vault, the store and the identity it works on explicitly, reads no process state, starts no process, and keeps state in handles created from a context; composition owns the handles and registries that live as long as the process.
   - Host, by Y1: what exists only on the user's own machine (installers, lifecycle hooks, import of transcripts from local disk, starting the user's agent, local HTML pages), together with the shared helpers that start processes.
   - Tier 2, by T3: "the few modules that hold a stateful, concurrent or irreversible protocol".
2. Estimated on the default branch as of 2026-12-13 with `measure.py` of this change: 3 entry units, 29 units directly under `src/core`, 48 under `src/core/brain`, 389 flat-root `.ts` files. No directory under `src/` has a `module.json`.
3. `docs/README.md` has a section "Contribute" with the line that starts `- [Module conventions](module-conventions.md)`.
4. `docs/module-conventions.md` names the catalogue without a link in two sentences: the one that starts "Authority. The module catalogue, a separate document, defines", and the one that starts "Which module is planned for which layer is in the module catalogue".
5. `tests/docs/table-columns.test.ts` checks every table row of every Markdown file directly under `docs/`. `bun run fmt:check` checks every `.json` file with oxfmt. `docs/` is not in the `files` list of `package.json`, so it is not shipped in the npm package.
6. `docs/catalog/` is the feature catalogue. Its name is close to the name of the new document; the new document says in its first section how the two differ.
7. The release tag `v2.6.4` exists and names a fixed state of the default branch.

## Goals / Non-Goals

**Goals:**

1. One row per planned module, with everything a later change needs to declare it: name, layer, tier, what feeds it, what it may depend on.
2. A dependency plan that is acyclic by its form.
3. A direction for every pair of planned modules that import each other today, with the four pairs named in Decision 5 argued in prose.
4. A prescription for how portable modules receive configuration, paths and effects of the host (Decision 7).
5. A tier 2 list decided by a stated criterion.
6. A reproducible ranking by change frequency, read as an order of priority.
7. An acceptance list (Decision 9) that says for each item whether a command decides it, whether it is decided by regenerating a table, or whether it needs judgement.

**Non-Goals:**

1. A planned module for a flat-root file that no named group claims.
2. Any `module.json`, door, relocation or code change.
3. The boundary check, its baseline, its commands. Exact figures by the definitions of the conventions come from that check; this change gives estimates.
4. The list of imports to cut for a cycle. The catalogue gives counts per pair of modules, not the edges.
5. A direction for two units that feed the same planned module: they are joined, and the join is argued under the hypotheses.

## Decisions

### Decision 1. Files and links

1. `docs/module-catalogue.md`, titled `# Module catalogue`. Flat in `docs/`, covered by the table test, not shipped.
2. `docs/module-catalogue.json`, the data file (Decision 3).
3. `docs/README.md`, section "Contribute", gains one line directly after the "Module conventions" line: `- [Module catalogue](module-catalogue.md): the planned modules of the source tree, their layers, tiers and dependencies, and where change happens`.
4. `docs/module-conventions.md`: in each of the two sentences of Context item 4 the words `module catalogue` become `[module catalogue](module-catalogue.md)`. No other character of that file changes.
5. No edit to `CLAUDE.md`: its "Module conventions" section links the conventions, and the conventions link the catalogue.
6. The document names no path under `openspec/`, because that path changes when the change is archived. It says that its numbers are estimates produced by a measurement aid, the file `measure.py` kept with the specification change named `module-catalogue`, and it writes every command with the variable `O2B_CATALOGUE_AID`, which the reader sets to the path of that file.

### Decision 2. Shape of the Markdown document

Sections, in this order, each a second-level heading with exactly the name in bold below.

1. **Status.** What the document is: the plan of the modules of the source tree. What it is not: a description of today's code, a list of features (one sentence that points to `catalog/INDEX.md` for the product by feature), the baseline of tolerated breaches. The authority rule in one sentence, with a link to the conventions. Where the data lives: `module-catalogue.json` holds the module list in the form a program reads and is the only record of which flat-root files feed a module; this page holds the same rows and the reasons. How the numbers are made (Decision 1 item 6) and what they are: estimates of import occurrences and of named syntactic indicators, taken on a stated date, to be replaced by the figures of the boundary check.
2. **How to read a row.** The columns of the module table. What "may depend on" means for a row that is not declared (the modules it is estimated to import today that the order and the layers permit; every other module it imports today is an import against the plan) and for a declared row (its `allow` as declared; what it still imports under `exceptions` is reported apart). What "intended" means. What the hypothesis mark means. That the number of flat-root groups is a count and the patterns are in the data file, with a link to it.
3. **Modules.** One table and no other, one row per module, in the planned order. Columns, exactly: `Module`, `Layer`, `Tier`, `Portable`, `Fed by`, `May depend on`. Cell formats:
   - `Module`: the name in backticks. `Layer`: the bare layer word. `Tier`: the digit.
   - `Portable`: `yes` for kernel, storage and domain, `host` for host, `entry` for composition.
   - `Fed by`: the units in backticks, separated by a comma and a space, or the words `no unit`; then `; N flat-root groups` with the number of patterns in the data file (also when N is 0 or 1); then `; hypothesis` when the data file marks one.
   - `May depend on`: the `allow` names in backticks, separated by a comma and a space, or the word `nothing`; then, when the data file has an `intended` list for the row, `; intended: ` followed by its names in the same form, or by `nothing` when the list is empty.
4. **Hypotheses.** One numbered item per row marked in the data file, in the order of the table, each with four parts: what is joined, split or placed; the evidence; the test; the consequence of each outcome of the test.
5. **Directions.** The four pairs of Decision 5, each with today's estimated imports in both directions broken into value, dynamic and type-only, the chosen direction, the reason, and what happens to the imports against it. The entry units. Then the table of mutual pairs of planned modules, with the columns `Lower`, `Higher`, `Imports that follow the plan`, `Imports against the plan`. Then, if any, the table of pairs with imports against the plan in both directions, or one sentence that there is none. Then one paragraph on the imports against the plan that have no counterpart, summed by target module. Then what the totals leave out: imports between units of one planned module, and imports with an end in a flat-root file that no group claims, with their number. Then one sentence: the dependency graph of this catalogue has no cycle, because a module may depend only on modules above it in the table.
6. **Context and host effects.** The prescription of Decision 7 and its three numbers.
7. **Tiers.** The criterion of Decision 6; one table of the tier 2 modules, `Module` and `Test`, as the first table of the section; the candidates that were assessed and not made tier 2, each with its reason; one sentence on tier 0.
8. **Host and portable.** The rule of Decision 7 item 1, the host modules, and the table of portable modules with at least one file that carries an indicator of process use: `Module`, `Files that start a process`, `Files that read process state`, `Files with either`. One sentence gives the number of portable modules with none.
9. **Where change happens.** The command, the snapshot, the ranking table and the priority rule (Decision 8).
10. **Flat roots.** How many files the groups claim and how many they leave, the share of touches of the files they leave, and the sentence that those files get a planned module when the module that needs them is worked on.
11. **Changing the catalogue.** By pull request to both files; when a module is declared its row takes the layer, tier and `allow` of the declaration in the same change; an `intended` entry is removed when the dependency appears in `allow`; the measurements are repeated when they are used to decide, not on a schedule.

Limits: at most 500 lines. A dry run of the row counts with the starting list gives about 250 table lines (39 module rows, 130 mutual pairs, 6 tier 2 rows, 22 rows of process use, 41 ranking rows, and the header lines), 24 hypothesis items and 11 headings, which leaves about 180 lines for prose. English only, no exclamation marks, the product written "Open Second Brain" in full, no commit hashes, plain present tense. The document names no person, no host name and no detail of anyone's own machine; the module name `core/machine` and the word "machine" for the user's computer are ordinary vocabulary. It says nothing about who does the work or how work is organised. Counts are allowed in this document, unlike in the conventions, and each table of counts sits under a line that gives the date and says that the counts are estimates.

### Decision 3. The data file

`docs/module-catalogue.json` is one object with the one key `modules`, an array in the planned order. Each element has exactly these keys, `intended` being optional:

| Key | Value |
| --- | --- |
| `name` | the planned root of the module relative to `src/`: `core/<directory>`, `core/brain/<directory>`, or the name of an entry unit |
| `layer` | as in `module.json` |
| `tier` | as in `module.json` |
| `hypothesis` | `true` when the row is a hypothesis of Decision 4, else `false` |
| `units` | the existing units that feed the module whole, by path relative to `src/`; may be empty |
| `groups` | patterns that select flat-root `.ts` files; may be empty |
| `allow` | the dependencies of the row, sorted in ASCII order, each entry once |
| `intended` | dependencies the plan intends and the code does not show yet, sorted, each entry once |

Rules of the file:

1. Every unit under `src/` that exists appears in exactly one `units` list. An entry unit feeds the composition module of the same name and no other. A module whose name is an existing unit is fed by that unit.
2. A pattern is a path relative to `src/` of a file directly in `src/core` or in `src/core/brain`. The only wildcard is `*`, which stands for any run of characters within the file name and never crosses a slash; every other character is literal. A pattern without `*` names one file. A flat-root file belongs to the first module, in array order, one of whose patterns matches it; a file no pattern matches is not claimed. Every pattern claims at least one existing file for its own module, so a pattern that earlier modules shadow completely is an error. The data file is the only record of the patterns; the document shows their number per module.
3. `allow` has two meanings, by whether `src/<name>/module.json` exists.
   - **A row that is not declared.** `allow` is the planned set: the modules that files fed to the row are estimated to import today, restricted to modules that come before it in the array and that its layer may import (Y1). An import of a module that fails either condition is an import against the plan; it is counted, not listed.
   - **A declared row.** `layer`, `tier` and `allow` equal the declaration. Under M2 a declaration lists only declared modules, so a planned dependency on a module that is not declared yet is not in `allow`; the module imports the files it still needs under `exceptions`. The aid reports the number of `exceptions` entries of each declared row beside its dependencies and does not compare a declared row with the scan.
4. `intended` lists dependencies the plan wants and the estimate does not show: on a module that nothing feeds today, everything it is planned to import; on any other row, a planned dependency on such a module or on code that will move. Each entry comes before the row in the array, is permitted by its layer, and is not in `allow`; it is removed when the dependency appears in `allow`. A module with empty `units` and `groups` has the key, possibly with an empty array, and is marked as a hypothesis whose item says what it will receive and who will import it. `intended` is a statement of the plan and is no part of what a declaration enforces.
5. Modules are in layer order: kernel, storage, domain, host, composition. The composition modules are exactly `cli`, `mcp`, `openclaw`. The number of modules below composition is between 20 and 38. Between one and eight modules have tier 2.
6. The file is formatted with oxfmt.

Why a second file: three later uses need the list as data, and so do the checks of this change. The boundary check needs unit to module, module to layer and the planned order to report which imports go against the plan. The authority rule needs a mechanical comparison between a declared row and its `module.json`. Rules 1 to 5 cannot be checked by eye over eighty units and four hundred files.

### Decision 4. The modules: method and starting list

**The measurement aid.** `measure.py` of this change is an approximate scan by regular expression. Its numbers are estimates of import occurrences between files and of named syntactic indicators of process use; they are not the import edges and the uses that the conventions define, and no acceptance item of this change depends on equality with those. Exact figures come from the boundary check. The aid counts one estimated edge per pair of importing file and target file, however many statements import the target, and gives the edge the strongest kind it saw: value, then dynamic, then type-only. It reads `import ... from`, `export ... from`, the side-effect form and `import("x")` with a string literal; a whole statement `import type` or `export type` is type-only, and `import("x").T` is counted as type-only. It resolves a relative specifier as written, with `.ts` appended, with `.js` replaced by `.ts`, and as a directory with `index.ts`. Commands, run from the repository root as `python3 -I "$O2B_CATALOGUE_AID" <command>`, where `C` is the data file:

| Command | Prints |
| --- | --- |
| `check C` | errors of form, order, count and coverage; per module its dependencies and its imports against the plan, each with a count, and its `intended` list; the mutual pairs; the pairs against the plan in both directions; the one-way imports against the plan by target; the totals; the number of edges left out because an end is in no module; `RESULT pass` or `RESULT fail` |
| `fill C` | the data file with `allow` of every row that is not declared derived from the scan |
| `edges C A B` | the estimated edges between modules A and B, both ways, by file, with the kind of each |
| `paths C P Q` | the number of estimated edges between two paths, both ways, by kind; a path that ends with a slash is a directory, any other path is one `.ts` file |
| `into C M` | the files of module M that other modules import against the plan, with counts |
| `uses C PATH...` | the imports of the paths from other modules, by layer group of the importer, and how many of them go against the plan |
| `residue C` | per portable module the files that start a process, that read process state, and that do either |
| `churn C TOUCHES` | the ranking of Decision 8 and the rank under which the 80 percent line falls |
| `render C TOUCHES` | the Markdown of five tables of the document: modules, mutual pairs, pairs against the plan in both directions, process use, ranking |
| `doc C DOCUMENT` | whether the one table of the section "Modules" equals the data file in all six columns, and whether the first table of the section "Tiers" names exactly the tier 2 modules |

**Method.** The implementation verifies the starting list; it does not invent a new one and does not accept this one unchecked.

1. If `docs/module-catalogue.json` does not exist, copy `starting-catalogue.json` of this change to it. If it exists from earlier work on this change, keep it and continue from it.
2. Run `check`. Resolve every `PROBLEM` line. A unit that is new since this design was written is assigned by item 4. A pattern that claims nothing is removed or narrowed.
3. For each row marked as a hypothesis, run the test its item of the evidence list gives, with `paths`, `edges`, `into` and by reading the files named, and apply the consequence the item states for the outcome found. Write the outcome into the "Hypotheses" section of the document. A row stays marked unless the evidence settles it.
4. Assigning a unit: it goes to the module whose subject it shares; among several, to the one with which it exchanges the most estimated edges. A unit that by its nature starts processes, reads the environment or serves from a process goes to a host module. A unit that nothing explains becomes a module of its own.
5. Changing the list or the order. The criteria, in this order:
   - First, the conventions: the layer fits what the module does (Y1), a protocol has one owner, host code is not in a portable module, the graph is acyclic.
   - Second, coherent ownership: a module has one subject, and two subjects that share no file and no import are two modules.
   - Third, and only between alternatives that both meet the first two, the lower total of imports against the plan.
   A change that the first two criteria require is made even when it raises that total. A change that lowers the total by joining unrelated subjects or by planning portable code as host is not made. Every change is written into the summary with its reason and with the total before and after. Rule 5 of Decision 3 holds after every change; if a required change would break it, the change is not made and the summary says which rule stands in the way.
6. When the list is settled, run `fill`, write the result to the data file, format that file, and run `check` again until it prints `RESULT pass`.
7. Flat roots. The starting list holds two kinds of pattern: stems with `*` and single files. The single files already in the starting list are allowed: each is a named anchor of its subject, a file that defines the subject of a module and shares no stem with others. This rule governs additions only: a pattern with `*` is added when its files share a name stem and a subject, and a single file is added only when it is among the most imported files of its root and clearly of the subject of one module. A single file of the starting list is removed when the test of item 3 shows that it belongs elsewhere. Files that no pattern claims stay unclaimed, and their number is reported.

**Naming.** The name of a module is the path of its future root. A module fed by one unit keeps that unit's path, with one exception: when the flat-root files its groups claim outnumber the files of that unit and the unit's name does not name the subject of the whole, the module gets a new unit directory directly under `src/core/`. A module joined from several units of equal weight gets a new unit directory too; one dominated by a unit keeps that unit's path. Names are working names until a module is declared; the declaration fixes the name and the catalogue follows.

**Starting list.** 36 modules below composition and the 3 entry units, in the planned order. `starting-catalogue.json` holds the patterns, the derived `allow` lists and the `intended` lists. "New" marks a root that does not exist today. "H" marks a hypothesis.

| Module | Layer | Tier | Fed by (units) | Flat-root groups, in words | H |
| --- | --- | --- | --- | --- | --- |
| `core/fs` | kernel | 1 | `core/fs` | atomic write, lock, stamp, path safety, SQLite file helpers | |
| `core/text` | kernel | 0 | `core/text`, `core/brain/text` | strings, tags, diff, fences, YAML, wikilink syntax | H |
| `core/integrity` | kernel | 0 | `core/integrity` | content and dedup hashes | |
| `core/paths` (new) | kernel | 0 | no unit | vault and brain paths, identity of vault, scope and project, time, the two `types.ts` | H |
| `core/graph` | kernel | 1 | `core/graph` | none | |
| `core/egress` | kernel | 1 | `core/egress` | the redactor | |
| `core/store` | storage | 2 | `core/store`, `core/vault-adapter`, `core/reliability`, `core/state` | ledger shards, the log files, idempotency ledger, sync lockfile, payload registry, vault seed | H |
| `core/brain/policy` | domain | 1 | `core/brain/policy`, `core/brain/permissions`, `core/brain/trust`, `core/brain/safety`, `core/vault-scope`, `core/write-binding` | policy, safeguard, protect, freeze, write gate, destructive sites | H |
| `core/brain/secrets` | domain | 2 | `core/brain/secrets` | secret reference and resolver | |
| `core/audit` (new) | domain | 1 | `core/brain/continuity`, `core/brain/receipts`, `core/brain/lineage`, `core/brain/attestation`, `core/brain/agent-source`, `core/brain/agent-backend` | context receipts, token and telemetry meters, snapshots, signing | H |
| `core/store-migration` | domain | 2 | `core/store-migration` | none | H |
| `core/decision-model` | domain | 1 | `core/decision-model` | none | H |
| `core/claims` (new) | domain | 1 | `core/brain/truth`, `core/brain/entities`, `core/brain/decisions` | claim graph, facts, schema packs, labels, tensions, dead ends | H |
| `core/rules` (new) | domain | 2 | `core/brain/lifecycle`, `core/brain/gates` | signals, preferences, standing and scoped rules, rule subjects, evidence, lessons, merge, expiry | H |
| `core/brain/notes` | domain | 1 | `core/brain/notes`, `core/brain/page-meta`, `core/brain/pending`, `core/brain/write-session`, `core/brain/templates` | note, write batch, inline markers, memory pages, the templates file | H |
| `core/sources` (new) | domain | 1 | `core/brain/ingest`, `core/brain/intake`, `core/brain/distill`, `core/brain/provenance`, `core/brain/research`, `core/brain/capture`, `core/brain/answer-quotes` | source cleanup and links | H |
| `core/brain/portability` | domain | 1 | `core/brain/portability` | export, tar reader and writer, pack stamp | |
| `core/brain/link-graph` | domain | 1 | `core/brain/link-graph` | backlinks | |
| `core/search` | domain | 1 | `core/search`, `core/bench`, `core/brain/gaps` | query, recall budget and telemetry, retrieval plan, near duplicates | H |
| `core/dream` (new) | domain | 2 | `core/brain/dream-owner`, `core/brain/dream-queue`, `core/brain/dream-replay`, `core/brain/dream-trigger` | the `dream*.ts` files of the pass | H |
| `core/topics` | domain | 1 | `core/topics` | none | |
| `core/commitments` (new) | domain | 1 | `core/brain/triggers` | obligations, pledges, commitment, intentions, recurrence, agenda | H |
| `core/board` | domain | 1 | `core/board` | none | |
| `core/pulse` | domain | 2 | `core/pulse` | none | |
| `core/view` | domain | 1 | `core/view` | none | |
| `core/surface` | domain | 1 | `core/surface` | skill and procedural memory files | |
| `core/upkeep` (new) | domain | 1 | `core/brain/hygiene`, `core/brain/health`, `core/brain/governance`, `core/brain/maintenance`, `core/brain/storage`, `core/repairs` | page lint and dedup, staleness, heal, watchdog, dead letters | H |
| `core/delivery` (new) | domain | 1 | `core/agent-context`, `core/brain/temporal`, `core/brain/render` | context packs, recall injection, compaction, pins, digests, briefs | H |
| `core/brain/doctor` | domain | 1 | `core/brain/doctor` | the doctor, diagnostics and status files of `src/core/brain` | H |
| `core/machine` (new) | host | 1 | `core/runtime`, `core/process` | machine configuration, platform directories, project manifests | H |
| `core/brain/sessions` | host | 1 | `core/brain/sessions`, `core/discipline` | session files, transcript export, import of host memory | H |
| `core/maintenance` | host | 1 | `core/maintenance` | the upgrade file | H |
| `core/project-history` (new) | host | 1 | `core/brain/git`, `core/brain/architect`, `core/partner` | none | H |
| `core/install` | host | 1 | `core/install`, `core/hygiene` | the doctor files of `src/core`, init, pre-tool hooks | H |
| `core/pages` (new) | host | 1 | no unit | none | H |
| `core/serving` (new) | host | 1 | no unit | none | H |
| `cli` | composition | 0 | `cli` | none | |
| `mcp` | composition | 0 | `mcp` | none | |
| `openclaw` | composition | 0 | `openclaw` | none | |

`check` on this list prints: 39 modules, 36 below composition, 24 hypotheses; 389 flat-root files, 324 in a named group and 65 not claimed; 6576 imports that follow the plan and 701 against it; 130 mutual pairs and no pair against the plan in both directions; 680 edges left out of both totals because a file at one end is in no module.

**Evidence, test and consequence for each hypothesis.** Counts are estimates printed by `paths`, `edges`, `into` and `check` on the starting list.

1. `core/text`. Joined: `core/text` and `core/brain/text`, which import nothing from each other; the join rests on subject and size. Test: read the exports of both; does either hold something that is not handling of text. Consequence: if so, that part goes to the module of its subject; if not, the row is settled.
2. `core/paths`. Joined: flat-root files only, of several subjects: paths, identities, time, validation, version and the two `types.ts`. Evidence: almost every module imports several of them. Test: for each file, is it a path, an identity or a clock, and does it import a domain or host module (`into` and `check` show 25 imports against the plan). Consequence: a file that is neither goes to the module that owns its subject; shared types are split by subject; if two unrelated groups of exports remain, the module is split in two. The portable configuration contract of Decision 7 is placed here only if it imports nothing but kernel modules and discovers nothing about the host; otherwise it is a kernel module of its own.
3. `core/store`. Joined: three more units. `core/vault-adapter` and `core/store` import each other (4 and 4). `core/reliability` imports `core/store` 6 times and nothing of it is imported back; it holds the lock and the audit that storage uses, and one file, the command bridge, that starts a process. `core/state` imports `core/store` 3 times and `core/store-migration` twice, and `core/store-migration` imports it 3 times. Test and consequence, per unit: the command bridge moves to `core/machine` before `core/store` is declared, in every case. `core/state` has two parts: the description of where state lies inside a vault (`machine-state.ts`, `surfaces.ts`), which is storage if its imports of domain modules can be cut, and the migration of that state (`migrate.ts`, `state-moves.ts`), which imports `core/search` and `core/brain/secrets` and goes to `core/store-migration`. If the layout part cannot lose its domain imports, the whole unit goes to `core/store-migration`. Of the 32 imports of `core/state` by portable modules, 31 follow the plan as it stands and 1 does not.
4. `core/brain/policy`. Joined: `permissions`, `trust`, `safety`, `core/vault-scope`, `core/write-binding`. Evidence: `core/brain/policy` and `core/vault-scope` import each other (2 and 1), as do `core/brain/policy` and `core/write-binding` (1 and 1). Test: `paths` between `core/brain/trust/` and the rule files of the flat root against `core/brain/trust/` and `core/brain/policy/`. Consequence: if `trust` exchanges more edges with the rules, it feeds `core/rules`; otherwise the row is settled.
5. `core/audit`. Joined: records of what happened: context receipts, the write ledger, attestations, which source wrote what, and the snapshot files. Test one: the snapshot files start a process to write an archive. Consequence: the archive is written in process with the tar writer of `core/brain/portability`, or the caller is given the finished archive; the part that starts a program goes to `core/machine`. In neither case does a portable module keep that file as it is. Test two: read how a snapshot is restored; does the product keep the state that the restore replaces. Consequence: if not, test 2 of Decision 6 holds and the snapshot files become a tier 2 module of their own. Test three: does the remaining door export two unrelated groups (receipts and meters; ledger and attestations). Consequence: if so, two modules. The latency meter of the protocol routes is left unclaimed here; it belongs with `core/serving`.
6. `core/store-migration`. Placed low in the domain layer. Evidence: `core/store` imports it 12 times, against the plan; `core/pulse` imports its liveness and process-identity files. Placing it directly below `core/brain/doctor` instead changes the total from 701 to 699. Test: can the record of whether a store has been switched, and the reading of recorded liveness, move into `core/store` without any look at running processes. Consequence: if so, the module moves above the domain modules it migrates. If not, it stays, and the 12 imports are cut another way. The part that inspects running processes goes to `core/machine` in every case.
7. `core/decision-model`. Placed below `core/claims` and below `core/search`. Evidence: it imports `core/claims` 6 times, all from two files, the label use and the pair verdict; `core/claims` imports it 12 times. It imports `core/search` 8 times: 5 are `search/embeddings/http-util.ts`, 1 is `search/embeddings/provider-resolve.ts`, and 2 are flat-root recall files that the starting list gives to search. Test: do the two files that import claims hold uses of the model that belong to the subject of claims; do the two recall files belong to search. Consequence: a use of the model that belongs to one subject moves to that subject's module, which may import the decision model. If a file must stay and needs claims, the types it needs get a lower owner in the kernel only if they import no domain code; otherwise the order of the two modules is reconsidered with both counts.
8. `core/claims`. Joined: `truth` and `entities` (10 one way, 1 the other), and `decisions`. Test: `paths` between `core/brain/decisions/` and the other two. Consequence: if `decisions` exchanges no edge with them, it feeds the module with which it does.
9. `core/rules`. Joined: the preference and signal files of the flat root with `core/brain/lifecycle` and the durability gates. Evidence: `lifecycle` imports `truth` 4 times and is imported by it once. Test: does `lifecycle` import the preference and signal files more than it imports claims (`edges` of the two modules, by file). Consequence: otherwise it feeds `core/claims`.
10. `core/brain/notes`. Split from `core/sources`. Evidence: `core/brain/notes` and `core/brain/ingest` import nothing from each other. The unit `core/brain/templates` and the file `core/brain/templates.ts` have one owner, this module: the file is imported by `core/brain/portability` and `core/delivery`. Test: `edges` between `core/brain/notes` and `core/sources`. Consequence: if they import each other in both directions with more than a few edges, they are one module.
11. `core/sources`. Joined: what turns a document into pages. `research` fetches from the network; that alone does not make it kernel code. Test: does `research` reach the network only through `core/egress` (it imports it once). Consequence: a direct outbound call is replaced by one through `core/egress`; the unit stays here.
12. `core/search`. Joined: `core/bench` and `core/brain/gaps`. Evidence: both import search (10 and 6) and search imports neither. Test: is `core/bench` used at run time by anything but its own command. Consequence: if not, it is a candidate to leave `src/`; until then it stays here.
13. `core/dream`. Joined: four units, of which `dream-owner` and `dream-replay` import each other, and the `dream*.ts` files of the pass. Two parts are told apart: the queue, the ownership and the replay, which `core/topics` and `core/board` import (21 and 18 edges), and the running of a pass, which imports `core/board` 5 times, `core/topics` 5 times and `core/view` twice, against the plan. Test: can those 12 imports be inverted, so that the boards, topics and the view hand their steps to the pass and the pass imports none of them. Consequence: if so, one module. If not, the files that run a pass become a domain module of their own above `core/view`, and the queue stays here.
14. `core/commitments`. Named anew although one unit feeds it: its groups claim 12 flat-root files against 7 files of `core/brain/triggers`, and "triggers" does not name obligations and pledges. Placed below `core/board`, which imports the trigger store. Test: `edges` between `core/commitments` and `core/board`. Consequence: an import of the board by a trigger file is inverted; the unit is not moved above the board.
15. `core/upkeep`. Joined: memory hygiene, scheduled maintenance and content repairs. Evidence: `core/brain/hygiene` and `core/brain/maintenance` import nothing from each other. Test: would the door export three unrelated groups; does `core/brain/health` belong with `core/brain/doctor`, which imports it twice. Consequence: if three groups, two modules: hygiene (with `health`, `governance`) and maintenance (with `repairs`, `storage`).
16. `core/delivery`. Joined: the session-start context, briefs and the files that pack, inject and pin. Evidence: `core/agent-context` and `core/brain/temporal` import nothing from each other. Test: do briefs for a person and context for a session share a file. Consequence: if not, two modules.
17. `core/brain/doctor`. Kept as a domain module, without its installation checks: the doctor files of `src/core` go to `core/install`, `core/discipline` to `core/brain/sessions`, the repository path scan to `core/install`. Evidence: what remains imports host modules 16 times; planning the whole module as host would change the total from 701 to 685 and would exempt its checks of a vault from the context rules. Test: is each of the 16 a check of the installation or of the machine. Consequence: such a check moves to `core/install`; a check of a vault receives what it needs as context.
18. `core/machine`. Placed first among the host modules, so that every other host module may import it. It holds reading the configuration file, the environment and the platform directories, facts about the running host, the helper that starts programs, and it receives the command bridge. Evidence: its 7 imports of storage and domain modules all come from the configuration file; `core/runtime` imports `core/brain/sessions` once, against the plan. Test: does any of its files need a domain module other than for the types of the configuration. Consequence: such a file moves to the host module of its subject. The configuration schema, defaults and validation leave for a portable module (Decision 7).
19. `core/brain/sessions`. Host, because the conventions name import of transcripts from local disk as host. Evidence: it imports no file of the unit `core/store`, and 2 files that the planned module `core/store` claims (the sync lockfile and the state layout). `core/board` imports it 10 times and it imports the board 4 times. Test: can the board be given the facts about sessions it needs as context, with the types it uses owned by the board. Consequence: if so, the 10 imports go; a portable module does not import this one in any case. Parsers that take text and return records are a candidate for a portable part; this change does not decide that.
20. `core/maintenance`. Split from `core/machine`: update and self-repair of the installation. Evidence: it imports `core/store`, `core/store-migration`, `core/search` and `core/upkeep`, which the low-level facilities do not, and it imports `core/runtime` once. Portable modules import it 15 times, against the plan; 8 of those are the file that holds the command name. Test: what do portable modules import from it. Consequence: a constant such as the command name moves to a kernel module; a call is replaced by a result handed in.
21. `core/project-history`. Joined: reading a local git repository, the code structure scan, the code graph partner. Evidence: `architect` imports `git` once. Test: which of its files do portable modules import (`into` shows 13 imports against the plan, 12 of them from portable modules). Consequence: a helper that reads no repository moves to a kernel module; anything that does is given to the portable module as a result.
22. `core/install`. Takes the installation checks and the repository path scan. Test: do those checks import the installer. Consequence: if they import only `core/machine`, they move there.
23. `core/pages`. Fed by nothing today. It receives everything that makes a local page on the user's machine: the live web page of the pulse board with its shell, its watcher and its service unit, the HTML page of the task board with its paths and state, and the detection of a desktop. `core/view` keeps the Markdown pages written into the view folder of a vault and the reading of edits made there; the boards keep their folds and projections. Evidence: `core/view` imports three of those files (`pulse/snapshot.ts`, `board/html-paths.ts`, and `board/html-state.ts` dynamically), and `core/pulse` and `core/board` import them from their other files. Intended importers: `cli` and `mcp`. Test: after the files are listed, `paths` shows no import of them from `core/view`, `core/pulse` or `core/board`. Consequence: each remaining import is inverted before the module is declared. Its `intended` list is what those files import today.
24. `core/serving`. Fed by nothing today. `cli` imports `mcp` 33 times and `openclaw` once. 14 of the 34 target 8 files of `mcp/shared`; others target the protocol constants, the HTTP transport, the token source, the stdio transport and the drain. The module receives the shared host responsibilities: managing the serving process, its lock and control channel, and transport code that does not know the tools. Assembling the server, registering tools, the entry points and building contexts stay in the entry units; an import of a tool module by `cli` is feature logic that moves into the domain module it belongs to. Intended importers: `cli` and `mcp`. Its `intended` list comes from what the candidate files import below composition: `core/machine`, `core/paths`, `core/graph`, `core/brain/secrets`. Test: list every import of each candidate file, type-only ones included; a file that imports a file of `mcp` or `cli` would break Y2 under `src/core`. Consequence: such a file moves only after that import is inverted, and until then it stays in `mcp`.

### Decision 5. Directions

The document argues four pairs in prose and lists every mutual pair of planned modules in a table. All counts are estimates printed by `edges` on the starting list; the prose gives the kinds apart and the table gives their sum.

1. **The pulse board and the human view.** `core/view` imports `core/pulse` 14 times (13 value, 1 type-only): the pulse page, the decisions page and the renderer read the fold, the records, the listing and the constants of the board. `core/pulse` imports `core/view` 5 times (all value), from three files of the local page service. Direction: the view depends on the pulse board. The page service goes to `core/pages` (Decision 4, item 23), which may import both.
2. **The task board and the human view.** `core/view` imports `core/board` 11 times (7 value, 1 dynamic, 3 type-only). `core/board` imports `core/view` 9 times (all value), from the files that write the board into the vault and say where the view lives. Direction: the view depends on the board. The board states facts; where and how they are shown is the view's subject. The two imports of the board's HTML files by the view go when those files move to `core/pages`.
3. **Topics and the human view.** `core/view` imports `core/topics` 19 times (14 value, 5 type-only). `core/topics` imports `core/view` 12 times (all value): topic actions and planning call the page writer and read page paths. Direction: the view depends on topics. A topic write does not render; the caller that wants a page asks the view.
4. **Search and the decision model.** `core/search` imports `core/decision-model` 11 times (7 value, 4 type-only). `core/decision-model` imports `core/search` 8 times (7 value, 1 type-only): 6 are two helper files for outbound HTTP and provider selection, 2 are recall files of the flat root. Direction: search depends on the decision model. The helpers go to `core/egress` if, once moved, they import no domain code: today they import three files of search (types, a vector guard, a signature), which must become types that `core/egress` owns or be cut. If they cannot, the helpers go to `core/decision-model`, the lower of the two modules, which search may import. The two recall files are settled under Decision 4, item 7.

The three view pairs agree with each other: the view is the highest of the four modules, above topics, the task board and the pulse board, in that order.

**Entry units.** `cli` imports `mcp` 33 times and `openclaw` imports it once; `mcp` imports neither. A composition module never imports another one (Y1). What both need is planned in `core/serving` (Decision 4, item 24).

**Acceptance of the directions.** The dependency graph of the catalogue is acyclic: every `allow` and `intended` entry names an earlier module, and `check` fails otherwise.

**The tables and the paragraph.** A mutual pair is two planned modules that each import the other. When the plan permits one of the two directions the pair is a row of the first table, lower module first. When it permits neither, as for two entry units that import each other, the pair is a row of the second table and needs a disposition of its own in the text. An import against the plan with no import in the other direction is one-way and is summed by target module; with the starting list the largest sums are `core/machine` 130 and `mcp` 34. Two things are outside all of these numbers and are said so beside them: imports between units of one planned module, and the 680 estimated edges with an end in a flat-root file that no group claims, which the boundary check must tell apart from imports that comply.

### Decision 6. Tiers

**Tier 2 criterion.** A module is tier 2 when it owns a protocol for which at least one of three tests holds:

1. It decides how records written at the same time by several devices or processes are merged or ordered, or which of several devices may act, and a wrong outcome is stored and spreads to other devices.
2. It replaces or removes durable user data, and the earlier state can afterwards be rebuilt only from information that the module itself must write first and keep (a backup, an undo record, a tombstone). The order of those steps is the protocol.
3. It holds key material or decides who may read a secret.

The owner of such a protocol is tier 2 whatever its size. When the protocol is a small part of a module with another subject, the part is split out into a module of its own. The cap of eight does not overrule the criterion: if more than eight modules qualify, the boundaries are reconsidered, and if they stand, the cap is raised by a change of this decision.

**Tier 2 list.**

| Module | Test |
| --- | --- |
| `core/store` | 1: append, partitions, clocks and the sync layout |
| `core/pulse` | 1: the merge of the pulse board across devices |
| `core/dream` | 1: which device owns the pass, decided from records that several devices write |
| `core/store-migration` | 2: converts a legacy brain and removes it after its own backup |
| `core/rules` | 2: retires, merges and expires rules, keeping what it replaces |
| `core/brain/secrets` | 3: encrypted custody of credentials |

**Assessed and not made tier 2**, each named in the document with its reason:

1. Restoring a snapshot (`core/audit`): open. It replaces the brain directory; whether the product keeps the replaced state was not established. Decision 4, item 5, gives the test and the consequence.
2. The lease of scheduled maintenance (`core/upkeep`): a single conditional write in a database local to one vault on one machine; it orders no records across devices and replaces no user data. Tier 1, with mutual exclusion as a promise.
3. The lock and control channel of `core/serving`: between processes of one machine; nothing is stored that spreads. Tier 1.
4. The lock and atomic-write helpers (`core/fs`): primitives of one machine; they merge nothing. They are tier 1, not tier 0, because exclusive locking and atomic replacement are promises that storage relies on.
5. `core/board` and `core/topics`: their merge is the store's.
6. `core/brain/policy`: it decides who may write and holds no key; a wrong decision is corrected by the next read of the policy.
7. `core/egress`: it decides what may leave the machine and what is masked, and keeps no state between calls.

**Tier 1** is every other domain module, the kernel modules `core/fs`, `core/graph` and `core/egress`, and every host module.

**Tier 0**: `core/text`, `core/integrity`, `core/paths` and the three entry units.

### Decision 7. Portable and host, and what a portable module is given

1. `Portable` in the table follows from the layer. A module is planned as host when what it is for needs the user's own machine: it installs into agent hosts, reads the configuration and the environment of the machine, starts processes, reads a local git repository, reads transcripts from local disk, serves a local page or a protocol from a process.
2. **Prescription.** A portable module imports no host module. What it needs arrives in a context: a type that the module itself defines, with read-only fields, holding only the values that module needs, such as resolved settings, the roots of the vault and the store, and the identity. A clock is a field only where time is part of what the module promises. There is no general context shared by all modules.
3. **Effects.** A portable module is never given a general way to run a program and never a command bridge: choosing the program, its arguments, starting it and ending it stay in host modules and in the entry units (C3). Where a portable operation needs something from outside, it receives one of two things: the resolved result, or an interface named for the one subject it serves, such as "ask the configured judge this question", whose implementation lives in a host module.
4. **Who builds what.** The entry units create the contexts from the host modules and own the long-lived handles and registries (S1, S2). A portable module creates a handle only from a context it was given and whoever created it closes it.
5. **Configuration is split.** The configuration schema, its defaults and its validation live in a portable module, so that a portable module can type the settings it is given; that code imports nothing but kernel modules and discovers nothing about the host. The starting list plans it in `core/paths` under that condition (Decision 4, item 2). Reading the configuration file, the environment and the platform directories stays in `core/machine`.
6. **State inside a vault is portable.** The description of where state lies inside a vault is not host code (Decision 4, item 3).
7. **The three numbers.** Imports by portable modules, as `uses` prints them on the starting list: of the configuration file `core/config.ts`, 135, all against the plan; of the state inside a vault, `core/state/`, 32, of which 1 against the plan; of host facilities (`core/platform-dirs.ts`, `core/runtime/`, `core/process/`, `core/maintenance/`), 71, all against the plan. Items 2 to 5 remove the first and the third. The document states the three numbers as measured again, with these commands:
   - `uses C core/config.ts`
   - `uses C core/state/`
   - `uses C core/platform-dirs.ts core/runtime/ core/process/ core/maintenance/`
8. **Indicators of process use inside portable modules.** `residue` counts, per portable module and with the first-match ownership of the data file, each file once: files that mention `node:child_process`, `child_process` as a module name, `Bun.spawn` or `Bun.$`; files that mention `process.env`, `Bun.env`, `process.cwd()`, `process.chdir(`, `homedir(`, `process.exit(` or `process.argv`; and files that do either. These are named syntactic indicators found as text, an estimate and not the uses that C2 and C3 define: a mention in a comment counts, and forms such as a bracket access do not. "Host residue files" in the ranking is the third number. A portable module keeps its layer; before it is declared each such file either leaves it or loses that use.
9. Starting values for portable modules with at least one such file, as start, read, either: `core/text` 0, 1, 1; `core/paths` 0, 1, 1; `core/egress` 0, 1, 1; `core/store` 1, 8, 8; `core/brain/policy` 0, 4, 4; `core/brain/secrets` 2, 5, 5; `core/audit` 1, 3, 3; `core/store-migration` 1, 3, 3; `core/decision-model` 0, 4, 4; `core/claims` 0, 2, 2; `core/rules` 0, 3, 3; `core/brain/notes` 0, 1, 1; `core/sources` 0, 1, 1; `core/brain/link-graph` 0, 1, 1; `core/search` 0, 13, 13; `core/dream` 1, 8, 8; `core/board` 1, 4, 4; `core/pulse` 2, 4, 6; `core/view` 0, 1, 1; `core/upkeep` 1, 1, 1; `core/delivery` 0, 1, 1; `core/brain/doctor` 1, 2, 3. The other 7 portable modules have none.

### Decision 8. Where change happens

1. A file touch is one path under `src/` named by one commit. The touches are read from a fixed state of the history, the release tag `v2.6.4`, from a fixed instant in UTC, with renames not followed, so that a later merge, the hour and the time zone do not change them. Paths are separated by NUL bytes, so that no path is quoted. The output goes into a directory made for this purpose:

   ```sh
   WORK="$(mktemp -d)"
   git log -z --since=2026-09-14T00:00:00Z --no-merges --no-renames --name-only --pretty=format: v2.6.4 -- src > "$WORK/touches"
   ```

   This gives 5383 touches from 158 commits. A renamed file counts as a touch of its old path and a touch of its new one.
2. The other columns are estimates on the tree and the data file of the change that writes the document; the document states both snapshots: the tag for the touches, the date of the tree for the rest.
3. `churn C "$WORK/touches"` maps each path to its module, a path that no longer exists by its old place, and prints one line per row with seven fields, then the rank under which the 80 percent line falls, computed from the counts and not from the rounded shares. A window without touches prints every row with zero and says that there is no line.
4. Rows: every module of the data file, also one with no touches; the row `flat roots, not claimed` for flat-root paths that no pattern claims; the row `units that no longer exist`. The last two are always present, are ranked with the modules and are not modules. Rows are ordered by touches, then by the planned order.
5. Cells: `Imports against the plan` is the module's total from `check`, and `-` for the two rows that are not modules. `Host residue files` is the third number of Decision 7 item 8 for a portable module, and `-` for a host module, an entry unit and the two rows that are not modules.
6. The ranking table of the document is the block that `render` prints for it, unchanged.
7. **The priority rule.** The line is an order of priority, not a limit. Modules above the line come first. Whatever such a module needs comes with it, wherever it ranks: every module in its `allow` and `intended` lists, and theirs in turn, because declaration is bottom-up; and every module whose imports must change to break a cycle it is part of, to retire an `exceptions` entry, or to remove a host dependency from it. A module below the line that none of this reaches waits. The document states this rule in these terms and says nothing about who does the work.
8. Starting result, printed by `render` on the starting list:

| Rank | Module | Touches | Share | Running total | Imports against the plan | Host residue files |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `cli` | 609 | 11.3% | 11.3% | 33 | - |
| 2 | `mcp` | 605 | 11.2% | 22.6% | 0 | - |
| 3 | `core/search` | 514 | 9.5% | 32.1% | 26 | 13 |
| 4 | `core/store` | 431 | 8.0% | 40.1% | 89 | 8 |
| 5 | `core/pulse` | 240 | 4.5% | 44.6% | 23 | 6 |
| 6 | `core/brain/doctor` | 229 | 4.3% | 48.8% | 16 | 3 |
| 7 | `core/dream` | 199 | 3.7% | 52.5% | 43 | 8 |
| 8 | `core/store-migration` | 175 | 3.3% | 55.8% | 41 | 3 |
| 9 | `core/upkeep` | 166 | 3.1% | 58.9% | 15 | 1 |
| 10 | `core/claims` | 151 | 2.8% | 61.7% | 50 | 2 |
| 11 | `core/rules` | 144 | 2.7% | 64.3% | 55 | 3 |
| 12 | `core/view` | 144 | 2.7% | 67.0% | 7 | 1 |
| 13 | `core/brain/policy` | 138 | 2.6% | 69.6% | 37 | 4 |
| 14 | flat roots, not claimed | 136 | 2.5% | 72.1% | - | - |
| 15 | `core/sources` | 130 | 2.4% | 74.5% | 15 | 1 |
| 16 | `core/delivery` | 128 | 2.4% | 76.9% | 12 | 1 |
| 17 | `core/topics` | 127 | 2.4% | 79.2% | 20 | 0 |
| 18 | `core/install` | 127 | 2.4% | 81.6% | 3 | - |
| 19 | `core/brain/notes` | 125 | 2.3% | 83.9% | 32 | 1 |
| 20 | `core/audit` | 106 | 2.0% | 85.9% | 57 | 3 |
| 21 | `core/decision-model` | 95 | 1.8% | 87.7% | 25 | 4 |
| 22 | `core/brain/sessions` | 86 | 1.6% | 89.3% | 1 | - |
| 23 | `core/paths` | 83 | 1.5% | 90.8% | 25 | 1 |
| 24 | `core/board` | 77 | 1.4% | 92.2% | 31 | 4 |
| 25 | `core/commitments` | 52 | 1.0% | 93.2% | 4 | 0 |
| 26 | `core/maintenance` | 46 | 0.9% | 94.1% | 0 | - |
| 27 | `core/machine` | 45 | 0.8% | 94.9% | 1 | - |
| 28 | `core/brain/secrets` | 41 | 0.8% | 95.7% | 5 | 5 |
| 29 | `core/brain/portability` | 40 | 0.7% | 96.4% | 10 | 0 |
| 30 | `core/brain/link-graph` | 38 | 0.7% | 97.1% | 7 | 1 |
| 31 | `core/surface` | 37 | 0.7% | 97.8% | 3 | 0 |
| 32 | `core/fs` | 31 | 0.6% | 98.4% | 2 | 0 |
| 33 | `core/text` | 25 | 0.5% | 98.8% | 6 | 1 |
| 34 | `core/project-history` | 25 | 0.5% | 99.3% | 0 | - |
| 35 | `core/egress` | 22 | 0.4% | 99.7% | 1 | 1 |
| 36 | `core/graph` | 8 | 0.1% | 99.9% | 0 | 0 |
| 37 | `core/integrity` | 6 | 0.1% | 100.0% | 5 | 0 |
| 38 | `openclaw` | 1 | 0.0% | 100.0% | 1 | - |
| 39 | units that no longer exist | 1 | 0.0% | 100.0% | - | - |
| 40 | `core/pages` | 0 | 0.0% | 100.0% | 0 | - |
| 41 | `core/serving` | 0 | 0.0% | 100.0% | 0 | - |

   The line falls under rank 18.

### Decision 9. Acceptance

`AID` stands for `python3 -I "$O2B_CATALOGUE_AID"`, with the variable set to `openspec/changes/module-catalogue/measure.py`, and `C` for `docs/module-catalogue.json`. The items are of three kinds.

**Decided by a command.**

1. `AID check C` prints `RESULT pass`. That covers: the form of the file and of every entry; names that are unit roots or entry units; no module and no unit listed twice; entry units and existing roots owned by the module of their name; layer order; the three composition modules; between 20 and 38 modules below composition; between one and eight tier 2 modules; every existing unit in exactly one module and every named unit existing; every pattern claiming a file for its own module; every `allow` and `intended` entry earlier in the order and permitted by the layers, and no entry in both; an `intended` list and a hypothesis mark on every module that nothing feeds; `allow` of every row that is not declared equal to the scan, and layer, tier and `allow` of every declared row equal to its declaration.
2. `AID doc C docs/module-catalogue.md` prints `RESULT pass`: the section "Modules" holds one table that equals the data file in all six columns, and the first table of "Tiers" names exactly the tier 2 modules.
3. `grep -c '^## ' docs/module-catalogue.md` prints 11 and the headings are those of Decision 2 in order; `wc -l` gives at most 500; `grep -c "$(printf '\\041')" docs/module-catalogue.md` prints 0 (the octal code stands for the exclamation mark); `grep -c 'openspec/' docs/module-catalogue.md` prints 0.
4. `git diff --stat -- docs/module-conventions.md` shows two changed lines, and `git diff -- docs/module-conventions.md docs/README.md` shows only the edits of Decision 1 items 3 and 4.
5. The test selection `bun test tests/docs tests/scripts/ci-scope.test.ts --timeout 30000` passes with no failure, before the first edit and after the last. `bun run fmt:check` passes.
6. `git status --short` lists the four deliverables (`docs/module-catalogue.md`, `docs/module-catalogue.json`, `docs/README.md`, `docs/module-conventions.md`) and, beside them, only paths under `openspec/`. `find src -name module.json` prints nothing. `git diff --stat -- package.json` is empty, so the `files` list that keeps `docs/` out of the package is unchanged.
7. Every relative link added resolves to an existing file.

**Decided by regeneration.** The tables of mutual pairs, of pairs against the plan in both directions, of process use and of the ranking are not written by hand: they are the blocks that `AID render C "$WORK/touches"` prints. The check is that printing them again and comparing gives no difference:

8. `AID render C "$WORK/touches" > "$WORK/render.md"`, then `grep -v -x -F -f docs/module-catalogue.md "$WORK/render.md" | grep -c '^|'` prints 0: every table line of the output is a line of the document.
9. The rank of the 80 percent line and the number of touches in the document equal the last line of the `render` output. The three numbers of "Context and host effects" equal the output of the three `uses` commands. The numbers of flat-root files, of unclaimed files, the two totals, the sum of one-way imports by target and the number of edges left out equal the `check` output. These are compared by reading; each is one number beside one printed line.

**Needing judgement.** No command decides these; the summary states how each was assessed.

10. Whether each hypothesis item gives evidence that was measured, a test that was run, and the consequence that the outcome required.
11. Whether each change of the starting list follows the criteria of Decision 4, method item 5, and has a reason.
12. Whether the prose of the document states the prescription of Decision 7, the criterion of Decision 6 and the priority rule of Decision 8 without weakening them.
13. Whether each scenario of the spec delta can be answered from the two files alone.
14. Whether the document names no person, no host name, no detail of anyone's own machine, and nothing about how work is organised.

### Decision 10. What the catalogue does not contain

1. No planned module for a flat-root file that no pattern claims.
2. No list of import edges to cut; only counts per pair of modules.
3. No description of the boundary check, its commands or its baseline.
4. Nothing about who does the work or how work is organised.
5. No contract page for any module and no promise of any module.
6. No change of the conventions beyond the two links.
7. No claim that its numbers are the import edges or the uses that the conventions define.

### Decision 11. Changelog and version

No version bump and no `CHANGELOG.md` entry: nothing a user of the product can observe changes.

## Risks / Trade-offs

1. The aid is a scan by regular expression and stays one. It can match text inside a comment or a string, it sees no dynamic import whose argument is not a string literal, it takes `import("x").T` for type-only by its shape alone, and it does not follow re-exports. Its numbers are estimates and are named so in every place; the boundary check replaces them.
2. Patterns can claim a file that belongs elsewhere. The first matching module wins, the count of unclaimed files is reported, and a wrong claim is corrected when the file is relocated; the catalogue is a plan, not a record of ownership.
3. Two files that say the same thing can drift. One command compares the module table and the tier 2 table, regeneration covers four more tables, and the boundary check takes that over.
4. 36 modules below composition, under a ceiling of 38. Several hypotheses name a split as a consequence; two splits fit, a third does not. Method item 5 says what happens then: the change is not made and the summary names the rule that stands in the way, so that the ceiling is raised by a decision and not by drift.
5. The ranking reflects one window. A module with little recent change can still hold the most faults; the two extra columns and the priority rule exist for that.
6. `measure.py` and `starting-catalogue.json` live in this change's directory and are archived with it. They are aids of the specification, not product code, and no script, test or workflow refers to them. After the archive the path of the aid changes, which is why the document uses a variable for it.
7. Two modules are planned that nothing feeds today. Their `intended` lists state a plan that no command can compare with code until their files exist.
8. A declared row is compared with its declaration and not with the scan, so a declared module can drift from what the scan would estimate; that is the authority rule, and the boundary check holds the declaration to the code.

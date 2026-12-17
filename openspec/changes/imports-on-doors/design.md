# Design

## Context

This change is the integrator sweep that follows the cycle cuts: the planned modules form no import cycle beyond the storage exceptions, `bun run boundaries:cycles -- --json` prints no file cycle in any edge set, and the module-cycles guard holds its final form. Six modules are declared: the four kernel modules `core/fs`, `core/integrity`, `core/paths` and `core/text`, the storage module `core/store-engine` and the host module `core/brain/sessions`. The kernel-doors change backed its four doors with six shims and left every importer on its old path on purpose; its proposal states that migrating callers and retiring shims remain separate changes. This is that change.

The rules of `docs/module-conventions.md` bind the whole sweep: D1 and R4 (what may reach an inner file or a shim), D2 to D4 (the door keeps its form), D5 (test edges stay), D6 (load sets), B1 (the baseline only loses entries), G2 (what graduation counts) and R2 to R5 (the removal of a shim). The relocation tool of the `relocation-tool` capability provides the `rewrite` and `remove` steps. Nothing here changes a rule, a door inventory, a declaration, a catalogue row or a file path.

## What remains

### The measurement

Run this program at the repository root with dependencies installed. It prints one line per declared module with its bypass edges (imports from outside the module into a file other than its door, the forwarding edge of a shim left out), the distinct importing files, the same two counts for files the package ships, the D1 entries of the baseline that name the module, the files of its row outside its root, its `exceptions` entries and the shims that lie under its root or target its files. It then prints one line per shim with the planned owner of its target and its importers, shipped and all.

    bun -e '
    import { gateInputs } from "./scripts/boundaries/gate.ts";
    import { storeEntries } from "./scripts/boundaries/store.ts";
    import { doorOf } from "./scripts/boundaries/source-facts.ts";
    import { plannedModules } from "./scripts/boundaries/planned.ts";
    import { shippedPaths } from "./scripts/boundaries/levels.ts";
    const i = gateInputs(".", null), d = i.declared, { moduleOf: own } = plannedModules(i.graph, i.catalogue);
    if (i.graph.errors.length) throw Error(JSON.stringify(i.graph.errors));
    const shipped = shippedPaths("."), isShipped = p => p.startsWith("src/") || shipped.has(p);
    const edges = [...i.graph.edges, ...i.graph.importerEdges], root = n => "src/" + n + "/";
    const entries = storeEntries(i.store);
    const count = pred => { let n = 0; for (const e of edges) if (e.external === false && pred(e)) n++; return n; };
    console.log("module bypass-edges importing-files shipped-edges shipped-files D1-entries row-files-outside exceptions shims");
    for (const m of d.modules) {
      const r = root(m.name), inside = p => p.startsWith(r), door = doorOf(m.name);
      const bypass = e => inside(e.to) && (e.to === door) === false && inside(e.from) === false && (d.shims.get(e.from) === e.to) === false;
      const files = new Set(edges.filter(e => e.external === false && bypass(e)).map(e => e.from));
      const shippedFiles = [...files].filter(isShipped);
      const d1 = entries.filter(b => b.form === "edge" && b.rule === "D1" && b.external === false && inside(b.target) && (b.target === door) === false && inside(b.file) === false).length;
      const rowFiles = [...own].filter(([p, o]) => o === m.name && inside(p) === false).length;
      const exceptions = (m.fields?.exceptions ?? []).length;
      const shims = [...d.shims].filter(([p, t]) => inside(p) || inside(t)).length;
      console.log([m.name, count(bypass), files.size, count(e => bypass(e) && isShipped(e.from)), shippedFiles.length, d1, rowFiles, exceptions, shims].join(" "));
    }
    for (const [p, t] of [...d.shims].sort()) {
      const importers = edges.filter(e => e.external === false && e.to === p).map(e => e.from);
      console.log("shim", p, "owner", own.get(t), "importers", importers.length, "shipped", importers.filter(isShipped).length);
    }'

Two commands complete the picture: `bun run boundaries:report -- --json | jq -c '.modules, .baseline.entries'` gives the levels with the count of each unmet condition of G2, and `bun run boundaries:cycles -- --json | jq -c '{listed, unlisted, fileCycles: (.fileCycles | map_values(length)), moduleCycles: (.moduleCycles.all | length)}'` confirms that the sweep starts from a tree without a file cycle.

A third listing cuts the membership of a part. At the repository root it prints, one line per file that reaches an inner file of a kernel module or a shim, the file, whether the package ships it, and each target with its names:

    bun -e '
    import { readFileSync } from "node:fs";
    import { dirname, relative, resolve } from "node:path";
    import { gateInputs } from "./scripts/boundaries/gate.ts";
    import { doorOf } from "./scripts/boundaries/source-facts.ts";
    import { shippedPaths } from "./scripts/boundaries/levels.ts";
    const KERNEL = ["core/fs", "core/integrity", "core/paths", "core/text"];
    const i = gateInputs(".", null), shims = i.declared.shims, shipped = shippedPaths(".");
    const root = n => "src/" + n + "/", mod = p => KERNEL.find(m => p.startsWith(root(m)));
    const rows = new Map();
    for (const e of [...i.graph.edges, ...i.graph.importerEdges]) {
      if (e.external) continue;
      const shim = shims.has(e.to) && shims.has(e.from) === false;
      const inner = (mod(e.to) === undefined) === false && shims.has(e.to) === false && (e.to === doorOf(mod(e.to))) === false && (mod(e.from) === mod(e.to)) === false && shims.has(e.from) === false;
      if (shim === false && inner === false) continue;
      const names = [], text = readFileSync(e.from, "utf8");
      const re = /(import|export)\s+(type\s+)?([^"';]*?)\s*(from\s+)?["']([^"']+)["']/g; let m;
      while ((m = re.exec(text))) {
        if (m[4] && m[5].startsWith(".") && relative(".", resolve(dirname(e.from), m[5])) === e.to) {
          const braces = m[3].match(/\{([^}]*)\}/);
          for (const n of braces ? braces[1].split(",") : []) { const t = n.trim().split(/\s+as\s+/)[0].trim(); if (t) names.push(t); }
        }
      }
      if (rows.has(e.from) === false) rows.set(e.from, { s: e.from.startsWith("src/") || shipped.has(e.from), t: [] });
      rows.get(e.from).t.push((shim ? "shim " : "inner ") + e.to + " [" + [...new Set(names)].sort().join(",") + "]");
    }
    for (const [file, r] of [...rows].sort()) console.log(file, r.s ? "shipped" : "test", r.t.join(" ; "));'

### Figures

The programs ran on the tree this change is written against.

| Module | Layer | Bypass edges | Importing files | Shipped edges | Shipped files | Row files outside root | Exceptions | Shims |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `core/brain/sessions` | host | 107 | 58 | 19 | 7 | 37 | 34 | 0 |
| `core/fs` | kernel | 8 | 5 | 5 | 3 | 9 | 0 | 2 |
| `core/integrity` | kernel | 190 | 181 | 124 | 115 | 2 | 0 | 1 |
| `core/paths` | kernel | 0 | 0 | 0 | 0 | 18 | 0 | 2 |
| `core/store-engine` | storage | 0 | 0 | 0 | 0 | 138 | 2 | 0 |
| `core/text` | kernel | 2 | 2 | 1 | 1 | 18 | 0 | 1 |

The 307 bypass edges are 307 D1 entries. By target file: `src/core/integrity/digest.ts` 116 edges (80 shipped), `degradation.ts` 36 (24), `stamp.ts` 38 (20), `src/core/fs/git-discovery.ts` 4 (3), `src/core/fs/ignore.ts` 4 (2), `src/core/text/nearest-name.ts` 2 (1), and 107 into 16 files of `core/brain/sessions`. Every name the 130 shipped kernel edges take is exported by the door of its module; the three shipped edges whose names a door lacks all go from `src/core/brain/export-transcripts.ts` into sessions and stay, as Decision 1 states.

| Shim | Target owner | Importers | Shipped | Names taken | On the door |
| --- | --- | ---: | ---: | --- | --- |
| `src/core/brain/time.ts` | `core/paths` | 153 | 139 | `MS_PER_DAY`, `fileAgeMs`, `msToWholeDays`, `isoSecond`, `isoDate`, `compactRunStamp`, `relativeAge` | the first three; the four time names stay private by the kernel-doors inventory |
| `src/core/fs-stamp.ts` | `core/fs` | 27 | 15 | `RACY_WINDOW_MS`, `stampKey`, `stampOfStats`, `stampVouches`, `statSettled`, `timesSettled`, type `FileStamp` | all |
| `src/core/brain/content-hash.ts` | `core/integrity` | 21 | 7 | `computeContentHash`, `verifyContentHash` | all |
| `src/core/fs-identity.ts` | `core/fs` | 11 | 10 | `identityOfStats`, `pathIdentity`, `sameDevIno`, `sameIdentity` | all |
| `src/core/brain/note-path.ts` | `core/paths` | 12 | 12 | `resolveNotePath` | all |
| `src/core/brain/text/normalize.ts` | `core/text` | 3 | 2 | `normalizeForDedup` | all |
| 13 files under `src/mcp/` (`drain.ts`, `http.ts`, `stdio.ts`, `token-source.ts` and nine of `shared/`) | `core/serving` | 0 | 0 | none | not applicable |
| `src/core/brain/health/edit-history.ts` | `core/rules` | 0 | 0 | none | not applicable |

The 427 recorded edges into the kernel modules and their shims are 200 D1 entries (130 shipped, 70 from tests) and 227 R4 entries (185 from shipped files and 42 from tests: `time` 14, `fs-stamp` 12, `content-hash` 14, `fs-identity` 1, `normalize` 1). They reach 385 distinct files: 276 shipped files (two of them hooks, `hooks/answer-quote-check.ts` through the time shim and `hooks/lib/hygiene-digest-state.ts` through `digest.ts`) and 109 test files, 69 of which import an inner file and 42 a shim; two test files do both. The rewrite touches 318 files: the 276 shipped files and the 42 tests that import a shim. Of the 139 shipped importers of the time shim, 129 take only a default-clock name, 3 (`src/cli/brain/verbs/clusters.ts`, `src/core/brain/notes/write-record.ts`, `src/core/brain/temporal/weekly-brief.ts`) take a default-clock name and a constant, and 7 take only `MS_PER_DAY`, `msToWholeDays` or `fileAgeMs`; of its 14 test importers, 12 take a default-clock name and 2 only constants. A dry run of `rewrite` with the six-move plan confirms the split: it edits 9 files for the time shim and keeps the other 144 statements on the shim. The four default-clock names have 238 call sites in `src/` and `hooks/` outside `src/core/paths/`. One statement is a dynamic import, `await import("../../../src/core/fs-stamp.ts")` in `tests/core/store/verified-prefixes-mid-read.test.ts`; the tool keeps it on the shim.

The unmet conditions of G2 are: sessions 1 (37), 2 (34), 3 (19); `core/fs` 1 (9), 3 (5), 4 (2); `core/integrity` 1 (2), 3 (124), 4 (1); `core/paths` 1 (18), 4 (2); `core/store-engine` 1 (138), 2 (2); `core/text` 1 (18), 3 (1), 4 (1). The 36 exceptions are 34 of sessions (11 of them to files planned for a declared module, 2 to files planned into sessions itself, 21 to files of undeclared owners, none to a file without an owner) and 2 of `core/store-engine`, both to files planned into itself. No test mocks an inner file or a shim of the kernel modules by path, so no `mock.module` argument moves.

### What stays, and why

- The 19 shipped edges into `core/brain/sessions` from 7 files. The sessions change gives each a disposition: three files are planned into the module and their edges end when the row is claimed, one ends with a cut of the delivery module, three wait for a split of the session formats or an accepted load at a stated point. This sweep rewrites none of them and adds no name to the sessions door.
- The 70 test edges into inner files of the kernel modules (66 into `core/integrity`, 3 into `core/fs`, 1 into `core/text`) from 69 test files. Rule D5 keeps them working and does not rewrite them merely to conform, and G2 counts no test. No part rewrites them, the three test edges of part 6's inner files included.
- The 36 `exceptions` entries and the 222 row files outside their roots. Both end with the relocations that claim the files, which follow this sweep.
- `core/store-engine` has no bypass edge and no shim.
- The 14 dormant shims of two earlier relocations (13 of the serving relocation under `src/mcp/` and `src/core/brain/health/edit-history.ts`). Both changes still list them as inherited, and each removes them in its own cleanup; this sweep removes the six kernel shims only.

## Goals / Non-Goals

**Goals:**

- After the last part, no shipped file imports an inner file of `core/fs`, `core/integrity`, `core/paths` or `core/text`, and no file at all imports a shim of one of them: the program prints 0 shipped edges for the four modules and no shim line of a kernel module, and the `boundaries:report` output names no unmet condition 3 or 4 for them.
- Every rewrite is mechanical apart from the instant of a time call, and the suite, the surfaces, the stored bytes and the load traces prove that nothing observable changed.
- Each part lands on its own, leaves every gate green and needs no later part.

**Non-Goals:**

- Graduating a module: files of each row lie outside its root, so each module stays at the level declared.
- Rewriting test edges to inner files, widening a door, moving a file, changing a declaration or a catalogue row, or ending an exception.
- Changing the inventories of the doors, lowering the time helpers into a module of their own, or removing a dormant shim of another change.

## Decision 1. The sweep covers the four kernel doors

The work item is "rewrite importers to the kernel doors, remove shims". The kernel doors are `core/fs`, `core/integrity`, `core/paths` and `core/text`. Their bypasses and their six shims are rewritten and removed. The storage door needs nothing. The sessions door is not a kernel door, and its remaining importers carry dispositions of the sessions change that this sweep would falsify: a rewrite to its door would load 17 files of a host module at points that change names a cut list entry, and three of the importers will be inside the module once the row is claimed. Rejected alternative: rewriting the seven sessions importers here to finish every door at once. It contradicts the dispositions and widens a host door whose inventory is pinned.

## Decision 2. The rewrite by class of edge

| Class | Edges | Rewrite |
| --- | ---: | --- |
| A. A shipped file imports an inner file of a kernel module | 130 | The specifier of the statement becomes the relative path of the door, `src/<module>/index.ts`. The names, their binding and the form of the statement stay: a whole `import type` or `export type` statement stays one, a value import stays a value import, an `await import` stays at its call site, and a statement with an inline `type` modifier keeps it. Statements of one file that now name the same door join into one. No statement becomes a star re-export and no name is added to a door. |
| B. A file imports one of the five shims whose names are all on the door | 74 | `bun scripts/relocate.ts rewrite --plan <plan> --other <other> --json` does the rewrite, as the `relocation-tool` capability states: the statement targets the door when it uses only static named bindings the door forwards unchanged, values for values, and stays otherwise, listed as `kept on shim`. The dry run keeps exactly one statement, the dynamic import of `tests/core/store/verified-prefixes-mid-read.test.ts`; it is rewritten by hand as a dynamic import of the `core/fs` door. |
| C. A file imports the time shim | 153 (139 shipped, 14 tests) | `MS_PER_DAY`, `msToWholeDays` and `fileAgeMs` come from the paths door. The nine statements that take only constants are rewritten by `rewrite` with the time move in the plan; the other 144 statements take a default-clock name, are listed as `kept on shim`, and are rewritten by hand: the calls become the explicit operations of the door (Decision 3), then the statement names the door as well. |
| D. A test imports a shim | 42 | As rows B and C, for the shim statement only. A test is rewritten because `remove` refuses a shim that anything imports; its imports of inner files stay (row E). No test mocks these paths. |
| E. A test imports an inner file | 70 | Not rewritten (rule D5). |

Limits for every rewrite: no new import against the planned order (the four doors are kernel modules, which every layer may import), no new loading form, no new file, no new `export *`, no change to a `module.json`, and nothing in a rewritten file apart from the statements that name an inner file or a shim and, for class C, the expression of the instant. A file that both imports an inner file and a shim of the same module ends with one import of the door.

The plan for `rewrite` holds only the moves of the shims the part hands to the tool, derived in a temporary directory outside the checkout exactly as the kernel-doors design prints them (each move with its `until` text), with `openspec/changes/relocate-serving-and-migration/moves.json` passed as `--other`. `rewrite` has no path filter: with a move in the plan it rewrites every eligible statement of that shim in the tree and nothing of the other shims (the dry runs of the six single-move plans edit 21, 27, 11, 12 and 3 files, and 9 for time). That is what the membership rule of Decision 4 expects, because the earlier parts have already rewritten their members for every target they name. The tool writes nothing else: `rewrite` lists `bun run fmt` and the boundary commands afterwards.

## Decision 3. The instant of a time call is stated at the call site

The paths door exports `isoSecondAt`, `isoDateAt`, `compactRunStampAt` and `relativeAgeAt`, each taking `{ nowMs }`, and the kernel-doors capability keeps the default-clock names private: a caller that requests `isoSecond` from the door fails to type-check. So the 132 shipped files and 12 tests that take a default-clock name through the shim cannot be pointed at the door as they are. The rule:

1. `isoSecond()` becomes `isoSecondAt({ nowMs: new Date().getTime() })`, and likewise `isoDate()`, `compactRunStamp()` and `relativeAge(ts)`, which becomes `relativeAgeAt({ nowMs: new Date().getTime() }, ts)`. The legacy operation read the clock through `new Date()`; the rewrite keeps exactly that read, so a test that replaces `Date.now` alone, and not the `Date` constructor, sees the same value as before. This matters on this tree: 15 test files replace `Date.now` alone, `tests/core/search/rank-clock-determinism.test.ts` pins the exact set of `src/core` files that read `Date.now`, `tests/fixtures/hooks/quote-check-deadline-cut.ts` counts `Date.now` reads by file, and the tick-per-read clocks of `tests/cli/brain-hallways.test.ts`, `tests/cli/brain-dream-operator-surface.test.ts` and `tests/mcp/long-running-tools.test.ts` advance on each read. A rewrite to `Date.now()` would add reads that those tests see.
2. `isoSecond(d)` with a `Date` the caller holds becomes `isoSecondAt({ nowMs: d.getTime() })`, and `relativeAge(ts, d)` becomes `relativeAgeAt({ nowMs: d.getTime() }, ts)`. Where a file computes one `Date` for several stamps of one operation, every stamp takes the same `nowMs`, as before. A default written as an expression, `isoSecond(at ?? new Date())` in `src/core/brain/note.ts` and `src/cli/brain/verbs/capture.ts`, becomes `isoSecondAt({ nowMs: (at ?? new Date()).getTime() })`.
3. No helper that hides the instant is added, no default that reads the clock enters any signature, and the instant is not threaded through callers: the legacy signature already read the clock at the call site, so stating it there changes no order of reads and no value.

One failure differs for a caller that passes an invalid `Date`. Before, `isoSecond(d)` and `isoDate(d)` threw `RangeError` from `toISOString`, `compactRunStamp(d)` returned a stamp of `NaN` fields, and `relativeAge(ts, d)` returned `NaNy ago`. After, `d.getTime()` is `NaN`, and the door checks `nowMs` and throws `TypeError` for a value that is not a finite number. No call site inspects the class of the error a time call raises, and no test asserts the former outcome; the change accepts the `TypeError` and adds no guard.

`tests/core/brain.time.test.ts` asserts the default instant of the shim: its line `expect(isoSecond()).toMatch(...)` becomes `expect(isoSecondAt({ nowMs: new Date().getTime() })).toMatch(...)` with the same pattern, and its other calls pass the `Date` it holds, so they become `getTime()` forms. Its test that `isoSecond` is declared only in `core/paths/time.ts` still holds: no rewrite declares a function. `tests/core/brain/time.test.ts` takes only the three constants and is rewritten by the tool.

Rejected alternatives: exporting the default-clock names from the door (mechanical, but it undoes a decision of the kernel-doors capability and keeps the ambient clock inside the kernel module); `Date.now()` as the stated instant (a different read that the clock tests above observe); threading a clock parameter through the 132 files and their callers up to entry code (a behaviour-neutral but far wider change whose fan-out nobody has measured; the explicit-instant API stays available for a module that wants it when it is declared).

## Decision 4. Parts, order and acceptance

The parts run in sequence, each on the merged previous one, because they share the baseline. Every part runs the measurement at its start and records the membership it cuts. One rule decides the membership: a file is rewritten in the earliest part whose sets name a target it imports, and then for every kernel target it names, so no file is touched twice. A set that a part hands to the tool is every statement in the tree that targets its shim and is still eligible (Decision 2); a set rewritten by hand is cut by path order of the importing file, in code unit order, as the listing prints it. A test file enters a part only through a shim statement. The forecast counts the importing files and the baseline files under `boundaries/baseline/` that hold their D1 or R4 entries, measured on this tree; each part also changes the ticks of `tasks.md`, and `openclaw/index.js` where the bundle reaches a changed file (every part but part 3).

| Part | Sets | Importers | Baseline files | Forecast | End condition on its head |
| --- | --- | ---: | ---: | ---: | --- |
| 1 | By hand: `digest.ts`, the first 36 shipped importers in path order, `hooks/lib/hygiene-digest-state.ts` up to and including `src/core/brain/research/external-fetch.ts`; every shipped importer of `degradation.ts` (24) | 58 shipped (1 hook); 80 statements: 66 D1 (`digest` 37, `degradation` 24, `stamp` 5), 14 R4 (`time` 12, `content-hash` 1, `fs-stamp` 1) | 21 | 81 | `digest.ts` prints 43 shipped importers (79 with tests), `degradation.ts` 0 (12), `stamp.ts` 15 (33); the shipped edges of `core/integrity` read 58; the time shim 141 importers (127 shipped), `content-hash` 20 (6), `fs-stamp` 26 (14) |
| 2 | By hand: `digest.ts`, the other 44 shipped importers, from `src/core/brain/schema-integrity.ts` up to and including `src/mcp/brain/feedback-tool.ts`; every shipped importer of `stamp.ts` | 57 shipped; 63 statements: 58 D1 (`digest` 43, `stamp` 15), 5 R4 (`time` 4, `fs-stamp` 1) | 14 | 73 | `core/integrity` prints 0 shipped edges and keeps its 66 test edges; `digest.ts` 36, `degradation.ts` 12, `stamp.ts` 18 importers, all tests; the time shim 137 (123 shipped), `fs-stamp` 25 (13) |
| 3 | Tool plan: the `content-hash` and `time` moves. By hand: the first 36 shipped importers of the time shim still on it, `hooks/answer-quote-check.ts` up to and including `src/core/brain/doctor/attestation-check.ts` | 46 shipped (1 hook) and 16 tests; 66 statements, all R4 (`time` 45: the 36 of the slice, the 5 constant-only files outside it, 2 files pulled with `content-hash`, 2 tests; `content-hash` 20; `normalize` 1) | 9 | 72 | the time shim prints 92 importers (80 shipped); the `content-hash` shim 0; `normalize` 2 (1 shipped) |
| 4 | Tool plan: the `fs-stamp` move. By hand: the next 36 of that list, from `src/core/brain/doctor/recovery-point-liveness.ts` up to and including `src/core/brain/link-graph/bridge-discovery.ts` | 44 shipped and 12 tests; 61 statements, all R4 (`time` 34: 33 of the slice and 1 pulled with `fs-stamp`; `fs-stamp` 26; `fs-identity` 1; `note-path` 1) | 16 | 74 | the time shim prints 58 importers (46 shipped); the `fs-stamp` shim 0; `fs-identity` 10 (9 shipped); `note-path` 11 |
| 5 | By hand: the rest of that list, from `src/core/brain/link-graph/communities.ts` up to and including `src/mcp/frozen-refusal.ts` (51 files); the 12 test importers of the time shim that take a default-clock name | 46 shipped and 12 tests; 58 statements, all R4 (`time`) | 13 | 73 | the time shim prints 0 importers; the R4 entries left are 23: `fs-identity` 10, `note-path` 11, `normalize` 2 |
| 6 | Tool plan: the `fs-identity`, `note-path` and `normalize` moves. By hand: the shipped importers of `src/core/fs/git-discovery.ts` (3), `src/core/fs/ignore.ts` (2) and `src/core/text/nearest-name.ts` (1). Then the removal of the six kernel shims (Decision 5) | 25 shipped and 2 tests; 29 statements: 23 R4, 6 D1 | 12 | 49, with the 6 shims, `boundaries/recorded.txt`, `package-files.txt` and `openclaw/index.js` | the program prints 0 shipped edges for the four kernel modules and no shim line of a kernel module; `core/fs` keeps its 3 test edges, `core/integrity` 66, `core/text` 1; `jq .modules.shims` prints 14 |

Part 6 cannot reach 70 changed files. The rewrite has 318 files and 85 baseline files to divide; five parts of at least 70 each take at least 350 of the 422 changed files the six parts forecast together, and part 6 holds what is left after the time shim is gone: three small shims, six inner edges and the removal. Moving a further set to it would pull part 5 under the floor. The part is kept apart because the removal must not share a change with the rewrites it depends on, and it is stated at 49.

The counts of the start of each part, measured on the head of the previous one:

| At the start of | `digest` shipped | `degradation` shipped | `stamp` shipped | `time` all | `content-hash` all | `fs-stamp` all | `fs-identity` all | `note-path` all | `normalize` all | Shipped edges `integrity` / `fs` / `text` | R4 entries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| Part 1 | 80 | 24 | 20 | 153 | 21 | 27 | 11 | 12 | 3 | 124 / 5 / 1 | 227 |
| Part 2 | 43 | 0 | 15 | 141 | 20 | 26 | 11 | 12 | 3 | 58 / 5 / 1 | 213 |
| Part 3 | 0 | 0 | 0 | 137 | 20 | 25 | 11 | 12 | 3 | 0 / 5 / 1 | 208 |
| Part 4 | 0 | 0 | 0 | 92 | 0 | 25 | 10 | 11 | 2 | 0 / 5 / 1 | 142 |
| Part 5 | 0 | 0 | 0 | 58 | 0 | 0 | 10 | 11 | 2 | 0 / 5 / 1 | 81 |
| Part 6 | 0 | 0 | 0 | 0 | 0 | 0 | 10 | 11 | 2 | 0 / 5 / 1 | 23 |

Each part of the rewrite is accepted when all of these hold on its head:

1. The measurement program prints the end condition of its row, and no owner outside the sets of the part lost a shipped edge.
2. `bun run boundaries:update -- --base origin/main` then `bun run boundaries:check -- --base origin/main` pass, and a second update writes nothing. The update only loses D1 and R4 entries; `boundaries/recorded.txt` and `boundaries/cycle-cuts.jsonl` are unchanged until part 6.
3. `bun run boundaries:measure -- --save <dir> --base origin/main` on the base and `bun run boundaries:measure -- --compare <dir>` on the head print `findings 0` with no accept file: every file a load set gains is a file of a declared kernel module, which D6 admits. The negative control on a temporary worktree of the head adds one import of a file outside the kernel modules to a rewritten file, for example `src/core/search/pipeline/request.ts`: the comparison then prints that file and what it loads as added at each point that reaches it, with a finding of D6. A copy that points one rewritten import back at its inner file is checked by the gate instead (item 6).
4. `bun test tests/cli/entry-lazy.test.ts tests/contract/startup-smoke.test.ts` pass unchanged, and `bun test tests/contract --timeout 60000` passes with the original snapshots, golden data and upgrade expectations.
5. `bunx tsc --noEmit -p .` passes, in particular the kernel-doors tests that prove the default-clock names private (`tests/contract/kernel-doors.test.ts`).
6. On a temporary worktree of the head, one rewritten statement pointed back at its inner file makes `bun run boundaries:check -- --base origin/main` fail with a new breach of D1 or R4 that the update does not record.
7. The full diff holds only importing files, the baseline files that lost entries, `openclaw/index.js` and the ticks of `tasks.md`.

On a temporary worktree of the head of part 6, a new import in a source file of `src/core/integrity/digest.ts` or of `src/core/brain/time.ts` makes `bun run boundaries:check -- --base origin/main` fail with a new breach of D1 or R4 that the update does not record.

## Decision 5. The removal of the six kernel shims

Part 6 removes `src/core/brain/time.ts`, `src/core/brain/content-hash.ts`, `src/core/brain/note-path.ts`, `src/core/brain/text/normalize.ts`, `src/core/fs-stamp.ts` and `src/core/fs-identity.ts` with `bun scripts/relocate.ts remove --plan <plan> --json`, which deletes a shim only when no import edge targets it and otherwise refuses and names the importers. The plan is derived in a temporary directory outside the checkout and holds the six moves of the kernel-doors design, each with its `until` text unchanged. `--dry-run` first names exactly the six shims and refuses nothing; they qualify once parts 3 to 6 have rewritten their importers. The 14 dormant shims stay: `src/mcp/` and `src/core/brain/health/edit-history.ts` are not in the plan.

With the removal: `bun run boundaries:update -- --base origin/main` removes the 6 `shim` lines of `boundaries/recorded.txt`, the L4 entries of the five shims that lie directly under `src/core/` (`fs-identity.ts`, `fs-stamp.ts`, `brain/time.ts`, `brain/note-path.ts`, `brain/content-hash.ts`, by their baseline unit files) and the R4 entries that remained; `bun run scripts/pack-manifest.ts --write` removes the 6 paths of `package-files.txt`; `tests/core/architecture/dependency-direction.test.ts` lists the dormant shims among the doctor files and keeps its list, since `edit-history.ts` stays. Documents that record the history of a relocation keep their old paths: they are records, not references R5 names. On the head `bun run boundaries:report -- --json | jq '.modules'` prints 14 shims, 36 exceptions and 6 declared modules, each of the four kernel modules with conditions 3 and 4 met.

## Decision 6. Records and gates

The baseline only loses entries. A rewritten importer's D1 or R4 entry is gone once its edge is, and the update with the base removes it; no entry is added or edited by hand. The cut list is untouched: the sweep cuts no cycle edge, and the kernel doors are imports that follow the planned order. `bun run boundaries:catalogue`, `bun run catalog:check`, `bun run sync-plugin-mirrors:check` and `bun run scripts/sync-version.ts --check` are untouched by the change and run as gates.

## Decision 7. Evidence that behaviour is unchanged

No rewrite changes a value. The proof is the existing suite, run per part on the files it touches and once in full at the end: the surface snapshots (`tests/contract/cli-surface.test.ts`, `mcp-surface.test.ts`, the plugin surface), the start-up smoke, the golden store and the released stores, the lazy-load traces, the kernel door tests (`tests/contract/kernel-doors.test.ts`, `kernel-fs.test.ts`, `kernel-paths.test.ts`, `kernel-text-integrity.test.ts`) with their pinned inventories, and `tests/scripts` for the boundary and relocation tooling. The OpenClaw bundle reaches a changed file in every part but part 3, so section 7 of `tasks.md` rebuilds it in every part with the Bun release CI pins, in a clean install, and holds the rebuilt file to the one the part changed; its run-time reach is compared with the base: no new `node:child_process`, `bun:ffi` or `core/serving` path.

## Decisions recorded

1. The 70 test edges to inner files of the kernel modules stay under rule D5; no part rewrites them, the three that part 6's inner files receive included.
2. The 14 dormant shims are removed by the changes that created them; part 6 removes only the six kernel shims.
3. The heavier paths door at the hook is accepted under D6. The time helpers are not lowered into a module of their own first; section 7 records a cold-start time of the two hooks as evidence, not as a gate.

## Risks / Trade-offs

- [Heavier load at busy points] A file that took one helper from `time.ts` now loads the paths door, which brings its 27 files and the fs and text doors. On this tree the load set of `hooks/answer-quote-check.ts` has 271 files and gains about 52 kernel files; `src/cli/main.ts` (105 files) and `src/openclaw/index.ts` (101 files) gain the 6 further files of `core/integrity` where they reach a digest importer. D6 admits every one of them. Mitigation: the comparison of Decision 4 item 3 measures each part, the trace tests pin that no entry loads a verb or tool module earlier, and section 7 records the cold-start time of both hooks; a later cut may lower the time helpers if the load of a point matters, and that is work of its own.
- [A clock read moves] The rewrite keeps `new Date()` as the read of an ambient instant and `.getTime()` of a `Date` the caller holds, so no read moves. A hand rewrite that wrote `Date.now()` instead would be seen by the clock tests named in Decision 3. Mitigation: part 3 greps its diff for `Date.now()` before it runs the tests, and the tick-per-read tests fail on a stray read.
- [A kept statement] `rewrite` leaves a statement on the shim when it mixes a default-clock name with a constant, is a dynamic import, or takes a default-clock name alone. The dry run lists every kept statement and the part rewrites each by hand under Decision 3; the end condition of the part counts the shim's importers, so a forgotten one fails the part.
- [A file of a later slice is rewritten early] The tool rewrites every eligible statement of the shims in its plan, so a file of a later time slice that imports the `content-hash` or `fs-stamp` shim is rewritten in part 3 or 4 with all its targets. Mitigation: the membership rule of Decision 4 makes that the expected outcome, the counts of the start table already include it, and a file never goes back to a later part.
- [Overlap with open work] A branch that adds an importer of a kernel shim cannot merge after the part that rewrites it: the gate rejects a new R4 edge. Mitigation: the measurement at the start of each part lists open branches that name a kernel shim path, and the part takes their files first or waits.
- [The dormant shims outlive this change] Two open changes still list the 13 serving shims and `edit-history.ts`. Leaving them removes the clash with their `until` text and their cleanup steps; the cost is that the `boundaries:report` output keeps 14 shims after this sweep, none of a kernel module.

## Open Questions

None.

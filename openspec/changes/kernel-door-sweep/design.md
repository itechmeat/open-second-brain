# Design

## Context

The sweep starts after `decouple-store-and-diagnostics`, `relocate-serving-and-migration`, `decouple-storage-and-diagnostics`, `store-door` and `cut-remaining-cycles` have merged. Their archived designs describe the starting state. R2 to R5, D1, D4, D5 and B1 of `docs/module-conventions.md` apply, and `CLAUDE.md` puts each R3 step in its own pull request. Paths are relative to the repository root.

Figures marked as measured come from `main` of 2026-12-13, before those five changes. They show the size and the failure modes only. The commands of Decision 2 decide the actual lists on the merged base. Two reviews of this design were settled into this text; `review.md` records each finding and its disposition, and Decision 7 gives the reasons where the two reviews disagreed or the code argued against a stated fix.

## Goals and limits

For every path of the scope list (Decision 1), every import that its door can serve goes through the door. Every shim and forwarder of the scope list with no remaining importer is removed. Each one that stays is named in a live register with its reasons, a date and an end condition.

- Change no behaviour, no door, no declaration, no `allow` list and no `exceptions` entry. A name that a door withholds stays withheld. The only exports that go are drained forwarding paths and drained named re-exports of mixed forwarders, which no file imports any more.
- Migrate no call. Callers of the default-clock time functions and the legacy note-path signature keep their calls. Supplying a real instant or vault root belongs to the change that claims the caller's file.
- Act only on the scope list. The first preview of Part A writes it into `review.md`, and every later run of the command names its candidates with `--from`. Every other candidate of the preview is listed in `review.md` as out of scope with its reason, and nothing acts on it: the three conditional `src/cli/dispatch.ts` pairs of `decouple-storage-and-diagnostics`, the `exceptions` of `src/core/store-engine/module.json`, forwarding files that predate this work such as `src/core/brain/policy.ts`, the shared facts that `cut-remaining-cycles` Decision 2 placed behind kernel doors while the later file keeps its own exports, and shims of any later change. Re-exports into undeclared units, such as the JSON-RPC names that `src/mcp/protocol.ts` forwards from `src/core/serving/index.ts`, are no candidates at all.
- Leave test edges to inner files as recorded. D5 says they are not rewritten merely to conform.

## Decision 1. Paths in scope

| Class in `review.md` | Paths | Outcome |
| --- | --- | --- |
| `kernel-shim` | The six sources of the plan in Decision 2 of the archived `kernel-doors` design | Importers go to the door where it serves them. Each drained shim is removed. |
| `dormant-shim` | The sources of `moves.json` in the archived `relocate-serving-and-migration` change that still exist as shims on the merged base. `cut-remaining-cycles` removes `src/core/state/migrate.ts` and `src/core/brain/secrets/owner-acl.ts` in its own last pull request, so at most 16 of the 18 remain. Fourteen target undeclared units and are no candidates of the command; `src/core/brain/health/iso-time.ts` and `src/core/install/semver.ts` target `core/text`. | That change rewrote their importers. Remove each shim. |
| `store-forwarder` | The files that `store-door` Decision 5 made forwarders of the engine door: `src/core/store/hlc.ts`, `torn-line.ts`, and the error classes that `local-lock.ts`, `envelope.ts` and `safe-fs.ts` import from the door and export again | Importers of the forwarded names go to the door. A pure forwarder is removed when drained. A drained named re-export of a mixed file is deleted, and the file keeps its other exports. |
| `inner` | Every non-door file under `src/core/fs/`, `src/core/text/`, `src/core/integrity/` and `src/core/paths/` with an importer outside its module, which is a D1 entry | Importers outside `tests/` go to the door where it serves them. The files stay, and they have no register row: they are no forwarding paths. |

`cut-remaining-cycles` moves no file and leaves no shim, so it adds no class.

Measured: 72 files import the kernel shims in a form the doors can serve, 43 sources and 29 tests. 161 statements request names that the paths door withholds: `isoSecond` 120, `isoDate` 42, `resolveNotePath` 13, `compactRunStamp` 5 and `relativeAge` 4. Some statements request several of these names. They hold `src/core/brain/time.ts` and `src/core/brain/note-path.ts`. One destructured dynamic import of `src/core/fs-stamp.ts` is servable. Inner kernel files have 124 servable source importers and one hook importer. Four statements request withheld names, and 66 test files stay under D5. `src/core/store/hlc.ts` and `torn-line.ts` have 73 importers today: 45 sources, 27 tests and one hook. The union of files to edit is 261. The merged base adds the forwarders and door exports of `store-door` and `cut-remaining-cycles`, so the real count can only be higher.

## Decision 2. Enumeration on the merged base

1. `bun scripts/relocate.ts doors --dry-run --json` without filters lists every candidate of the tree with the fields of Decision 3. Task 2.2 turns it into these tables of `review.md`, one row each, first cell the class: the scope list (`kernel-shim`, `dormant-shim`, `store-forwarder`, `inner`, second cell the path), the out-of-scope list (`out-of-scope`, the path, the reason), the dated references (`dated`, the document, the path it names), and later the importer paths each part covered (`covered`, the path or prefix, the part) and the forwarders a run created (`created`, the path). This function prints the rows of the given classes, without the class:

        scope() {
          bun -e '
            const classes = new Set(process.argv.slice(1));
            const text = await Bun.file("openspec/changes/kernel-door-sweep/review.md").text();
            for (const line of text.split("\n")) {
              const cells = line.split("|").map((cell) => cell.trim().replaceAll("`", ""));
              if (classes.has(cells[1])) console.log(cells.slice(2, -1).join(" "));
            }' "$@"
        }

   Every run of the command after task 2.2 passes `$(scope kernel-shim store-forwarder inner | sed 's/^/--from /')`. Dormant shims are left out of `--from`: they have no importer, and most are no candidates.
2. The recorded edges must agree with the preview. Every R4 and D1 entry this program prints names an importer and target that the unfiltered preview lists as retargeted or kept:

        bun -e '
        for (const f of new Bun.Glob("boundaries/baseline/**/*.jsonl").scanSync("."))
          for (const l of (await Bun.file(f).text()).split("\n"))
            if (l) { const r = JSON.parse(l); if (r.rule === "R4" || r.rule === "D1") console.log(r.rule, r.file, r.target); }' | sort

3. Under R3, no open pull request may import a path that is to be removed. The check reads the import graph of the merge result, not text and not the head: a branch cut before a rewrite holds old imports in files it never touched, which its merge would not keep. `merge_imports <commit> <path>...` prints each given path that the merge of `origin/main` and the commit still imports in either graph list, and leaves the merge result in `$dir`. When the merge conflicts, it reads the head instead, which can only keep more paths.

        merge_imports() {
          local commit=$1 out tree
          shift
          if out=$(git merge-tree --write-tree --no-messages origin/main "$commit"); then tree=${out%%$'\n'*}
          else tree=$(git rev-parse "$commit^{tree}"); fi
          dir=$(mktemp -d "$work/merge.XXXXXX")
          git archive "$tree" | tar -x -C "$dir"
          bun -e '
            import { buildGraph } from "./scripts/boundaries/graph.ts";
            const [root, ...paths] = process.argv.slice(1);
            const graph = buildGraph(root);
            const edges = [...graph.edges, ...graph.importerEdges];
            for (const path of paths) if (edges.some((e) => e.external === false && e.to === path)) console.log(path);' "$dir" "$@"
        }
        gh pr list --state open --limit 500 --json number --jq '.[].number' | while read -r n; do
          git fetch --quiet origin "pull/$n/head" || { echo "#$n cannot be fetched" >&2; exit 1; }
          merge_imports FETCH_HEAD "$@" > "$work/kept-$n.txt"
          sed "s|^|#$n |" "$work/kept-$n.txt"
        done

   A drained named re-export of a mixed forwarder is checked by name: in the same loop, after `merge_imports`, `bun scripts/relocate.ts doors --root "$dir" --from <file> --dry-run --json` must give that name no importer; a refusal keeps the name. Each kept path or name stays under `open-change` with the pull request number. A pull request that cannot be fetched stops the check.

## Decision 3. The door rewrite

`rewrite` does not fit. For a declared target, it sends every statement the door cannot serve to the inner file, and it sends every test to the inner file. Measured: with the kernel plan, `rewrite` edits 226 files and sends 148 source statements to `src/core/paths/time.ts` and `note-path.ts`. The gate then reports 191 new D1 entries that it cannot record: 148 from sources, one from a hook and 42 from tests. So the tool gets a fifth command, which needs no plan:

    bun scripts/relocate.ts doors [--from <path>]... [--within <path>]... [--root <dir>] [--dry-run] [--json]

Candidates. The command fixes its candidates once, from the tree as it is before any edit, using the graph and the gate's shim validation:

- a validated shim whose target lies in a declared module;
- a non-door file of a declared module with an importer outside it;
- a file outside every declared module that forwards names from a declared door, in either of two forms: `export { name } from "<door>"`, or an import of `name` from the door and an `export { name }` of that binding, unshadowed and under the same name. A forwarder holding nothing else is pure; a forwarder with other statements is mixed.

A file that becomes a forwarder through the run, because a re-export from a shim now names the door, is reported under `createdForwarders`. It is a candidate of no run unless `--from` names it, so a second run edits nothing and the sweep never grows past its scope.

Filters. `--from` limits the run to statements whose old target is a named candidate; a statement whose old target is another candidate stays unchanged and is not reported as retargeted. If a named path is not a candidate, the run refuses with `not-candidate`, exits 1 and writes nothing. `--within` limits importers to a path or the directory below it, matched by whole path segments, so `--within src/core/brain` never selects `src/core/brain.ts`. Both options repeat.

Eligibility. An importer outside the target module, in either graph list, gets the door as a relative `.ts` specifier in the original quote style when every condition holds. Otherwise the statement stays, and the report gives the first reason that applies, in this order:

1. `test-inner`: the importer is a test and its target is an inner file, under D5.
2. `form`: the statement is not a static named import or re-export, and not `const { ... } = await import("...")` with a literal specifier destructured into plain names. Default, namespace, side-effect, other dynamic and type-query uses, a rest element and a computed key all count as `form`. Every destructured name is a value request.
3. `declaration`: the importer lies in a declared module, and the retarget would need a change of that module's declaration: the door's module is missing from its `allow`, an `exceptions` entry would lose its last importer, or the door's run-time reach would hold an entry of its `forbidExternal`. Rules M2, M3, Y1 and Y3 in `scripts/boundaries/allow.ts` make each of these a forbidden finding, and this change edits no declaration.
4. `boundary`: the new edge would be a direction fault of rule Y2, as `directionFaults` in `scripts/boundaries/directions.ts` defines it. The edge to a shim was exempt; the edge to a door in an entry unit is not.
5. `withheld`: the door does not forward a requested name under the same name as the binding the old path gives, with the requested kind. For a shim, that binding comes from the shim's target; for an inner file, from that file; for a forwarder, from the door under the name the forwarder exports, so an aliased forwarder export never matches. A value request needs a value export, a type request accepts either. The report names the missing names.
6. `load`: the retarget would change what loads beyond the door's own module. The files the door reaches by run-time edges and the old target does not must all lie in declared modules, and the external targets it adds must be among `node:fs`, `node:path` and `node:crypto`. For a mixed forwarder, the forwarder must hold no top-level statement with an effect, because the importer would stop loading it. A top-level statement has an effect unless it is an import or export declaration, an interface or type alias, a function declaration, a class without decorators, static blocks or static initializers, or a variable statement whose every initializer is absent, a literal, an identifier, an arrow function or a function expression.
7. `cycle`: a file of the target module reaches the importer over edges of any kind, type-only included, or the door's planned module reaches the importer's planned module over the edge set `all`, mapped as `bun run boundaries:cycles` maps files. Both are cycles that the gate reports or `cut-remaining-cycles` forbids.

A file of the target module that imports the module's own shim is retargeted to the shim's target by its direct relative path, which is what D4 asks, unless reason 3 applies: such an import of a shim outside the module needs an `exceptions` entry, which the retarget would leave without an importer. Statements are never split, merged or reordered, and two statements may name the same door.

Verification. Every edit is computed in memory, as `runCommand` already does for the other steps. The command rebuilds the graph from that result. If a retargeted edge reaches a non-door file of a declared module, it names the edge, exits 1 and writes nothing. `--dry-run` writes nothing.

Report. The JSON report holds `candidates` (path, kind, door, importer count, for a forwarder each forwarded name with its own importer count, the files of the reference set and of `native/` that name its whole path, and `drained`), `retargeted` (importer, line, old target, door), `kept` (importer, line, old target, reason, names), `mocks` (every `mock.module` argument that resolves to a candidate), `createdForwarders`, `followUps` and `refusals`. A candidate is drained when it is a shim or pure forwarder that no import edge targets, and a forwarded name is drained when no statement requests it. A reference does not make a candidate undrained; it is reported beside it, and Part E updates or records it. The follow-up list holds `bun run fmt`, and `bunx bun@1.4.4 run build:openclaw` when an OpenClaw-reachable file changed.

The code lives in a new `scripts/relocation/doors.ts`, with the guards in `scripts/relocation/door-guards.ts` when one file would pass 700 lines. It reuses `scripts/relocation/syntax.ts`, the door analysis in `scripts/relocation/steps.ts`, `validateShims` in `scripts/boundaries/shims.ts`, `directionFaults` in `scripts/boundaries/directions.ts`, the reference set in `scripts/relocation/references.ts` and the graph of `scripts/boundaries/graph.ts`. `move`, `rewrite`, `remove`, `check` and their reports stay unchanged.

The existing `remove` deletes shims and refuses a shim that something still imports. For dormant shims, pass a plan in `$work` that copies the archived `moves.json` with its `until` text and keeps the moves of the removal set. For drained kernel shims, pass a plan that copies the `kernel-doors` plan with its `until` text and keeps the drained moves. A forwarder is not a shim: delete a pure forwarder with `git rm`, and delete a drained named re-export by hand.

## Decision 4. What goes and what may stay

A path or name of the scope list goes when it is drained on the merged base before the part that removes it, when the check of Decision 2 item 3 keeps nothing, and once every live reference is updated under R5 or recorded as a dated measurement. Removal is the third R3 step: it lands in Part E, after every part that retargets an importer of a shim or forwarder has merged. Part E computes its removal set from a clean export of `origin/main`, never from its own working tree, and retargets no importer of a shim or forwarder, so no path it removes was drained inside it.

Otherwise the path stays as a named, dated exception. Each remaining importer is counted under the reason the preview gives its statement, so one row can carry several reasons:

| Reason | Condition | Ends when |
| --- | --- | --- |
| `withheld` | The importer requests a name that the door withholds under its specification. | Each importer counted under it stops requesting the withheld names, for example once the change that claims its file supplies the explicit instant or root through the door. |
| `form` | The importer uses a form that the command cannot serve, and a named import would change more than the statement. | The owner of that importer rewrites the use. |
| `declaration` | The retarget would need a change of the importer's declaration. | A change to that declaration lists the door's module or drops the exception, and a later sweep retargets the statement. |
| `boundary` | The new edge would be a direction fault of Y2. | The importer's unit is declared or the importer leaves the entry unit or `src/core`. |
| `load` | The door would load a file outside declared modules or a new external, or the forwarder has a top-level effect. | The door stops adding it, or the forwarder loses the effect. |
| `cycle` | Retargeting would close a cycle through the module. | The cycle is cut. |
| `open-change` | An open pull request's merge result imports the path or name. | That pull request merges or drops the import, and the next sweep removes the path. |

`test-inner` never keeps a register path: it applies to inner files, which have no row.

The register is the live file `docs/modules/forwarding-paths.md`, created in Part A and filled in Part E. It has one table, sorted by path, with the columns `Path`, `Kind` (`shim`, `forwarder` or `mixed forwarder`), `Reasons` (each reason with its importer count, sorted, such as `form 1, withheld 119`), `Importers` (both graph lists), `Details` (the withheld names, the unsupported forms, the pull request numbers), `Recorded` (the ISO date of the pull request that retains the path) and `Ends when`. Its domain is every shim and forwarder of the scope list that still exists at the end of Part E, and a mixed forwarder only while one of its forwarded names keeps an importer. The first line of each shim keeps its plan condition, which stays true.

`tests/core/architecture/forwarding-paths.test.ts` checks the register on every run, as the inventory test of `store-door` checks `docs/modules/core/store-remainder.md`: each row's path exists and is a candidate of the command's analysis, its kind matches, `Importers` equals the importer count of the tree, the reason counts add up to it and match the reasons the analysis gives, every reason is one of the table above, `Ends when` is not empty and `Recorded` is a date. The register file lies in the reference set, so a later change that removes a registered path finds its row and deletes it under R5. The other direction, a retained path without a row, needs the scope list, which only this change holds; the completeness program of Decision 6 checks it in Part E. After the archive the scope list is fixed and its paths can only go, so no row can go missing later.

## Decision 5. Records, catalogue and generated files

After each write, run `bun run fmt`, `bun run boundaries:update -- --base origin/main` and `bun run boundaries:check -- --base origin/main`. The update only removes lines: stale R4 and D1 entries, the `shim <path>` lines of removed shims, the L4 entries of removed flat-root shims and cuts that no longer hold. A second update leaves identical bytes. A retargeted import needs no record. A finding that asks for one marks a statement that was not eligible.

A removed flat-root shim can leave a group in `docs/module-catalogue.json` that claims no file. `src/core/brain/content-hash.ts` is one such case. Remove the group and its text from both catalogue forms. In `docs/modules/core/store-remainder.md`, remove the row of each deleted forwarder, and drop each deleted re-exported name from its `symbols-gone` row, together with the row when it names nothing else; the inventory test of `store-door` fails on a stale row and on a missing name. Regenerate `package-files.txt` with `bun run scripts/pack-manifest.ts --write`. When an OpenClaw-reachable file changed, regenerate `openclaw/index.js` with the CI-pinned build. Describe the new command and the register in the relocation paragraph of `CLAUDE.md`. Leave historical notes alone.

To find references to removed paths, run this program with the removed paths as arguments. It scans the reference set and `native/`, which the relocation tool does not scan but which names serving files, skips every pair that a `dated` row of `review.md` allows, prints each other hit and exits 1 when there is one. A dated row is allowed only for a measurement in `docs/module-catalogue.md`.

    bun -e '
    import { readdirSync } from "node:fs";
    import { listReferenceCandidates, namesWholePath } from "./scripts/relocation/references.ts";
    const review = await Bun.file("openspec/changes/kernel-door-sweep/review.md").text();
    const allowed = new Set(review.split("\n").map((l) => l.split("|").map((c) => c.trim().replaceAll("`", "")))
      .filter((c) => c[1] === "dated" && c[2] === "docs/module-catalogue.md").map((c) => `${c[2]} ${c[3]}`));
    const files = [...listReferenceCandidates("."), ...readdirSync("native", { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile()).map((d) => `${d.parentPath}/${d.name}`)];
    let live = 0;
    for (const path of process.argv.slice(1))
      for (const f of files) {
        const text = await Bun.file(f).text();
        const named = namesWholePath(text, path) || namesWholePath(text, path.slice("src/".length));
        if (named && allowed.has(`${f} ${path}`) === false) {
          console.log(f, path);
          live += 1;
        }
      }
    process.exit(live > 0 ? 1 : 0);' <removed paths>

## Decision 6. Acceptance

Each pull request runs the rows of its parts on its complete tree, in addition to the full gate in `tasks.md`. Construct each known violation on a temporary copy, never on tracked files. Two programs serve several rows.

The reach program lists what start-up loads statically from `src/cli/main.ts` and what the OpenClaw entry reaches by run-time edges. Task 0.3 saves its output for `origin/main` as `$work/reach-base.txt`; a part saves its own as `$work/reach.txt` and compares them with `comm -13`. Every added line must be a file of a declared module whose door a retargeted statement names, or one of `external node:fs`, `external node:path` and `external node:crypto`. Lines that disappear are forwarding paths no statement loads any more.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const from = new Map();
    for (const edge of buildGraph(".").edges) from.set(edge.from, [...(from.get(edge.from) ?? []), edge]);
    function reach(start, follows) {
      const seen = new Set([start]);
      const queue = [start];
      while (queue.length > 0) {
        for (const edge of from.get(queue.shift()) ?? []) {
          const line = edge.external ? `external ${edge.to}` : edge.to;
          if (follows(edge) === false || seen.has(line)) continue;
          seen.add(line);
          if (edge.external === false) queue.push(edge.to);
        }
      }
      return seen;
    }
    for (const line of reach("src/cli/main.ts", (edge) => edge.kinds.includes("value"))) console.log(`start-up ${line}`);
    for (const line of reach("src/openclaw/index.ts", (edge) => edge.kinds.some((kind) => kind === "value" || kind === "dynamic"))) console.log(`openclaw ${line}`);' | sort

The completeness program compares the register with the scope list. It reads an unfiltered preview and prints each path that is a candidate of the classes `kernel-shim` or `store-forwarder`, or an existing `dormant-shim`, without a register row, and each row without such a path, and exits 1 when it prints anything.

    bun scripts/relocate.ts doors --dry-run --json > "$work/final.json"
    bun -e '
    const review = await Bun.file("openspec/changes/kernel-door-sweep/review.md").text();
    const cells = review.split("\n").map((l) => l.split("|").map((c) => c.trim().replaceAll("`", "")));
    const scope = new Set(cells.filter((c) => c[1] === "kernel-shim" || c[1] === "store-forwarder").map((c) => c[2]));
    const report = await Bun.file(process.argv[1]).json();
    const expected = new Set(report.candidates.map((c) => c.path).filter((p) => scope.has(p)));
    for (const c of cells) if (c[1] === "dormant-shim" && (await Bun.file(c[2]).exists())) expected.add(c[2]);
    const register = await Bun.file("docs/modules/forwarding-paths.md").text();
    const rows = new Set(register.split("\n").filter((l) => l.startsWith("| `src/")).map((l) => l.split("|")[1].trim().replaceAll("`", "")));
    const wrong = [...expected].filter((p) => rows.has(p) === false).concat([...rows].filter((p) => expected.has(p) === false));
    for (const path of wrong.toSorted()) console.log(path);
    process.exit(wrong.length > 0 ? 1 : 0);' "$work/final.json"

| Parts | Command | Success | Known violation that must fail |
| --- | --- | --- | --- |
| All | The unfiltered preview, `bun scripts/relocate.ts doors --dry-run --json` | No statement to retarget whose old target is a scope candidate and whose importer lies under a `covered` row; in Part E, none at all. Every kept statement has one reason. Each out-of-scope candidate keeps the importer list it has in the preview of `origin/main`, and every candidate absent from that preview has a `created` row. | A CLI file that imports `stampVouches` from `src/core/fs/fs-stamp.ts` is listed for retargeting. |
| All | `bun run boundaries:check -- --base origin/main` after the update | `boundaries: ok`, exit 0. Nothing is added under `boundaries/` against the base. | An `isoSecond` importer pointed at `src/core/paths/time.ts` gives `new D1 ... no entry`, as measured. |
| E | `bun scripts/relocate.ts remove --plan "$plan" --dry-run --json`, for the dormant plan and the kernel plan | Exit 0, and the moves the report would remove equal the shims of the removal set. | The kernel plan with the move of `src/core/brain/time.ts` added under the same `until` text gives `still-imported` and exit 1. A plan with the `relocate-serving-and-migration` text would give `shim` instead, because `classify` compares the exact shim bytes. |
| E | `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `doc` | `RESULT pass`. | The group `core/brain/content-hash.ts` kept after its shim is gone gives `group claims no flat-root file`. |
| E | `bun test tests/contract/store-door` | All tests pass. | A forwarder deleted while its remainder row is kept fails as a stale path, and a deleted re-exported name kept in its row fails as a missing name. |
| All | `bunx tsc --noEmit -p .` | No error. | A value import of a name that the door exports only as a type. |
| All | `bun run scripts/cli-surface.ts --check`, `mcp-surface.ts --check`, `plugin-surface.ts --check`, `store-golden.ts --check`, `bun test tests/contract --timeout 60000` | Exit 0 with unchanged snapshots, fixtures, exclusions and released stores. | None specific to the sweep: this row is a regression guard. A wrong binding, the fault the sweep could make, is caught by the name identity of reason 5, its tests and the type check above. |
| All | `bun test tests/cli/entry-lazy.test.ts tests/cli/serving-load-trace.test.ts tests/openclaw`, the reach program against `$work/reach-base.txt`, and two builds of `bunx bun@1.4.4 run build:openclaw` | Tests pass, the reach comparison adds only what the program above allows, and the two builds are byte-identical and equal to the committed `openclaw/index.js`. | A static import of `src/core/serving/index.ts` added to `src/cli/main.ts` fails both load-trace tests. A named import of `src/core/store-engine/index.ts`, and separately an import of `node:child_process`, added to a file the OpenClaw entry reaches fails the reach comparison. |
| E | The reference program of Decision 5 with every path removed in Part E | No output, exit 0. | A document line that names a removed path, and a `dated` row for a file other than `docs/module-catalogue.md`, each give exit 1. |
| A, and any part that edits `scripts/relocation/` | `bun test tests/scripts/relocation-*.test.ts tests/scripts/boundaries-*.test.ts` | All tests pass. | On a temporary copy, disabling in turn the `test-inner`, `form`, `declaration`, `boundary`, `withheld`, `load` and `cycle` guards and the verification before writing in the command's code fails the matching case each time. |
| All | `bun test tests/core/architecture/forwarding-paths.test.ts` | All tests pass. | A row for a removed path, a row with a wrong importer count, a row with an unknown reason and a row without `Ends when` each fail. |
| E | The completeness program | No output, exit 0. | A retained path whose row is deleted is printed, exit 1. |
| E | The check of Decision 2 item 3 over the removal set | The kept paths and names equal the `open-change` rows of the register. | In a temporary clone, a commit that adds one import of a path of the removal set, fetched into the checkout and passed to `merge_imports`, keeps that path. |

## Decision 7. Settled review points

- The register lives in `docs/modules/forwarding-paths.md` with a permanent test, not only in `review.md`. `review.md` is archived with the change, and `scripts/relocation/references.ts` excludes `openspec/changes` from the reference set, so a register there is checked by nothing once the change ends, while the `forwarding-paths` capability outlives it. `store-door` already keeps its deferred inventory as a live document with a test. The acceptance program the other review asked for stays, as the completeness program, because only this change holds the scope list.
- Five parts, not six. A separate tool part of under 15 files would break the target of 70 to 90 files per pull request. R1 does not demand it: its list of mechanical changes describes the first R3 step (the moved file, the shim, R5 references, declarations, baseline and generated paths) and does not even contain importer rewrites, so it cannot govern a part of the second step. The command still lands before its output is trusted: its own tests and the behavioural controls of Decision 6 run before Part A writes, and Part A reviews the unfiltered preview first.
- All removals, dormant shims included, go to Part E. Removing dormant shims in Part A would be legal, but one removal set, one open-change run and one reference run are simpler, and the part then reaches its size.
- Part E may also retarget importers whose only candidates are inner kernel files. The review that asked for a removal part without rewrites wanted R3 to hold; inner files are never removed (Decision 1), and Part E takes its removal set from `origin/main` before any edit, so such a rewrite drains nothing that Part E removes. It retargets no importer of a shim or forwarder.
- A drained named re-export of a mixed forwarder is deleted rather than excluded from the register or kept under a `mixed` reason. The inventory of `store-door` gives these names the predicate `symbols-gone`, which expects the export to vanish, and the deletion leaves nothing to register. A forwarded name that keeps an importer gets a register row.
- An importer inside the target module that imports its own shim is retargeted to the shim's target only when no declaration changes. One review asked to retarget it always; `scripts/boundaries/allow.ts` reports an `exceptions` entry without an importer as a forbidden M2 finding, and such an import of a shim outside the module needs that entry, so the guard of reason 3 decides.
- The two new reasons are `declaration` and `boundary`, not one `undeclared`: M2, M3, Y1 and Y3 concern the importer's declaration, while Y2 is a direction rule that applies to undeclared importers.
- The effect test for mixed forwarders is new code. The review that proposed it named `codeFacts` as an existing test, but `CodeFacts` in `scripts/relocation/syntax.ts` reports only `testsMain` and `readsLocation`.
- The open-change check reads the graph of the merge result with `buildGraph`, not the command's preview. Fourteen of the dormant shims target undeclared units, which are no candidates of the command, so `doors --from` would refuse them.
- The surface and contract row is stated as a regression guard rather than given a contrived violation; the review allowed either.

## Delivery

Each pull request should change 70 to 90 files, and R3 keeps the rewrite and the removal of a path in different pull requests. That gives five pull requests, in this order, each with its own rows of Decision 6 and the gate. After each one, measure with `git diff --name-only origin/main | wc -l`. Forecasts include the baseline partitions an edit touches. Before Parts B, C and D, forecast from the preview on the merged base: if a part exceeds 90 files, move its last importer prefix to the next part, and if the importers left for Part E would take it past 90 files, add a part before Part E. Every importer of a shim or forwarder lands before Part E. This change stays active until Part E archives it.

| Part | Contents | Forecast files |
| --- | --- | --- |
| A | The `doors` command, its tests, the empty register and its test, the `CLAUDE.md` paragraph, and the scope tables in `review.md`. Importers under `tests/`, `hooks/`, `scripts/` and `plugins/` of every scope candidate. | About 75 |
| B | `src/` importers of the kernel shims and store forwarders, by importer prefix, with every servable statement of each file. | About 80 |
| C | The rest of those importers, then importers whose only candidates are inner kernel files, outside `src/core/brain/`. | About 80 |
| D | Further importers whose only candidates are inner kernel files, `src/core/brain/` included. | About 80 |
| E | Removal of every drained shim, pure forwarder and named re-export of the scope list, with records, catalogue groups, remainder rows and references; the register rows; the last importers whose only candidates are inner kernel files; the archive. | About 70 |

## Risks

- [A door loads files that the old path did not load] → Reason `load` keeps every statement whose door adds a file outside declared modules or a new external other than `node:fs`, `node:path` and `node:crypto`. Kernel doors reach only their own files and those built-ins; the store engine door reaches more, but each store forwarder already loads it, so retargeting its importers drops a file and adds none. The reach comparison, the load traces and the OpenClaw tests check the result.
- [A forwarder's own top-level code stops running for a retargeted importer] → Reason `load` keeps the importers of a mixed forwarder with an effect.
- [A mock of an old path stops intercepting] → The preview lists each such mock. Point it at the implementation file the door forwards, and show that the test fails without the mock. None existed when measured.
- [A published deep path or name disappears] → The package has no `exports` map, and no documented entry, manifest, hook or bundle names a removed path. The reference program and `bun run pack:check` prove this.
- [A branch still uses a removed path] → The merge-result check of Decision 2 item 3 and the reason `open-change`.
- [The register test reads the whole tree] → The test selection then runs it for every source change. If it takes more than 5000 milliseconds on a platform, the first pull request folds its CI run once, as `CLAUDE.md` describes.

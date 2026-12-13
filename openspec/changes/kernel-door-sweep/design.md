# Design

## Context

The sweep starts after `decouple-store-and-diagnostics`, `relocate-serving-and-migration`, `decouple-storage-and-diagnostics`, `store-door` and `cut-remaining-cycles` have merged. Their archived designs describe the starting state. R2 to R5, D1, D4, D5 and B1 of `docs/module-conventions.md` apply, and `CLAUDE.md` puts each R3 step in its own pull request. Paths are relative to the repository root.

Figures marked as measured come from `main` of 2026-12-13, before those five changes. They show the size and the failure modes only. The commands of Decision 2 decide the actual lists on the merged base.

## Goals and limits

Every import of a declared module that its door can serve goes through the door. Every forwarding path in scope with no remaining importer is removed. Each path that stays is named with a reason, a date and an end condition.

- Change no behaviour, exported name, door, declaration, `allow` list or `exceptions` entry. A name that a door withholds stays withheld.
- Migrate no call. Callers of the default-clock time functions and the legacy note-path signature keep their calls. Supplying a real instant or vault root belongs to the change that claims the caller's file.
- Leave out of scope and untouched: the three conditional `src/cli/dispatch.ts` pairs of `decouple-storage-and-diagnostics`, the `exceptions` of `src/core/store-engine/module.json`, re-exports into undeclared units such as the JSON-RPC names that `src/mcp/protocol.ts` forwards from `src/core/serving/index.ts`, forwarding files that predate this work such as `src/core/brain/policy.ts`, and shims of any later change. The preview lists them and nothing acts on them.
- Leave test edges to inner files as recorded. D5 says they are not rewritten merely to conform.

## Decision 1. Paths in scope

| Class | Paths | Outcome |
| --- | --- | --- |
| Kernel shims | The six sources of the plan in Decision 2 of the archived `kernel-doors` design | Importers go to the door where it serves them. Each drained shim is removed. |
| Serving and migration shims | The 18 sources of `moves.json` in the archived `relocate-serving-and-migration` change | That change rewrote their importers. Remove each shim. |
| Shims of `cut-remaining-cycles` | The sources of its archived move plan, if it has one | Retarget the importers, then remove each drained shim. |
| Store forwarders | Every file outside `src/core/store-engine/` with a named re-export from `src/core/store-engine/index.ts`. `store-door` plans this for `src/core/store/hlc.ts`, `torn-line.ts` and the error classes in `local-lock.ts`, `envelope.ts` and `safe-fs.ts`. | Importers of the forwarded names go to the door. A pure forwarder is removed when drained. Re-exports in a mixed file stay. |
| Inner kernel files | Every non-door file under `src/core/fs/`, `src/core/text/`, `src/core/integrity/` and `src/core/paths/` with an importer outside its module, which is a D1 entry | Importers outside `tests/` go to the door where it serves them. The files stay. |

Measured: 72 files import the kernel shims in a form the doors can serve, 43 sources and 29 tests. 161 statements request names that the paths door withholds: `isoSecond` 120, `isoDate` 42, `resolveNotePath` 13, `compactRunStamp` 5 and `relativeAge` 4. Some statements request several of these names. They hold `src/core/brain/time.ts` and `src/core/brain/note-path.ts`. One destructured dynamic import of `src/core/fs-stamp.ts` is servable. Inner kernel files have 124 servable source importers and one hook importer. Four statements request withheld names, and 66 test files stay under D5. `src/core/store/hlc.ts` and `torn-line.ts` have 73 importers today: 45 sources, 27 tests and one hook. The union of files to edit is 261.

## Decision 2. Enumeration on the merged base

1. `bun scripts/relocate.ts doors --dry-run --json` lists each candidate with its kind, door, importer count, literal references and whether it is removable. It also lists each statement it would retarget and each statement it keeps, with a reason.
2. The recorded edges must agree with the preview. Every R4 and D1 entry this program prints names an importer and target that the preview lists as retargeted or kept:

        bun -e '
        for (const f of new Bun.Glob("boundaries/baseline/**/*.jsonl").scanSync("."))
          for (const l of (await Bun.file(f).text()).split("\n"))
            if (l) { const r = JSON.parse(l); if (r.rule === "R4" || r.rule === "D1") console.log(r.rule, r.file, r.target); }' | sort

3. Under R3, no open pull request may import a path that is to be removed. Set `names` to an alternation of the basenames of those paths. A hit whose specifier resolves to one of them keeps that path under Decision 4.

        gh pr list --state open --limit 500 --json number --jq '.[].number' | while read -r n; do
          git fetch --quiet origin "pull/$n/head" &&
            git grep -n -E "$names" FETCH_HEAD -- src tests scripts hooks plugins | sed "s|^|#$n |"
        done

## Decision 3. The door rewrite

`rewrite` does not fit. For a declared target, it sends every statement the door cannot serve to the inner file, and it sends every test to the inner file. Measured: with the kernel plan, `rewrite` edits 226 files and sends 148 source statements to `src/core/paths/time.ts` and `note-path.ts`. The gate then reports 191 new D1 entries that it cannot record: 148 from sources, one from a hook and 42 from tests. So the tool gets a fifth command, which needs no plan:

    bun scripts/relocate.ts doors [--from <path>]... [--within <prefix>]... [--root <dir>] [--dry-run] [--json]

The command takes candidates from the graph and the gate's shim validation:

- a validated shim whose target lies in a declared module;
- a non-door file of a declared module with an importer outside it;
- a file outside every declared module that re-exports names from a declared door.

`--from` limits the candidates. If a named path is not a candidate, the run refuses with `not-candidate`, exits 1 and writes nothing. `--within` limits importers by path prefix. Both options repeat. An importer outside the module, in either graph list, gets the door as a relative `.ts` specifier in the original quote style when all of these hold:

1. The statement is a static named import or re-export, or `const { ... } = await import("...")` with a literal specifier destructured into names.
2. The door forwards every requested name as the binding the old path gives. For a shim, that binding comes from the shim's target. For an inner file, it comes from that file. For a forwarder, it is the name the forwarder re-exports from the door. A value request needs a value export. A type request accepts either.
3. The importer is not a test whose target is an inner file, under D5. No file of the target module reaches it by run-time edges, so the rewrite cannot close a cycle.

Other statements stay and the report gives one reason: `withheld` with the missing names, `form` for a default, namespace, side-effect, other dynamic or type-query use, `test-inner` or `cycle`. Importers inside the module are not touched, under D4. Statements are never split, merged or reordered, and two statements may name the same door. After writing, the command rebuilds the graph. It exits 1 if a retargeted edge reaches a non-door file of a declared module. `--dry-run` writes nothing, and a second real run edits nothing. The report lists every `mock.module` argument that resolves to a candidate. Its follow-up list contains `bun run fmt`, and also `bunx bun@1.4.4 run build:openclaw` when an OpenClaw-reachable file changed.

The code lives in a new `scripts/relocation/doors.ts` of fewer than 700 lines. It reuses `scripts/relocation/syntax.ts`, the door analysis in `scripts/relocation/steps.ts`, `validateShims` in `scripts/boundaries/shims.ts` and the reference set in `scripts/relocation/references.ts`. It prints its own report shape. `move`, `rewrite`, `remove`, `check` and their reports stay unchanged.

The existing `remove` deletes shims and refuses a shim that something still imports. For dormant shims, pass the archived `moves.json` as `--plan`. For drained kernel shims, pass a plan in a temporary directory. That plan copies the `kernel-doors` plan with its `until` text and keeps only the drained moves. A pure store forwarder is not a shim. Delete it with `git rm` when the preview reports it removable.

## Decision 4. What goes and what may stay

A forwarding path goes when the preview reports it removable and the command in Decision 2 item 3 finds no hit. Removable means no importer in either graph list and no whole-path reference in the reference set. Removal is the third R3 step. It lands in a later pull request than the rewrite that drained the path.

Otherwise the path stays as a named, dated exception, for one of these reasons only:

| Reason | Condition | Ends when |
| --- | --- | --- |
| `withheld` | Every remaining importer requests a name that the door withholds under its specification. | The change that claims each importer supplies the explicit instant or root through the door. |
| `form` | An importer uses a form that the command cannot serve, and a named import would change more than the statement. | The owner of that importer rewrites the use. |
| `cycle` | Retargeting the last importer would close a cycle through the module. | The cycle is cut. |
| `open-change` | An open pull request imports the path. | That pull request merges or drops the import, and the next sweep removes the path. |

The register is a table in this change's `review.md`, repeated in the description of the last pull request. Its columns are `Path`, `Kind`, `Reason`, `Importers`, `Recorded` and `Ends when`. It has one row per retained path, sorted by path. `Importers` counts both graph lists. `Recorded` is the ISO date of the pull request that retains the path. The first line of each shim keeps its plan condition, which stays true.

## Decision 5. Records, catalogue and generated files

After each write, run `bun run fmt`, `bun run boundaries:update -- --base origin/main` and `bun run boundaries:check -- --base origin/main`. The update only removes lines: stale R4 and D1 entries, the `shim <path>` lines of removed shims, the L4 entries of removed flat-root shims and cuts that no longer hold. A second update leaves identical bytes. A retargeted import needs no record. A finding that asks for one marks a statement that was not eligible.

A removed flat-root shim can leave a group in `docs/module-catalogue.json` that claims no file. `src/core/brain/content-hash.ts` is one such case. Remove the group and its text from both catalogue forms. Remove the rows of deleted forwarders from `docs/modules/core/store-remainder.md`. Regenerate `package-files.txt` with `bun run scripts/pack-manifest.ts --write`. When an OpenClaw-reachable file changed, regenerate `openclaw/index.js` with the CI-pinned build. Describe the new command in the relocation paragraph of `CLAUDE.md`. Leave historical notes alone.

To find references to removed paths, run this program with the removed paths as arguments. It prints nothing when no live reference remains. A dated measurement in `docs/module-catalogue.md` may stay, and `review.md` lists it.

    bun -e '
    import { listReferenceCandidates, namesWholePath } from "./scripts/relocation/references.ts";
    const gone = process.argv.slice(1).flatMap((p) => [p, p.slice("src/".length)]);
    for (const f of listReferenceCandidates(".")) {
      const text = await Bun.file(f).text();
      for (const p of gone) if (namesWholePath(text, p)) console.log(f, p);
    }' <removed paths>

## Decision 6. Acceptance

Each pull request runs these checks on its complete tree, in addition to the full gate in `tasks.md`. Construct each known violation on a temporary copy, never on tracked files.

| Command | Success | Known violation that must fail |
| --- | --- | --- |
| `bun scripts/relocate.ts doors --dry-run --json` | No statement to retarget under the prefixes done so far, and none in the whole tree at the end. Every kept statement has a reason. At the end, no in-scope candidate is removable. | A CLI file that imports `stampVouches` from `src/core/fs/fs-stamp.ts` is listed for retargeting. |
| `bun run boundaries:check -- --base origin/main` after the update | `boundaries: ok`, exit 0. Nothing is added under `boundaries/` against the base. | An `isoSecond` importer pointed at `src/core/paths/time.ts` gives `new D1 ... no entry`, as measured. |
| `bun scripts/relocate.ts remove --plan "$plan" --dry-run --json` | Exit 0, with every planned shim removable. | A plan that includes `src/core/brain/time.ts` gives `still-imported` and exit 1. |
| `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `doc` | `RESULT pass`. | The group `core/brain/content-hash.ts` kept after its shim is gone gives `group claims no flat-root file`. |
| `bun test tests/contract/store-door` | All tests pass. | A forwarder deleted while its remainder row is kept fails as a stale path. |
| `bunx tsc --noEmit -p .` | No error. | A value import of a name that the door exports only as a type. |
| `bun run scripts/cli-surface.ts --check`, `mcp-surface.ts --check`, `plugin-surface.ts --check`, `store-golden.ts --check`, `bun test tests/contract --timeout 60000` | Exit 0 with unchanged snapshots, fixtures, exclusions and released stores. | The existing negative controls of these suites. |
| `bun test tests/cli/entry-lazy.test.ts tests/cli/serving-load-trace.test.ts tests/openclaw` and two bundle builds | Tests pass and the two builds are byte-identical. The OpenClaw reach and bundle hold no `core/serving` file and no `bun:ffi`. `node:child_process` appears only through the callers the merged base lists. | The built-in positive controls of the load traces. |
| The reference program of Decision 5 | No live reference. | A document line that names a removed path. |
| `bun test tests/scripts/relocation-*.test.ts tests/scripts/boundaries-*.test.ts` | All tests pass. | Each new `doors` case fails before the command exists. |

## Delivery

Each pull request should change 70 to 90 files, and R3 keeps the rewrite and the removal of a path in different pull requests. That gives four pull requests, in this order. Each one passes Decision 6 and the gate on its own. After each one, measure with `git diff --name-only origin/main | wc -l`. If a part exceeds 90 files, move its last importer prefix to the next part. This change stays active until Part D archives it.

| Part | Contents | Measured files |
| --- | --- | --- |
| A | The `doors` command, its tests and the `CLAUDE.md` paragraph. Removal of the dormant shims. Importers under `tests/`, `hooks/`, `scripts/` and `plugins/`. | About 88 |
| B | `src/` importers of the kernel shims and store forwarders, with every servable statement of each file. Move the importers under `src/core/store/` to C if B exceeds 90 files. | About 87 plus about 20 partitions |
| C | The rest of B, and `src/` importers outside `src/core/brain/` whose only candidates are inner kernel files. | About 85 |
| D | The importers of that kind under `src/core/brain/`. Removal of drained kernel shims and pure forwarders, the catalogue groups, remainder rows, register and archive. | About 90 |

## Risks

- [A door loads files that the old path did not load] → Kernel doors import nothing outside their modules and have no top-level effects. The load traces, the start-up smoke test and the OpenClaw reach check catch any change.
- [A mock of an old path stops intercepting] → The preview lists each such mock. Point it at the implementation file the door forwards, and show that the test fails without the mock. None existed when measured.
- [A published deep path disappears] → The package has no `exports` map, and no documented entry, manifest, hook or bundle names a removed path. The reference program and `bun run pack:check` prove this.
- [A branch still uses a removed path] → The command in Decision 2 item 3 and the reason `open-change`.

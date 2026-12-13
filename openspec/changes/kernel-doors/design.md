# Design

## Context

The unit of enforcement is the directory in L3 of `docs/module-conventions.md`.
The groups and feeding units in `docs/module-catalogue.json` describe future ownership.
A file at a flat root remains outside every declaration even when its group names a declared module.
The spec delta is the single export list. All paths below are relative to the repository root.

## Goals and limits

Provide usable dependencies for storage and feature code while preserving every existing call.
Leave the public product, package layout rules, verification tools and compatibility records alone.
Keep the change small enough to audit from the original import graph, even though adding the first per-unit records touches many files.

## Decision 1. Declare closed roots

Add `index.ts` and `module.json` at each root in the export list.
All declarations have layer `kernel` and `allow: []`. Omit `exceptions` and `forbidExternal`.
The tier is 1 for `core/fs` and 0 for the other three.
No edge of any kind leaves one of these roots for another source unit.
In particular no door depends on an undeclared file, directly or through a shim.

| Root under `src/core/` | Existing files staying inside | Reason for the limit |
| --- | --- | --- |
| `fs` | `ignore.ts`, `git-discovery.ts` | The observation helpers can join discovery without bringing in writers. `fs-atomic.ts` uses the process id, `fs-lock.ts` remembers locks, `lock-wait-allowance.ts` has a shared budget and `path-safety.ts` depends on paths. Locking and replacement promises wait for those operations. |
| `text` | `nearest-name.ts` | The other text unit remains outside. Its Markdown resolver reads configuration and the environment. `brain/tag-syntax.ts` imports the vault implementation. |
| `integrity` | `digest.ts`, `stamp.ts`, `degradation.ts` | Content hashing is independent. `brain/dedup-hash.ts` also builds an index from storage and notes. |
| `paths` | new root | `brain/paths.ts` builds more than paths, including storage layout. `brain/vault-identity.ts` retains pins. The mixed `types.ts` files, project discovery, configuration and the mutable origin channel stay outside. |

The other kernel rows have **no door or declaration in this change**.
`core/graph/mcp-config.ts` takes `EXCLUDED_DIRS` from `core/vault.ts`, which imports graph code.
That dependency and the shared frontmatter types need lower owners before declaration.
`core/egress/consent-stamp.ts` falls back to the environment and `guard.ts` depends on redaction and secret handling outside the unit.
Consent must first arrive as explicit input and the necessary primitives must have portable owners.
Hiding these files behind a selective index would still subject them to the whole declaration.
Unlisted files stay at their existing paths. There is no claim that all kernel work or storage prerequisites are complete.

## Decision 2. One mechanical move plan

Use this JSON as a temporary plan outside the checkout. Keep both file observations together.
Their relative import keeps its spelling and resolves to the relocated sibling.
The other moved files have no source dependencies. None has a default export.
The unchanged basenames also keep bare filename references meaningful.

    {
      "until": "all imports of this path have been migrated and no open change uses it",
      "moves": [
        { "from": "src/core/fs-identity.ts", "to": "src/core/fs/fs-identity.ts" },
        { "from": "src/core/fs-stamp.ts", "to": "src/core/fs/fs-stamp.ts" },
        { "from": "src/core/brain/text/normalize.ts", "to": "src/core/text/normalize.ts" },
        { "from": "src/core/brain/content-hash.ts", "to": "src/core/integrity/content-hash.ts" },
        { "from": "src/core/brain/note-path.ts", "to": "src/core/paths/note-path.ts" },
        { "from": "src/core/brain/time.ts", "to": "src/core/paths/time.ts" }
      ]
    }

Use `bun scripts/relocate.ts check --plan "$PLAN" --json` and
`bun scripts/relocate.ts move --plan "$PLAN" --dry-run --json` before the write.
Include each concurrent move plan as `--other <file>` in both and in the actual move.
Check reports the outside importer pairs. The move preview agrees on pending edits and follow-up commands.
Require exit 0, no refusals, and account for every note, especially unresolved mock arguments.
A collision in paths or edits requires sequencing and a fresh preview on the combined base.
A missing source, conflicting destination bytes, case alias, entry or path-sensitive file is a conflict.
Never bypass a refusal with a hand move.

Run `bun scripts/relocate.ts move --plan "$PLAN" --json` only.
Each old path holds exactly `// relocation-shim: remove when <until>` with the plan condition,
then `export * from "<target>";` with its own relative destination, LF after each line and nothing else.
The forwarding edge alone is exempt. Keep import specifiers at all outside call sites, including tests, hooks and dynamic imports.
Preserve the full legacy module namespace, including names absent from the door.
A repeat move must report no creations, removals or edits.
Compare each destination byte for byte with the original, including the unchanged sibling specifier.
A valid marker alone does not prove the destination still has the original implementation.

R1 is a Review rule. Record this **R1 exception** in the change summary under the conventions' exception provision.
For this first declaration only, the mechanical move may accompany the additive doors, context adapters, proof, catalogue and required records in the same pull request.
The exception ends when these declarations and shims land. It permits no change to existing behaviour or to the moved bodies.
Keep the move independently comparable. No Static rule is waived.

R3 step two and step three remain separate.
A later rewrite must supply real contexts at call sites that use the legacy default clock or vault signature.
The tool recognises direct named forwards. Its fallback to a private target for unmatched names, dynamic imports or tests does not complete that migration.
Resolve these cases explicitly before relying on the door. Remove a shim only after both graph lists, generated code and open changes have no remaining use.

## Decision 3. Inputs and binding identity

Use explicit named re-exports from local non-shim files.
The index contains no wrappers, wildcard, default, side effect or inline type modifier.
Import a sibling directly, never through the module's own index.
Keep relative `.ts` specifiers and whole-statement type imports and exports.
Re-export original values unchanged, including constructors. Type-only consumers must load no code.

Only the paths door needs new operations.
Their implementations and context types live in new private source under `src/core/paths/`, separate from the unchanged destinations.
Delegate to the existing note and time functions with explicit arguments.
Keep a single implementation of each format, refusal and threshold.
In order, the time counterparts are `isoSecond`, `isoDate`, `compactRunStamp` and `relativeAge`.
The last receives the timestamp first and the supplied instant second.
Before delegating, all four `*At` functions must throw for a missing context or a missing, non-number, non-finite or out-of-range `nowMs`.
Read `nowMs` once. Require `typeof nowMs === "number"` and `Number.isFinite(nowMs)` before constructing a date.
Construct `const date = new Date(nowMs)` and throw if `Number.isNaN(date.getTime())`. Pass that same validated date to the legacy operation.
Pass epoch zero through unchanged. Never fall back to the clock.
The old default parameters remain accessible through the shims and inside the module.
The new names prevent a mechanical rewrite from silently accepting a different calling convention.

Use the existing note options, including the POSIX relative name seen by `readable`.
Preserve the existing missing-path branch with `mustExist: false`, including its lexical return before any realpath check.
Do not create a note, resolve a profile, change the active directory or infer a root.
Before filesystem access reject a missing context or a missing, non-string, empty, blank or relative `vaultRoot`, even with `mustExist: false`.
Apply drive-letter and UNC checks only on Windows (`process.platform === "win32"`).
Accept drive-qualified absolute roots and complete UNC shares. Reject lone drives, drive-relative roots, current-drive roots and incomplete UNC shares.
Only on Windows, reject a drive-relative `relPath` before delegation to avoid a per-drive current directory.
On POSIX accept absolute roots beginning with `/`, including `/` itself, and preserve colons in filenames.
Keep the resolver's own comparison and native result spelling for actual vault data.

For generic file observations, hashing and discovery, callers supply already resolved absolute native paths wherever a filesystem path is needed.
This is a calling convention for new code. Preserve the original functions and their treatment of legacy arguments.
They have no concept of an active vault. Logical ignore bases are POSIX names in the caller's namespace.
`fileAgeMs` and the stamp functions already require their observation times.
Value-only operations receive their data directly. No general context, host interface, environment map or new configuration reader is needed.
No module owns live resources between calls. Ignore scopes and stamps are returned values.
Preserve synchronous cleanup, including descriptor closure on digest failure.
There is no handle lifecycle to add under S2 or T4.

## Decision 4. Catalogue and compatibility records

Change both `docs/module-catalogue.json` and `docs/module-catalogue.md`.
Give `core/paths` its own unit in `units`. Set the declared rows to Decision 1, including removal of the estimated dependencies on the integrity and paths rows.
Keep the order, group patterns and feeding units, including `core/brain/text`.
Patterns for files now holding shims still match real flat-root files.
Keep the hypotheses. Amend the status, row introduction and hypotheses for text and paths to distinguish first declaration from admission of the remaining files.
The resolver separation and the split of mixed types remain prerequisites to moving those files into the roots.
Preserve dated estimates as historical measurements. Explain why the scan of all planned feeders can show dependencies absent from a declared directory.
No new feature catalogue entry is due.

Use the archived catalogue aid, with `AID` set to the unique `openspec/changes/archive/*-module-catalogue/measure.py`.
Run both commands and require `RESULT pass`.

    python3 -I "$AID" check docs/module-catalogue.json
    python3 -I "$AID" doc docs/module-catalogue.json docs/module-catalogue.md

A missing feeding unit or a different declared tier fails the first. A stale dependency cell fails the second.
Use temporary copies of the inputs for these controls.
If a parallel change altered other rows, preserve them in both forms and reconcile their measurements before repeating both checks.

The gate records imports on first declaration and first shim creation. It cannot establish that those imports predate this change.
Therefore compare **sets of edges**, independently of baseline totals, against the integrated base before the move.
Use `buildGraph(root)` from `scripts/boundaries/graph.ts` and `unitOf` from `scripts/boundaries/units.ts`.
Read both `edges` and `importerEdges`, ignoring external targets.
The latter covers TypeScript in tests, scripts, hooks and plugins.
Preserve the original inventory in temporary storage, or reconstruct it from the base in an isolated temporary directory on resume.

| Added record | Exact entitlement from the base |
| --- | --- |
| D1 | Each outside edge to an existing inner file staying under a declared root. Exclude internal edges and validated forwarding. No new destination or adapter qualifies. |
| R4 | Each edge to a plan source except the sibling edge within the move. Keep the original target at the shim. |
| L4 | No additions. The existing flat-root entries stay at the old paths. The move out of `core/brain/text` has none. |

Compare distinct `(rule, file, target)` identities. No other baseline growth is due.
Also compare the outside source and importer edges to the old paths and existing inner files with the originals, including kinds and forms.
Omitting an old edge, substituting one new caller for another, or granting a new test an inner edge fails even with unchanged totals.
New contract tests use only doors. No new source or test imports a shim to demonstrate compatibility.

Run `bun run boundaries:update -- --base origin/main` on the complete declarations and shims.
Keep all rule lines and the `cuts` line in `boundaries/recorded.txt`.
Add exactly one `module <unit>` per new declaration and one `shim <from>` per move.
Require `bun run boundaries:check -- --base origin/main` to print `boundaries: ok` and exit 0.
A second update leaves identical bytes. Update success alone can leave findings.

Compare `bun run boundaries:report -- --json` and `bun run boundaries:cycles -- --json` before and after.
The `modules` deltas equal the plan and declarations with zero additional exceptions.
Require unchanged file cycle membership for value, run-time and all edges, and unchanged proposals, listed and unlisted counts against the same base.
The moved leaves and their forwarding files add no return path and keep the same planned owners.
Unit membership may change when a flat-root file moves.
Expect no edit to `boundaries/cycle-cuts.jsonl`. A stale cut or a new unlisted proposal calls for investigation even if the gate accepts it.
Never reseed the list or erase recording lines to repair a failure.

## Decision 5. Shared files and reconciliation

All shared edits are relative to the integrated base. Preserve unrelated edits.
If either endpoint of Decision 2 changed, compare again against the newer original and rerun preflight.
A different claim on a new root or a changed dependency that invalidates Decision 1 requires a scope decision before the move.

For R5 the expected tool edits are the source references in the comments of
`tests/core/fs-identity.test.ts` and `tests/core/brain/time.test.ts`.
Keep their imports. Two computed references need separate attention.

- In `tests/core/brain.time.test.ts` change the expected joined path of the sole definition of `isoSecond` to the moved file relative to `src/`. Keep the uniqueness assertion.
- In `tests/core/fs-stamp.test.ts` point the generated child script's module URL at the file door using a file URL constructed from the native path. Preserve the actual static import and the comparison between processes.

Reapply just these reference changes to concurrent test edits.
Keep the original assertion strength. An old joined path must fail the census and a missing child module must fail the process test.
Inspect the preview for any further R5 obligations. Reconcile a new active reference explicitly in the scope before proceeding.
The relocation tool excludes `openspec/changes/`. Do not edit historical notes.

The two catalogue files follow Decision 4. For the boundary files, this read-only command names the shared partitions from the pre-move graph.
Use the plan in Decision 2. On resume use the saved base graph or run on a temporary copy of the integrated base with its dependencies available.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts"
    import { unitOf } from "./scripts/boundaries/units.ts"
    const { moves } = await Bun.file(process.argv[1]).json()
    const moved = new Set(moves.map(m => m.from))
    const roots = new Set(moves.map(m => unitOf(m.to)))
    const g = buildGraph(".")
    if (g.errors.length) throw Error(JSON.stringify(g.errors))
    const files = new Set()
    for (const { from, to, external } of [...g.edges, ...g.importerEdges]) {
      if (external || moved.has(from)) continue
      const target = unitOf(to)
      const source = from.startsWith("src/") ? unitOf(from) : null
      if (source === target && roots.has(target)) continue
      if (moved.has(to) || roots.has(target))
        files.add("boundaries/baseline/" + (source ?? target) + ".jsonl")
    }
    console.log(files.size, [...files].sort().join("\n"))
    ' "$PLAN"

Today it prints 48 paths. These are `boundaries/baseline/<unit>.jsonl` for the following units, grouped by common prefix.
The command determines the list on a newer base. A shifted count alone is harmless.

| Prefix | Unit names after the prefix |
| --- | --- |
| none | `cli`, `core`, `mcp` |
| `core/` | `agent-context`, `bench`, `board`, `brain`, `decision-model`, `fs`, `hygiene`, `integrity`, `pulse`, `search`, `state`, `store`, `store-migration`, `text`, `vault-adapter`, `view`, `write-binding` |
| `core/brain/` | `attestation`, `capture`, `continuity`, `decisions`, `distill`, `doctor`, `dream-queue`, `dream-replay`, `dream-trigger`, `entities`, `health`, `ingest`, `lifecycle`, `lineage`, `link-graph`, `maintenance`, `notes`, `policy`, `portability`, `render`, `research`, `secrets`, `sessions`, `temporal`, `text`, `trust`, `truth`, `write-session` |

With today's partition list, one private adapter file, four test files and both generated outputs changing, the projection is 90 paths including the archive and new spec, before any timing refresh.
Measure the actual branch after archive with `git diff --name-only origin/main | wc -l` once all paths are tracked. The projection is a sizing aid. The file split is open.

For conflicts in these files or `boundaries/recorded.txt`, preserve both sets of legitimate lines without conflict markers and repeat the base-aware update and check.
If the integrated base gained an eligible old importer since the first recording, reproduce the first recording from the newer base's records in a temporary copy of the combined tree.
Use only that verified delta. An update against a tree already carrying the recording lines cannot add the missing edge.
A parallel change landing after declaration must use the doors.
Preserve concurrent cut reductions and compare with the new base.

The OpenClaw entry reaches moved files. Regenerate `openclaw/index.js` with `bunx bun@1.4.4 run build:openclaw`.
Apply the formatter follow-up within scope. Regenerate `package-files.txt` with `bun run scripts/pack-manifest.ts --write` after the source tree is complete.
Both generated files are rebuilt from combined inputs after any conflict. Include only changed output.
The package must retain all old source paths and include all new runtime files and declarations, with no tests or contract pages added.
A missing shim or declaration in the package list fails this comparison. Rebuilding twice must reproduce the bytes.
No mirror or feature catalogue source is expected to change.

## Decision 6. Door proofs

Use ordinary tests under `tests/contract/` with names matching `kernel-*.test.ts`.
Keep fixtures synthetic and all scratch files under temporary directories from `tempDirs()`.
Use no real configuration or user data. All new product imports in tests go through the doors.
Compare the exact public value and type names against the delta, including the distinction between types and values.
Use typed calls and assignments for signatures and readonly fields. A missing type, extra private export, optional instant or writable root must fail the corresponding check.
Include a successful structural call with a wider object and rejected assignments to each context field.
For negative compilation cases require the intended diagnostic with a passing neighbour.
Use isolated synthetic inputs for any deliberately broken inventory or declaration.
No test should keep a second copy of the product algorithms.

The T2 page `docs/modules/core/fs.md` states the absence of retained state and the following five promises in at most 80 lines.
Give each a numbered door test. Omit dependencies from the page.

| Promise | Discriminating evidence |
| --- | --- |
| 1. Identity is exact and unknown never proves equality | Same device and known inode match. Zero yields no identity. Change the device, or use adjacent bigints that round to the same number, and equality fails. A missing path has no identity. |
| 2. A stamp vouches only for unchanged, settled metadata | A settled observation passes. Vary each of device, inode, size, modification and change times separately. Each fails. The boundary at the later timestamp plus `RACY_WINDOW_MS` passes, one millisecond earlier fails. Settled keys repeat, racy keys differ. |
| 3. Scope extension is local and the last matching rule wins | An ignored name is re-included by a child rule only below its base. The parent and a sibling still ignore it. A directory-only rule leaves a file visible. |
| 4. Discovery observes repository order and boundaries | Root ignore overrides the local exclude file. Nested ignore can override the root. Compare an ordinary directory with one containing a repository marker file and one containing a marker directory. |
| 5. Broken patterns and unreadable layers remain visible | A malformed bracket on the second line reports the source and line while a good rule still works. A directory in place of an ignore file gives the no-line warning. An absent file is silent. |

Implement a deterministic generator with a fixed seed directly in `tests/contract/kernel-fs.test.ts`. Add no dependencies.
Generate pairs of identities with positive `bigint` values for both `dev` and `ino`. Vary each field independently.
Include equal identities and same-device identities with adjacent inodes above `2^53` that round to the same number, such as `2n ** 53n + 4n` and `2n ** 53n + 5n`.
Count both populations in the generated cases and assert each count is positive.
For every case check that `sameIdentity` and `sameDevIno` are symmetric and agree with `a.dev === b.dev && a.ino === b.ino`.
Assert that the same oracle rejects a synthetic comparator that converts both fields to `Number` before comparison on the adjacent pair.
This is tier 1 evidence. No tier 2 model or job is due.

| Other door | Independent cases |
| --- | --- |
| Text | Normalisation folds case and compatibility forms without trimming. A transposition is near, a distant name has no suggestion, and reversing tied candidates leaves the lexically first result. |
| Integrity | Check a known SHA-256 vector in memory and from a temporary file. Reordered object keys verify against the same seal, reordered arrays fail. Trimmed principle and scope hash with a line feed between them. A changed scope mismatches, missing legacy hash passes without invented evidence. |
| Integrity | The same mismatch under off, warn and fail gives the corresponding verdict and evidence. A blank diagnostic throws the exported error before appending. A valid multiline detail formats on one line. |
| Paths | Alternate A, B, A using two temporary vaults with identically named notes. Compare exact canonical results and predicate arguments. Exercise the delta's refusals, an optional absent file and an escaping directory link, using a junction on Windows. |
| Paths | Use the midnight sequence in the delta, epoch zero and distinct observation times for one timestamp. Check literal output including a run stamp and a minute boundary. File age distinguishes a missing file from a future mtime and negative fractional days round down. |

Exercise the following runtime cases through the paths door.

- With `mustExist: false`, reject a missing `NoteContext` and missing, non-string, empty, whitespace-only and relative `vaultRoot` values before filesystem access.
- On Windows CI accept a fully qualified temporary root and reject its drive-relative and current-drive forms. Reject `C:`, `\\server` and `\\server\` as roots. With a valid root reject both `C:note.md` and `D:note.md` as `relPath` even when existence is optional.
- If validation uses an internal platform-parameterized helper like `pathIsInsideOn`, also exercise the Windows cases on Linux with synthetic inputs. Keep the helper private.
- On POSIX resolve an existing `C:note.md` under an absolute temporary root and check its exact canonical path.
- For each of the four `*At` functions require a throw before delegation for omitted context, missing `nowMs`, `"0"`, `NaN`, `Infinity`, `-Infinity` and `1e20`. Exercise `relativeAgeAt` with valid and invalid timestamp text. Verify epoch zero succeeds for all four.

For compatibility rely on the unchanged old-path tests as well as the byte comparison.
The generated child script and the time census retain their original role.
A test that compared only two routes to the same moved implementation would miss a change in both.

## Decision 7. Acceptance against unchanged evidence

For repository inventories convert separators to forward slashes before sorting and compare exact case by directory entries.
A synthetic path with backslashes matches after conversion. A wrong-case component fails even on a case-insensitive volume.
Normalise CRLF when reading line-oriented reports. Keep the byte comparisons of the compatibility tests intact.
Use file URLs for generated absolute imports. Use no case-only renames.

Run the following before and after on the respective complete trees. Require exit 0 for each command.
Use the existing negative controls in these suites. Never change a tracked source, snapshot, fixture, baseline or exclusion to simulate a fault.

| Command | Acceptance and failing case |
| --- | --- |
| `bun run scripts/cli-surface.ts --check` | Manifest, help and usage match. A changed summary or truncated text fails. |
| `bun run scripts/mcp-surface.ts --check` | Tools, profiles, registry metadata and resources match. Wrong profile text fails reconstruction in the contract tests. |
| `bun run scripts/store-golden.ts --check` | The store and view archive matches with the existing substitutions only. A changed line fails at its line number. |
| `bun run scripts/plugin-surface.ts --check` | The plugin record matches. A changed hook matcher changes the synthetic record. |
| `bun run sync-plugin-mirrors:check` | Plugin mirrors match their sources. |
| `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` | The plugin suite passes and verbose output confirms `test_static_schemas_match_live_tools_list` ran and passed. A skip or omission fails acceptance. |
| `bun run check:hermes-scan` | The tracked tree passes the Hermes scan. |
| `bun test tests/contract --timeout 60000` | Include every surface test, start-up smoke, golden, released-store inventory and every released-store test. A missing fixture, shortened shard or a second pass that writes different bytes fails. |
| `bun test tests/scripts/boundaries-*.test.ts tests/scripts/relocation-*.test.ts` | Existing synthetic cases reject a star door, a new inner or shim edge after recording, chained forwarding, case collisions and overlap. |

Explicitly verify the named suites ran. A passing filtered subset is insufficient.
The smoke must load the doors, private sources and shims in its fresh process and assemble the manifest and every tool scope with the same exclusions.
A throwing or printing module, premature exit or incomplete inventory in its temporary trees must still fail.
Released stores cover 2.0.1, 2.2.0, 2.6.1 and 2.6.4 plus any subsequently recorded versions.
Keep the existing checks on earlier bytes, reads after repair and exact stability on the second pass.
Keep the fresh processes used there. The in-process helpers are unnecessary for direct door tests.
No new outer-test measurement, regenerated compatibility records, allowance increases or snapshot updates.

## Risks and limits of the proof

The source tree ships as files. Forwarding preserves names and single evaluation, while debugging locations can change.
The smoke exercises one load order. The cycle comparison and existing static import tests cover different failure modes.
The graph cannot see every path built from strings. The computed-reference audit in Decision 5 is part of acceptance.

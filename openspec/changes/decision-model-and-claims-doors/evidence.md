# Evidence: decision-model-and-claims-doors

## Base and preconditions

- The base is the current main branch, which holds the merged policy door and the merged secret custody door. `tests/contract/policy-loads.test.ts` is unchanged. The policy files and `tests/contract/policy-door.test.ts` change only as the section "The policy door and the fifteen inner edges" records: the five handle members, the lowered facts the policy files re-export, the two files moved whole into `core/paths`, and the two `core/text` exceptions removed from the policy `module.json`.
- Preconditions named by the design exist on the base: `relocation-rules`, `decouple-storage-and-diagnostics`, `store-door`, `cut-remaining-cycles`, `kernel-door-sweep`, `preparatory-cuts`, `combined-relocation`, `policy-door` and `secret-custody-door`. The last two are active change folders, not archived folders.
- Base measurement: `bun run boundaries:measure -- --save "$T/base"` on a copy of the base. Base boundary check: `boundaries: ok`.
- No version change, release heading or changelog entry was added.

## Measurement pass

Commands and results on the result tree, against the saved base under `$T/base`:

- `bun run boundaries:measure -- --compare "$T/base" --declared 2 --accept openspec/changes/decision-model-and-claims-doors/accepted-loads.json`
  - `figure declared 8 10`
  - `figure proposals 40 40`
  - `figure unlisted 2 2`
  - `load points 298 added 3 removed 0 findings 0`
- The same comparison with `--module core/claims` and with `--module core/decision-model` also exits 0 with `findings 0`.
- New or changed route lines: `src/core/brain/secrets/index.ts` (220 files), `src/core/claims/index.ts` (464 files), `src/core/decision-model/index.ts` (253 files), the policy door `src/core/brain/policy/index.ts` (68 files, its new dynamic importers are the schema, label and attribute commands, the labels, schema and derive tools, the session capture, the import and the inline scan) and the new load point `src/core/brain/policy/defaults.ts` (159 files), which the settings group of the policy handle loads for `DEFAULT_BRAIN_CONFIG`. That point adds no file to any load set: the same group already loads `defaults.ts` statically through `load.ts`, so it is a difference from the design's "only the door" with no load cost, stated here as task 5.2 asks. The secrets route is the existing secrets door point gaining the new `resolveNamedSecret` export.
- Accepted load set in `openspec/changes/decision-model-and-claims-doors/accepted-loads.json`:
  - `src/core/brain/secrets/index.ts` accepts `src/core/brain/secrets/secret-resolver.ts`. Reason: the required secret operation `resolveNamedSecret` is now exported from the secrets door so the decision-model handler can take it at its demand point, and the four hooks that resolve a decision-model configuration and the pulse ask closings script take it from the door as well; every existing loader of the secrets door therefore also loads `secret-resolver.ts`. This is the only D6 finding against the base.
- `bun run boundaries:measure -- --module`: `core/claims` level `declared` with `unmet 2 66`, `unmet 3 147`, `unmet 5 4`; `core/decision-model` level `declared` with `unmet 2 15`, `unmet 3 116`, `unmet 5 4`.
- `bun run boundaries:measure -- --module core/claims`: allow lines equal `module.json`; 66 exception lines equal `module.json`; no `inner`, `shim`, `host` or `later` line; no `incoming` line of class `forbidden`.
- `bun run boundaries:measure -- --module core/decision-model`: allow lines equal `module.json` (`core/brain/secrets`, `core/fs`, `core/integrity`, `core/paths`, `core/text`); 15 exception lines equal `module.json`; no `inner`, `shim`, `host` or `later` line; no `incoming` line of class `forbidden`.
- `bun run boundaries:update -- --base HEAD`: updated the boundary store automatically; 25 baseline files changed (837 insertions, 69 deletions), including the two new module lines in `boundaries/recorded.txt`; the recorded edges of the importers of the moved policy files ended with them.
- `bun run boundaries:check -- --base HEAD`: `boundaries: ok`, exit 0.
- `bun run boundaries:catalogue` delegates to the catalogue check and document comparison; both report `RESULT pass`. `docs/module-catalogue.json` and `docs/module-catalogue.md` state the ten declarations, the new `allow` rows for `core/decision-model`, `core/claims` and `core/brain/sessions`, and the outcome notes in hypotheses items 5 and 6.

The task table is the task-by-task record in `tasks.md`.


## Door inventories

- `core/claims/index.ts`: 167 value and 44 type exports. The 211 names are exactly the names of the `door` lines of `--module core/claims` on the base (compared name by name; no name more, no name missing). The two cache hooks stay private. `tests/contract/claims-door.test.ts` pins the inventory, the origins, the whole type statements, the private names and the handler imports.
- `core/decision-model/index.ts`: 90 value and 33 type exports. They are the 116 names of the `door` lines of `--module core/decision-model` on the base plus seven stated contract additions: `openDecisionAsker` with `DecisionAsker`, `DecisionAskReply`, `DecisionAskRequest` and `DecisionModelContext`, `decisionThresholdsPathFor`, and the type `ResolveDecisionSecret` of the new required secret operation. `tests/contract/decision-model-door.test.ts` pins the inventory.
- Secrets door: `resolveNamedSecret` (the read-only named resolve of the resolver file) and the type `OwnerProtection` are stated contract additions. The decision-model handler takes the resolve by its literal dynamic import, and the files of both modules take the type by whole type statements, which D1 requires at declaration. `tests/contract/secret-custody-door.test.ts` pins both. `SecretReferenceError` and `isSecretReferenceValue` are lowered into `src/core/paths/secret-reference.ts`; the reference file imports them downward and keeps its exports, so the class identity is one.
- The secrets addition and the custody contract: the merged custody requirement "Protected persistence and read-only resolution" keeps named resolution as an operation of the module with read-only access, and the merged design names `resolveNamedSecret` as the resolve that other rows call. What it keeps private is the raw store reads and writes, the two resolvers in `store.ts`, the cipher primitives, the test seams and the key caches, and it adds no plaintext retrieval command or tool. Forwarding the named resolve for an importer that moves to the door is the form the custody requirement "The reference files follow their admission" allows. No custody requirement is contradicted.

## Behaviour and host-input proof

- No command, tool, stored format or surface changed: the four surface checks exit 0.
- `tests/contract/decision-model-wire.test.ts` keeps its assertions and golden files; only imports and the required `resolveSecret` arguments changed.
- Host inputs: `env`, `thresholdsPath`, `markSource` and `resolveSecret` are required on the entry options of the module; each entry point checks its own inputs first and throws a `TypeError` that names itself and the input. The host-input test now pins that the error comes from the entry point called, not from a callee.
- Claims time and note-path calls use the paths door; an invalid `Date` keeps the engine's own error; `resolveNotePathIn` refuses a relative vault root with `RangeError`.
- The OpenClaw bundle rebuilt with the pinned Bun in a clean copy with a real install is byte-identical to the tracked bundle. Its difference from the base is the lowered secret reference grammar: the reference error class and the reference test move into the paths section of the bundle and the custody reference file initialises the paths door it now imports. No other file is loaded.

## The lane-private reach census

- The handlers of the claims routes load the claims door by literal dynamic imports, so the census, which followed only static imports, lost the call chains from those handlers: nine rows more had no handler ancestor (the header moved from 248 to 257). A census of text that recognises producers by import path recognises static and literal dynamic imports of the door, with equal populations, so the search now follows every dynamic import of a relative module named by a string literal (awaited or not), binds the names such an import destructures or a namespace bound to it destructures, and no longer reads `return (async () => ...)()` as the start of a function named `return`. A fixture case pins the three forms; it fails with the search as it stood on the base.
- With that search, the base and the result have the same rows and the same rows with a handler ancestor, apart from the two `page-merge` rows the claims door makes reachable (command line only). The header is 253 on the result and would be 251 on the base.
- Following every literal dynamic import also reaches sites the earlier search missed on the base itself, outside this change. They are recorded as rows by the census rule: the freeze and unfreeze writes of the policy freeze group (loaded by the handle's literal dynamic import; command line only, `not-reachable`), the upgrade apply, the published store requirements of the repairs at start and the two writes of the claimed auto-migration operations (`no-lane-decision`, no lane read); and three search writes whose functions now show their callers' reads (`sweepStagingClaims`, `markFreshenPending`, `writeParkMarker`) are classed `primitive` with the note their sibling helpers carry.

## The policy door and the fifteen inner edges

The merged policy door is light, so the names claims and the decision model took from inner policy files are not on it. The design section "The policy door and the claims capabilities" records the decision: pure facts move down into the kernel, operations become stated contract additions of the policy handle, and the composing caller passes them in. Every edge is resolved; `bun run boundaries:check -- --base HEAD` reports `boundaries: ok`, with no baseline entry, `inner` line or allow-list entry for them.

| Edge on the base | Names | Resolution |
| --- | --- | --- |
| `schema-mutate.ts -> write-gate.ts` | `REVIEW_LANE`, `ReviewLane` | the door's type `ReviewLane`, and `"ingest" satisfies ReviewLane` for the lane the host check takes |
| `attributes.ts -> write-binding/index.ts` | `governCallerNamedWritePath` | required input `governWritePath`; the `attr` command takes it from the binding group of a handle, the marker write-back passes the function it already imports |
| `labels.ts -> write-binding/index.ts` | `governCallerNamedWritePath` | required input `governWritePath`; the `label` command and the `brain_labels` tool take it from the binding group of a handle |
| `derived-fact.ts -> config-exports.ts` | `loadBrainConfig`, `DEFAULT_BRAIN_CONFIG` | required value `unconfirmedWindowDays`, read through the settings group by the derive tool and by the inline scan for its fact markers |
| `fact-extract.ts -> config-exports.ts` | `loadGuardrailsConfigSafe` | required values `ambientWriteback` and `ambientTtlDays`, read through the settings group by the session capture and the import, only for a capture with facts |
| `schema-report.ts -> config-exports.ts` | `loadBrainConfig` | the report reads carry `loadBrainConfig`, which the schema command and the schema tools take from the settings group |
| `schema-pack-store.ts -> settings-keys.ts` | `brainSettingKey` | lowered into `core/text` (`setting-key.ts`); policy re-exports it |
| `schema-pack-store.ts -> settings-write.ts` | `writeSharedSettingEntries` and its two types | the schema apply host carries `writeSharedSettingEntries` from the settings group; the types are derived from `PolicyHandle` |
| `schema-vocab.ts -> schema-vocab.ts` | nine values, three types | the file moved whole to `core/paths`; claims re-exports from the paths door, the token grammar from the text door |
| `tensions.ts -> stance.ts` | `detectNoteContradictions` and three types | `stance.ts` moved whole to `core/paths` with its marker-set memo; its importers take the paths door |
| `tensions.ts -> config-exports.ts` | `BRAIN_HEALTH_DEFAULTS` | lowered into `core/paths` (`health-defaults.ts`, with its type); the health block parser re-exports it |
| `entities/canonical.ts -> signals/check-codes.ts` | `ENTITY_QUOTE_VARIANT_COLLISION_COMMAND` | lowered into `core/text` (`entity-commands.ts`); the check codes re-export it, so the registration and the refusal still share one constant |
| `entities/registry.ts -> untrusted-source.ts` | `INTAKE_TRUST`, `UNTRUSTED_SOURCE_FRONTMATTER_KEY`, `sourceContentHashFrontmatter`, `untrustedSourceFrontmatter` | lowered into `core/text` (`untrusted-source.ts`); policy re-exports them |
| `converse.ts -> untrusted-source.ts` | `fenceUntrustedContent` | lowered into `core/text` with the tag and the attribute escape |
| `llm-emulation.ts -> untrusted-source.ts` | `fenceUntrustedContent` | as above; the decision model no longer imports policy statically (the lazy policy reader that task 1.4 keeps, the `require` of `config-exports.ts` in `config.ts` and `diagnostics.ts`, stays as on the base), so `core/brain/policy` leaves its `allow` and `core/text` enters it, in the declaration and both catalogue forms |

To keep the kernel doors free of undeclared files, `core/brain/similarity.ts` and `core/brain/text/neutralize-untrusted.ts`, which the catalogue plans into `core/text`, are claimed into it with their importers on the text door, and the log event kinds, the signal sign and the health type move into `core/paths` with the brain types re-exporting them, so no kernel file imports the brain types and no file cycle forms. The policy contract page states the five handle members and where the moved facts live. Additions to the policy handle: `governCallerNamedWritePath` (binding group), `loadBrainConfig`, `loadGuardrailsConfigSafe`, `writeSharedSettingEntries` and `DEFAULT_BRAIN_CONFIG` (settings group), each unbound like `writeBindingAdmits`. `tests/contract/policy-door.test.ts` changes only by those five names; `tests/contract/policy-loads.test.ts` is unchanged and passes. `tests/contract/kernel-doors.test.ts` gains exactly the moved names of `core/text` and `core/paths`.

Two tests that pinned the old shape follow the move without losing their guard: `tests/core/brain/policy-signals.test.ts` lets the diagnostic facts read the text kernel door (it still allows no other target outside the facts and their policy leaf) and no longer lists the entity registry among the readers of the check codes, since the registry now reads the command from the kernel. `tests/contract/claims-policy-inputs.test.ts` pins that a label or attribute write without the write check, a capture without the guardrails values and a derived fact without the window are refused with a named `TypeError` before any write.

### Other recorded adaptations

- `resolveConfiguredSecret` was added in `src/core/config.ts` as the installed-port operation for host, CLI, MCP, dream and doctor callers; the `NamedSecretResolver` port now accepts `string | null` vaults. This keeps `resolveNamedSecret` out of portable decision-model entry points while the secrets door still owns the resolver.
- `resolveSearchConfig` keeps its existing option shape (`vault`, `configPath`, `overrides?`, `protectToOwner`, `platformDirsEnv`) rather than adding `env`, `thresholdsPath` and `resolveSecret` to its 394 call sites. `ResolvedSearchConfig` carries the caller's `env` and `resolveSecret` and the resolver computes `thresholdsPath` with `decisionThresholdsPathFor(env, resolveDefaultConfigPath(opts.platformDirsEnv))`; rerank and search test fixtures supply the carried fields. This is a contract-shape difference from adding inputs to the resolver options and should be revisited when search receives its own host-input change.
- The dream queue's `decision-executor.ts`, `status-view.ts` and `agent-executor.ts` keep their own configuration handling as the design permits; they only pass the new required inputs and use `resolveConfiguredSecret`. Their optional `env` fields remain because they are not portable module entry points.
- `ResolvedDecisionModelConfig.thresholdsPath` and `DecisionEvalRunOptions.markSource` remain optional on their output/eval-mark records for hand-built configs and measurement-only evals; the required resolver options, check options, advisory options and asker context are required fields.
- The claims promise tests are split into two files to satisfy the 700-line file rule; the contract page names both files.
- The `policy-door` and `secret-custody-door` changes are active change folders, so `openspec/specs/secret-custody-module/` does not exist yet. The delta of this change for the secrets door is therefore an ADDED requirement with its own name ("The named resolve through the door"), which archives onto the spec in either order of the two changes; a MODIFIED requirement needs an existing spec and would be refused at archive.


- `resolveSearchConfig` still reads `process.env` directly as on the base, and fills the thresholds path itself with `decisionThresholdsPathFor(env, resolveDefaultConfigPath(opts.platformDirsEnv))`, a stated exception to task 1.5, which keeps the base behaviour; the design asks every portable consumer to receive both from its caller. This stays open for the search host-input change.

## Disabled-behaviour and negative-control runs

Each run was made on the final result, in a disposable copy of the tracked and untracked files under `$T` whose gate reports `boundaries: ok`. The comparisons ran against a save of the base (`git archive` of the merged base) or of the result, as the row says. After each run the changed file was copied back from the result, and the same command passed again (or the gate returned to `boundaries: ok`).

| Task | Guard or promise | Behaviour disabled | Command | What failed |
| --- | --- | --- | --- | --- |
| 4.3 | decision promise 1 | the off checks of `ask` and `runDecision` | `bun test tests/contract/decision-model-promises.test.ts -t 'promise 1'` | both cases: `off` expected, `ok` received |
| 4.3 | decision promise 2 | the egress refusal of `ask` | same file, `-t 'promise 2'` | the asker refuses a private record before any state is built |
| 4.3 | decision promise 3 | `gated = false` in `run.ts` | same file, `-t 'promise 3'` | the gate stops the next request |
| 4.3 | decision promise 4 | `invalid_reply` added to `isFailoverReason` | same file, `-t 'promise 4'` | an invalid reply from the first entry of a chain is not failed over (a case added: the earlier one had a single provider and could not fail over) |
| 4.3 | decision promise 5 | an untuned enforce use kept at enforce | same file, `-t 'promise 5'` | `shadow` expected, `enforce` received |
| 4.3 | decision promise 6 | `SPEND_CACHE` keyed by a constant | `bun test tests/contract/decision-model-two-vaults.test.ts` | `answered` expected, `degraded` received |
| 4.4 | claims promise 1 | the events left unsorted in `truth/fold.ts` | `bun test tests/contract/claims-promises.test.ts -t 'promise 1'` | the order property |
| 4.4 | claims promise 2 | tombstoned claims kept by `truthAt` | same file, `-t 'promise 2'` | `truthAt` excludes tombstoned claims |
| 4.4 | claims promise 3 | `QUOTE_VARIANT_FOLD_TARGET` set to an uppercase letter | same file, `-t 'promise 3'` | the idempotence property and the one-entity cases |
| 4.4 | claims promise 4 | the value check of `validateLabelAssignment` | `bun test tests/contract/claims-promises-writes.test.ts -t 'promise 4'` | a declared dimension with a value outside its vocabulary is refused (a case added: the earlier refusal used an unknown dimension) |
| 4.4 | claims promise 5 | a write of the configuration file inside the preview | same file, `-t 'promise 5'` | the configuration bytes are unchanged after a preview |
| 4.4 | claims promise 6 | the entity index served from a constant key without its signature check | same file, `-t 'promise 6'` | both cases of promise 6; keyed by a constant alone, each claims memo still revalidates against a signature of its vault (absolute entity paths, the index object, the artifact stamp) and only evicts, so the lexicon and person memos were also run without their checks, and each fails promise 6 |
| 4.5 | wire | `model` and `state` swapped in the `systemone` body | `bun test tests/contract/decision-model-wire.test.ts` | the systemone, vercel-evaluate and closed-question goldens |
| 4.5 | host inputs | `env`, and separately `markSource`, optional in `ResolveDecisionModelOptions` | `bunx tsc --noEmit -p .` | TS2578 unused `@ts-expect-error` in `tests/core/decision-model/host-inputs.test.ts` |
| 4.5 | inventories | a test-only name exported from each door; a moved name dropped from the text door; a new policy handle member dropped | the claims, decision model, kernel and policy door tests | the inventory case of each |
| 4.5 | load | a static decision door import in `src/mcp/brain/tension-tools.ts`, and in `hooks/lib/pulse-ask-check.ts` | `bun test tests/contract/decision-model-load.test.ts` | only the door is allowed |
| 4.5 | policy load | a static export of `loadGuardrailsConfigSafe` from the policy door | `bun test tests/contract/policy-loads.test.ts` | the static door closure holds only its pinned files |
| 4.5 | census population | the census pointed at a folder with no counted file | `bun test tests/core/architecture/claim-attribution-census.test.ts` | the population check |
| 3.10 | census forwarding | a forwarding file in `truth/` | same file | no counted truth module is a forwarding file |
| 3.10 | handler bypass | an inner claims import in `src/mcp/brain/tension-tools.ts` | `bun test tests/contract/claims-door.test.ts` | every handler reaches claims only through the door |
| 3.10, 4.1 | pages | an `## Exceptions` line without `until` on each contract page | `bun test tests/contract/module-pages.test.ts` | every page has the shape its tier requires |
| 4.1 | asker | question keyed by the item id; `model` from `answeredBy.model`; threshold by the reported model; the request check removed | `bun test tests/core/decision-model/asker.test.ts` | the goldens case, and the malformed request case |
| 4.1 | host inputs | the `env` check of `advisoryDecisionConfig` removed; `thresholdsPath: null` in `advisory.ts` | `bun test tests/core/decision-model/host-inputs.test.ts` | the throw case names the entry point; the advisory enforce case |
| 4.1 | command | a static door import in `src/cli/decision-model.ts` | `bun test tests/cli/decision-model-door.test.ts` | the handler reaches the door only by its dynamic import |
| 3.11 | write check | the check skipped in `assignNoteLabel`; the missing-input refusal replaced by a default | `bun test tests/core/brain/labels.test.ts`; `bun test tests/contract/claims-policy-inputs.test.ts` | the binding's own configuration stays unwritable; the write without the check is refused |
| 3.11 | guardrails values | the `ambientWriteback` refusal removed | `bun test tests/contract/claims-policy-inputs.test.ts` | a capture with facts and no guardrails values is refused |
| 4.1, 3.10 | gate | `process.env` in `run.ts`; `runDecision` from `run.ts` in `src/cli/decision-model.ts`; an inner claims import in `src/cli/brain/verbs/truth.ts` | `bun run boundaries:check` | `new C2`, `new D1`, `new D1`, one finding each |
| 4.1 | gate | the resolver file imported in `config.ts`; an import of `src/core/fs/fs-stamp.ts` in `record.ts` | same | `forbidden D1` naming each pair |
| 4.1, 3.10 | gate | one exception deleted from each declaration | same | `forbidden M2` naming the importing file |
| 4.1, 3.10 | gate | an unused declared module in each `allow` | same | `forbidden M2 ... allow lists it and no file of the module imports it`, and the catalogue row differs |
| 4.1, 3.10 | gate | an `until` naming another owner in each declaration | same | `forbidden M1` naming the expected form |
| 4.1 | gate | `tier` set to 2 | same | the tier differs from the catalogue row |
| 4.1 | gate | a claims labels import in `reports/labels.ts` | same | `forbidden D1` and `forbidden M2` |
| 3.10 | gate | the sessions door imported by a claims file with `allow` widened | same; `bun run boundaries:catalogue` | `forbidden Y1` and two `Y3`; the catalogue check exits 1 |
| 3.10 | listing | a `core/rules` import from a claims file | `bun run boundaries:measure -- --module core/claims` | `later src/core/rules/active-budget.ts` |
| 3.10 | listing | an import of a claims file and one of the door from `src/core/brain/policy/destructive-sites.ts` | same | two `incoming` lines of class `forbidden` |
| 3.10, 4.1 | comparison | a static claims door import in `src/mcp/index.ts`, and in `src/cli/brain/verbs/truth.ts`; a static decision door import in `src/mcp/brain/tension-tools.ts` | `bun run boundaries:measure -- --compare` against a save of the result | `added` lines for module files, none for the door, exit 1 |
| 3.10 | comparison | the accept file without its file; with one file more | `--compare` against the base | `findings 1`, exit 1 |
| 4.1 | catalogue | a row `allow` of `[]` | `bun run boundaries:catalogue` | `RESULT fail`, exit 1 |
| 5.3 | package list | the claims door removed from `package-files.txt` | `bun run pack:check` | exit 1 |
| 5.6 | secrets door | the forward of `resolveNamedSecret` removed | `bun test tests/contract/secret-custody-door.test.ts` | the inventory, origin and kind cases |

The listing control of the design used a `core/decision-model` file and expected class `forbidden`; it prints `reachable`, because claims takes the decision model door statically and the forward closure of claims holds every file of that module (measured on the result: none of its 42 files is outside it). A file that claims does not reach and whose module may not import claims gives the two `forbidden` lines; the design row and task 3.10 now say so.

## Checks run

- `bun test tests/core/architecture tests/contract tests/mcp/lane-private-partition-reach-census.test.ts --timeout 60000`: 2161 pass, 1 skip, 0 fail across 116 files.
- `bun test` over the whole tree: 42589 pass, 68 skip, 3 fail across 3166 files. `tests/core/install/manifest.test.ts` ("an install that names no vault ... is held by the freeze") is a failure of the base in whole-suite order and passes on its own. `tests/core/no-named-language.test.ts` (the stance file's pinned naming hits) and `tests/mcp/shared/context-census.test.ts` list the files to scan with `git ls-files`, so on an uncommitted tree they miss the moved files; in a copy of the result with every file committed both pass (114 pass, 0 fail). The two `fails on purpose` lines are the output of fixtures that run a failing child test.
- Two tests failed on the earlier draft and pass now: `tests/core/brain/dream-agent/doctor-status.test.ts` and `tests/core/brain/dream-queue/waiting-reasons.test.ts` built a doctor context without the platform directory record the dream status view now needs; they pass it, with their assertions unchanged.
- `bunx tsc --noEmit -p .`, `bun run lint` (warnings only), `bun run fmt:check`, `bun run check:paths:strict`: exit 0.
- `bun run boundaries:check -- --base HEAD`: `boundaries: ok`. `bun run boundaries:catalogue`: `RESULT pass` twice.
- `bun scripts/cli-surface.ts --check`, `bun scripts/mcp-surface.ts --check`, `bun scripts/plugin-surface.ts --check`, `bun scripts/store-golden.ts --check`: exit 0.
- `bun run catalog:check`, `bun run pack:check` (2467 paths), `bun run check:hermes-scan` (the documented install is `safe`), `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`: exit 0.
- `PATH="$PWD/scripts:$PATH" python3 -m unittest discover -s tests/python`: 232 tests, OK, 2 skips (both Windows only).
- `openspec validate decision-model-and-claims-doors --strict`: valid, with no archive note.
- The wire test of the base passes with the goldens of the result, which are byte-identical to the base's; the `output of the seven leaves` describe passes on a copy of the base with the command test and fixtures overlaid.
- The OpenClaw bundle rebuilt with the pinned Bun in a clean copy is byte-identical to the tracked bundle. It grows because the kernel doors it loads now hold the lowered facts (the untrusted-source fence and facts, the similarity primitives, the neutralizer, the stance primitives, the schema vocabulary, the health defaults, the log event kinds and the signal sign), all files of declared kernel modules.
- `bun run boundaries:update -- --base HEAD`, `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build` and `bun run sync-plugin-mirrors` were run on the result.

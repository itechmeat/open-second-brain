# Design

## Context

From the repository root, with dependencies installed, run

    bun -e 'import {CLI_COMMAND_MANIFEST as c} from "./src/cli/command-manifest.ts"; import {buildToolTable as b} from "./src/mcp/tools.ts"; import {TOOL_SCOPES as s} from "./src/mcp/tool-contract.ts"; const n=a=>a.reduce((v,x)=>v+1+n(x.commands??[]),0); console.log(n(c.commands),s.map(k=>[k,b(k).length]))'

On 2026-12-13 the reference surfaces have 391 command nodes below the root, including namespaces, and 129 full, 6 writer and 129 catalog tools. Catalog counts callable tools. Record changed measurements and use the current base as the reference.

## Goals / Non-Goals

Make an existing owner's registrations independently editable on each surface. Preserve public imports, behaviour and the timing format consumed by Bun. No source file changes location.

## Decisions

### Decision 1. Ownership

Use the planned names of `docs/module-catalogue.json` and the subjects and future splits in `docs/module-catalogue.md`. The table assigns registrations, including subjects still in flat roots. It assigns no handler files.

Each populated cell gives one file `src/<surface>/registrations/<owner>.ts` with the complete owner path below `registrations/`. Supply `core/` before each owner except `cli` and `mcp`. CLI words are children of `brain` unless a leading slash starts at the root. Slashes separate levels. Descendants inherit the nearest assignment. MCP words take `brain_` unless a leading slash gives the whole name. A dash means no file.

| Owner | CLI | MCP |
| --- | --- | --- |
| paths | /index /version | /second_brain_query |
| graph | mcp-landscape | mcp_landscape |
| store | /store /state log payload state | - |
| brain/policy | /vault freeze unfreeze permissions settings set-primary protect unprotect privacy-marker-restamp | settings |
| brain/secrets | /secrets secret | secrets |
| audit | agent-query agent-diff attest receipts generation-reports continuity idea-lineage token-footprint context-receipts event-trace | observed_use agent_query agent_diff attestations receipts generation_reports idea_lineage token_impact context_receipts event_trace |
| decision-model | /decision-model | - |
| claims | truth facts dead-end label attr schema entity claims tension design-note | entity claims truth dead_ends labels tension design_note derive_fact /schema_inspect /schema_apply_mutations |
| rules | audit feedback apply-evidence intent-review retention reject merge lifecycle expire rules standing-rules extract-signals signal lessons | audit feedback apply_evidence expire intent_review retention review_candidates extract_signals lifecycle rules |
| brain/notes | note writes tiers scan-inline session panel note-lifecycle scaffold-stub note-history apply-markers pending | note writes write_destinations tiers write_session create_note update_note append_note write_batch note_lifecycle scaffold_stub note_history |
| sources | forget-source batch-plan pre-extract extract distill capture telegram-capture inbox-drain | intake_entities ingest_source search_by_source delete_by_source ingest_batch_plan distill_source research_report |
| brain/portability | /vault/profile project codec source export sources graph-export graph-import bank-export bank-import okf-export okf-import knowledge-pack | switch_vault sources |
| brain/link-graph | backlinks links bridges clusters co-occurrence hallways repair-lane orphan-repair unlinked synthesise moc-audit | backlinks unlinked_mentions bridges clusters moc_audit |
| search | /search changes query activation file-context benchmark tune sgrep bench recall-telemetry knowledge-gaps | changes query benchmark tune recall_telemetry retrieval_plan knowledge_gaps recall_feedback recall_gate search search_expand eval file_context |
| snapshots | snapshot rollback | - |
| store-migration | /store/move-into-vault /state/migrate /state/rollback migrate-store | - |
| dream | /dream dream | dream dream_owner |
| topics | /topic | topic |
| commitments | intention trigger ideas decision recurrence obligation agenda | intention trigger idea_discovery recurrence decision obligation agenda pledge intake_pledges |
| board | board | board |
| pulse | pulse | pulse |
| view | /view | - |
| surface | skill-proposals procedural-memory procedural-graph | skill_proposals skill_rewrite_status procedural_memory procedural_graph /list_skills /get_skill /skills_attach |
| upkeep | hygiene refresh watchdog maintenance storage semantics-backfill vitals health-baseline dead-letters page-dedup lint validate actions | hygiene maintenance storage watchdog |
| repairs | repair | - |
| delivery | digest monthly pin unpin anticipate foresight morning-brief scan-citations handoff profile deep-synthesis diarize context-pack context-presets pre-compact-extract post-compact-audit attention-flows status today summary timeline evolution stale daily weekly | status stale_scan pinned_context context context_pack context_presets pre_compress_pack pre_compact_extract anticipatory_context brief analytics foresight deep_synthesis diarize context_pack_outcome |
| brain/doctor | doctor health history | doctor health |
| machine | /status /export-config | /second_brain_status |
| brain/sessions | /aider /discipline import-session session-hook import-claude-memory authored-at-backfill session-summary session-grep session-describe session-expand | session_grep session_describe session_expand memory_bridge session_summary session_checkpoint |
| maintenance | /update upgrade | - |
| project-history | /partner git architect | codegraph_report |
| install | /init /setup /doctor /onboarding /install-cli /install /bootstrap /uninstall init | /vault_health /second_brain_wiring |
| pages | explorer board/open pulse/open pulse/watch | - |
| serving | /mcp/token /mcp/shared | route_metrics |
| cli | /help /completions /tool-call /mcp /brain | - |
| mcp | - | /second_brain_capabilities artifact_get /tool_hydrate |

This gives 35 CLI and 27 MCP registration files. `src/cli/store-move.ts` delegates the move to `core/store-migration`. Hypothesis 4 in `docs/module-catalogue.md` assigns protocol route latency to `core/serving`.

A shared namespace owns its description and flags. It contains no copy of another owner's child. Assign additions on a newer base by the exposed operation and catalogue, retire absent names and record the differences.

### Decision 2. Original positions

Give each contribution its original zero-based position among siblings at its full parent path, or in the complete unfiltered tool table. Keep positions with their registrations. Reject negative or non-integer positions and ties within a sequence before sorting. Merge by increasing position within each sequence, independently of import order. Preserve intact subtrees in their original order. Positions never enter returned objects. No global name sequence, directory scan or alphabetical ordering.

Keep manifest exports at their existing path. Preserve object key order, omitted fields, flag order, freezing, explicit versus inherited JSON and lazy dispatch. Move the literal census `TEXT` entries with the help text for `brain log` and `brain profile`.

### Decision 3. Definitions and membership

Register definitions individually by stable name when an array spans owners. For example `FEEDBACK_TOOLS` supplies rules, dream, notes and audit. Preserve each definition and handler pairing. Retain the pulse description checked in `brain-tools.ts`.

Keep the five inline `ToolDefinition` objects and their `name:` declarations in `src/mcp/tools.ts` for `second_brain_capabilities`, `second_brain_status`, `second_brain_query`, `vault_health` and `brain_artifact_get`. Pass a local array of these definitions to the composer at table assembly. Registrations reference definitions by `tool:`. Use no `name:` declarations under `src/mcp/registrations/`, reverse import of `tools.ts` or second inventory in composition.

The visibility census scans `name:` literals and constants in files importing note-content primitives and their immediate importers. `listVaultPages` qualifies `tools.ts`. Moving those definitions loses five entries, while declaring names beside imports from mixed families can add unrelated tools. Preserve the exact census population of 89 and its registry.

Derive frozen `BRAIN_TOOLS` by original membership in table order. `src/mcp/registrations/mcp.ts` owns the `tool_hydrate` factory entry at its original table position. Filter writer scope in table order before instantiation, excluding that entry. For each full or catalog `buildToolTable` call, invoke its `buildHydrateTool` once with a callback returning the completed table including itself. No separate append in `tools.ts`. Catalog hides tools on its returned view only, advertising the writer set, diagnostic and hydrate subject to existing hidden marks.

Keep writer membership and its separate original `WRITER_SET` position with each tool. Recall and minimal use that prefix followed by their respective additions in original window order. Preserve profile definitions, freezing, defaults and override logic in `profiles.ts`. Effective exposure and raw window order need separate comparisons.

### Decision 4. Timing preparation

Use `scripts/test-timings.ts` for portable fold and stage operations. The wrappers pass the platform and optional run ID to `.github/scripts/test-timings.sh`. Default to the latest successful push to main in `ci.yml` and download `<platform>-timings-*`. Combine available shards into normalized raw measurements without filtering by tracked paths. Only staging filters the replayed map to tracked paths. A selected subset is valid. No artifacts or an empty combined map is an error. Never synthesize samples for unmeasured tests.

Validate the entire fold before publishing a single immutable run file. Preserve the decimal ID as text. Compare canonical bytes on retry and publish without overwriting a concurrent winner. Never update the starting maps.

Stage from the checked-out revision. Require a valid platform base. A missing run directory means zero runs. Inspect every entry in an existing directory without following links. Accept only regular files named with a canonical positive decimal ID followed by `.json`. Reject unexpected entries, unreadable data and invalid maps before publishing anything. For both operations reject absolute paths, empty components, dot segments and keys outside `tests/` or without the `.test.ts` suffix. Allow nested tests.

Replay runs by increasing `BigInt` ID. Set an unknown weight to its first sample and otherwise use integer division of `BigInt(old) + BigInt(sample) + 1n` by `2n`. Convert the result back to a number. Keep only exact normalized keys listed by `git ls-files -z -- 'tests/*.test.ts'` after replay. Fail on inventory errors. Serialize both operations as version 1 JSON with `version` before `files`, sorted paths, two-space indentation and one final LF.

Use one staging implementation for the merged `affected-tests` selector and shard jobs. Before any timing-based cut, supply the selector with the staged map for each platform it plans, through its timing input or a call to the same staging function. Preserve its selection, balancing, unknown-weight fallback and shard assignments. Never read a bare base as effective weights, use a mutable cache or repartition a selected shard. Documentation-only runs need no timing input. Daily and pre-release runs use the same preparation for the full suite.

Each executing shard stages the same platform and revision into its own temporary input. Preserve the merged jobs' timing flags, artifact names and uploads. Give Bun only a writable copy for `--timings` and `--update-timings`. Where Linux checks for unchanged output, compare against a pristine staged copy. Upload only actual measurements and check Linux coverage exactly once per expected test against the selected set or the full inventory as appropriate.

### Decision 5. Integration

Record the registration locations, the selection rules and both timing procedures in the repository guidance at its root. Apply the Windows start-up smoke threshold independently on both platforms. If either new test file takes more than 5000 ms on a platform, run `.github/scripts/<platform>-timings.sh <run-id>` once for that platform and run. Exactly 5000 ms does not qualify.

Add new packed source paths to `package-files.txt`, retaining existing size ceilings and optional entries. `package.json` already ships `src/`.

For concurrent edits reapply the split to the current registrations, preserving new names, definitions and positions. Union valid census and packed paths. Preserve unrelated changes to guidance, scripts, CI jobs and tests. Retain any last starting-map refresh before transition, convert pending old-style folds from their original runs once and union subsequent run files. Recheck the combined tree.

## Risks / Trade-offs

Run files accumulate. A future compaction would need to identify exactly which samples it consumed. This change does no compaction.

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
| audit | agent-query agent-diff attest receipts generation-reports continuity idea-lineage token-footprint context-receipts event-trace | observed_use agent_query agent_diff attestations receipts route_metrics generation_reports idea_lineage token_impact context_receipts event_trace |
| decision-model | /decision-model | - |
| claims | truth facts dead-end label attr schema entity claims tension design-note | entity claims truth dead_ends labels tension design_note derive_fact /schema_inspect /schema_apply_mutations |
| rules | audit feedback apply-evidence intent-review retention reject merge lifecycle expire rules standing-rules extract-signals signal lessons | audit feedback apply_evidence expire intent_review retention review_candidates extract_signals lifecycle rules |
| brain/notes | note writes tiers scan-inline session panel note-lifecycle scaffold-stub note-history apply-markers pending | note writes write_destinations tiers write_session create_note update_note append_note write_batch note_lifecycle scaffold_stub note_history |
| sources | forget-source batch-plan pre-extract extract distill capture telegram-capture inbox-drain | intake_entities ingest_source search_by_source delete_by_source ingest_batch_plan distill_source research_report |
| brain/portability | /vault/profile project codec source export sources graph-export graph-import bank-export bank-import okf-export okf-import knowledge-pack | switch_vault sources |
| brain/link-graph | backlinks links bridges clusters co-occurrence hallways repair-lane orphan-repair unlinked synthesise moc-audit | backlinks unlinked_mentions bridges clusters moc_audit |
| search | /search changes query activation file-context benchmark tune sgrep bench recall-telemetry knowledge-gaps | changes query benchmark tune recall_telemetry retrieval_plan knowledge_gaps recall_feedback recall_gate search search_expand eval file_context |
| snapshots | snapshot rollback | - |
| store-migration | /state/migrate /state/rollback migrate-store | - |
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
| serving | /mcp/token /mcp/shared | - |
| cli | /help /completions /tool-call /mcp /brain | - |
| mcp | - | /second_brain_capabilities artifact_get /tool_hydrate |

A shared namespace owns its description and flags. It contains no copy of another owner's child. Assign additions on a newer base by the exposed operation and catalogue, retire absent names and record the differences.

### Decision 2. Original positions

Give each contribution its original zero-based position among siblings at its full parent path, or in the complete unfiltered tool table. Keep positions with their registrations. Merge by increasing position within each sequence, independently of import order. Preserve intact subtrees in their original order. Positions never enter returned objects. No global name sequence, directory scan or alphabetical ordering.

Keep manifest exports at their existing path. Preserve object key order, omitted fields, flag order, freezing, explicit versus inherited JSON and lazy dispatch. Move the literal census `TEXT` entries with the help text for `brain log` and `brain profile`.

### Decision 3. Definitions and membership

Register definitions individually by stable name when an array spans owners. For example `FEEDBACK_TOOLS` supplies rules, dream, notes and audit. Preserve each definition and handler pairing. Inline definitions in `tools.ts` can receive their existing local implementations without a reverse import. Retain the pulse description checked in `brain-tools.ts`.

Derive frozen `BRAIN_TOOLS` by original membership in table order. Writer scope filters that complete order before hydration. Other scopes append a fresh hydrate tool closing over the complete table including itself. Catalog hides tools on its returned view only, advertising the writer set, diagnostic and hydrate subject to existing hidden marks.

Keep writer membership and its separate original `WRITER_SET` position with each tool. Recall and minimal use that prefix followed by their respective additions in original window order. Preserve profile definitions, freezing, defaults and override logic in `profiles.ts`. Effective exposure and raw window order need separate comparisons.

### Decision 4. Timing preparation

The wrappers pass their platform to `.github/scripts/test-timings.sh`. Keep the optional run ID, default lookup of the latest successful push to main in `ci.yml` and download of `<platform>-timings-*`. Combine available shards before filtering by tracked paths. Reject malformed inputs before publishing a run file. A successful fold never rewrites a starting map.

The existing fold averages the prior and measured durations. This depends on order. Replay the independent files by exact integer ID using the timing requirements in the spec. Restrict output to the exact normalized keys from `git ls-files -z -- 'tests/*.test.ts'`. Reject absolute paths, traversal, empty components and keys outside the test path format.

Use `scripts/test-timings.ts` for portable preparation. Both CI jobs stage from the same revision into their existing temporary filenames. Preserve `--timings`, `--update-timings`, artifact names, uploads and Linux coverage. Compare Linux output against a separate pristine staged copy. Replace the literal copy assertion and the obsolete starting-map existence check in `tests/scripts/ci-validate-shards.test.ts` with checks of staging, consumption and effective tracked entries.

### Decision 5. Integration

Update `CLAUDE.md` for registration locations and both timing procedures. Apply the start-up smoke precedent of more than 5000 milliseconds per new test file on Windows. Run `.github/scripts/windows-timings.sh <run-id>` once if either new file exceeds it. For diverging Linux shard summaries run `.github/scripts/linux-timings.sh <run-id>` once.

Add new packed source paths to `package-files.txt`, retaining existing size ceilings and optional entries. `package.json` already ships `src/`.

For concurrent edits reapply the split to the current registrations, preserving new names, definitions and positions. Union valid census and packed paths. Preserve unrelated changes to guidance, scripts, CI jobs and tests. Retain any last starting-map refresh before transition, convert pending old-style folds from their original runs once and union subsequent run files. Recheck the combined tree.

## Risks / Trade-offs

Run files accumulate. A future compaction would need to identify exactly which samples it consumed. This change does no compaction.

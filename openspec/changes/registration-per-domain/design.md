# Design

## Context

Measure from the repository root with Bun. On 2026-12-13 this prints 391 commands and tool counts of 129 full, 6 writer and 129 catalog. Count every command node below the root, including namespaces. Record any drift and use the current base for comparison.

```sh
bun -e 'import {CLI_COMMAND_MANIFEST as c} from "./src/cli/command-manifest.ts"; import {buildToolTable as b} from "./src/mcp/tools.ts"; import {TOOL_SCOPES as s} from "./src/mcp/tool-contract.ts"; const n=a=>a.reduce((v,x)=>v+1+n(x.commands??[]),0); console.log(n(c.commands),s.map(k=>[k,b(k).length]))'
```

## Goals / Non-Goals

Make an existing owner's registrations independently editable on each surface. Keep the public imports and the handlers in place. Keep Bun's timing input and the shard uploads compatible.

## Decisions

### Decision 1. Ownership

Use the planned names of `docs/module-catalogue.json` and the subjects and future splits in `docs/module-catalogue.md`. The table decides ownership of registrations only, including mixed handler arrays and subjects still in flat roots. It makes no claim on the source files themselves.

Each populated cell gives one file `src/<surface>/registrations/<owner>.ts`, with the complete owner path below `registrations/`. In the first column supply the prefix `core/` except for `cli` and `mcp`. In the CLI column bare words are children of `brain`, a leading slash starts at the root and a slash separates levels. Descendants inherit the nearest assignment. In the MCP column supply `brain_` except where a leading slash gives the whole name. A dash means no file.

| Owner | CLI | MCP |
| --- | --- | --- |
| paths | /index /version project | /second_brain_query |
| graph | mcp-landscape | mcp_landscape |
| store | /store /state log changes payload state | changes |
| brain/policy | /vault freeze unfreeze permissions settings protect unprotect privacy-marker-restamp | settings |
| brain/secrets | /secrets secret | secrets |
| audit | agent-query agent-diff attest receipts audit generation-reports continuity idea-lineage token-footprint context-receipts event-trace | observed_use agent_query agent_diff attestations receipts audit generation_reports idea_lineage token_impact context_receipts event_trace |
| decision-model | /decision-model | - |
| claims | truth facts dead-end label attr schema entity claims tension design-note | entity claims truth dead_ends labels tension design_note derive_fact /schema_inspect /schema_apply_mutations |
| rules | feedback apply-evidence intent-review retention reject merge lifecycle expire rules standing-rules extract-signals signal lessons | feedback apply_evidence expire intent_review retention review_candidates extract_signals lifecycle rules |
| brain/notes | note writes tiers scan-inline session panel note-lifecycle scaffold-stub note-history apply-markers pending | note writes write_destinations tiers write_session create_note update_note append_note write_batch note_lifecycle scaffold_stub note_history |
| sources | source forget-source batch-plan pre-extract extract distill capture telegram-capture inbox-drain | intake_entities ingest_source search_by_source delete_by_source ingest_batch_plan distill_source research_report |
| brain/portability | /vault/profile export sources graph-export graph-import bank-export bank-import okf-export okf-import knowledge-pack | switch_vault sources |
| brain/link-graph | backlinks links bridges clusters co-occurrence hallways repair-lane orphan-repair unlinked synthesise moc-audit | backlinks unlinked_mentions bridges clusters moc_audit |
| search | /search query activation file-context benchmark tune sgrep bench recall-telemetry knowledge-gaps | query benchmark tune recall_telemetry retrieval_plan knowledge_gaps recall_feedback recall_gate search search_expand eval file_context |
| snapshots | snapshot rollback | - |
| store-migration | /state/migrate /state/rollback migrate-store | - |
| dream | /dream dream | dream dream_owner |
| topics | /topic | topic |
| commitments | intention trigger ideas decision recurrence obligation agenda | intention trigger idea_discovery recurrence decision obligation agenda pledge intake_pledges |
| board | board | board |
| pulse | pulse | pulse |
| view | /view | - |
| surface | skill-proposals procedural-memory procedural-graph | skill_proposals skill_rewrite_status procedural_memory procedural_graph /list_skills /get_skill /skills_attach |
| upkeep | hygiene refresh watchdog maintenance storage semantics-backfill health-baseline vitals dead-letters page-dedup lint validate actions | hygiene maintenance storage watchdog |
| repairs | repair | - |
| delivery | digest monthly pin unpin anticipate foresight morning-brief scan-citations handoff profile deep-synthesis diarize context-pack context-presets pre-compact-extract post-compact-audit attention-flows today summary timeline evolution stale daily weekly | stale_scan pinned_context context context_pack context_presets pre_compress_pack pre_compact_extract anticipatory_context brief analytics foresight deep_synthesis diarize context_pack_outcome |
| brain/doctor | doctor status health history | doctor health status |
| machine | /status /export-config set-primary | /second_brain_status |
| brain/sessions | /aider /discipline codec import-session session-hook import-claude-memory authored-at-backfill session-summary session-grep session-describe session-expand | session_grep session_describe session_expand memory_bridge session_summary session_checkpoint |
| maintenance | /update upgrade | - |
| project-history | /partner git architect | codegraph_report |
| install | /init /setup /doctor /onboarding /install-cli /install /bootstrap /uninstall init | /vault_health /second_brain_wiring |
| pages | explorer board/open pulse/open pulse/watch | - |
| serving | /mcp/token /mcp/shared | route_metrics |
| cli | /help /completions /tool-call /mcp /brain | - |
| mcp | - | /second_brain_capabilities artifact_get /tool_hydrate |

If the base has gained names, assign new subjects by the operation the command or tool exposes, using the same catalogue, and record the additions. Retire absent names. A shared namespace owns its own description and flags. It contains no copy of a child's registration.

### Decision 2. Order comes from the original position

Give each contribution its original zero-based position among siblings at its full parent path, or in the complete unfiltered tool table. Keep positions in the owning file. Merge by increasing position at each parent and in the table, independently of import order. Internal ordering data never enters a returned object. Leave intact subtrees in their existing order. No global name sequence, directory scan, alphabetical sort or grouping by owner.

Keep the manifest helpers at their existing import path. Preserve flag order, explicit versus inherited JSON, omitted fields, freezing and lazy dispatch. Move the `TEXT` entries of the literal census with the help text for `brain log` and `brain profile`.

### Decision 3. Definitions and membership

Register existing definitions individually by stable name where an array spans owners. For example `FEEDBACK_TOOLS` supplies rules, dream, notes and audit. Preserve the actual definition and handler pairing. For inline tools in `tools.ts` supply local implementations to the registrations without a reverse import. Preserve the pulse description checked in `brain-tools.ts`.

Derive the frozen `BRAIN_TOOLS` subsequence by original membership, in full order. In `buildToolTable` take writer membership in table order before hydration. Otherwise append a fresh hydrate tool closing over that build's complete table, then apply catalog hiding to the returned view only. Catalog advertises the writer set, diagnostic and hydrate, respecting existing hidden marks.

The tool's file also holds its writer and profile membership. Give writer names a separate position in the old `WRITER_SET` order. Use that prefix for recall and minimal, then each profile's additions in its own original order. Keep the profile objects, defaults and override logic in `profiles.ts`. The profile snapshot checks effective exposure, so separately compare the raw windows.

### Decision 4. A fold adds a file

The two wrappers pass the platform to `.github/scripts/test-timings.sh`. Keep the optional run id, default lookup of the latest successful push to main and download of `<platform>-timings-*`. Combine the available shards before filtering by tracked paths. The run path in the spec identifies one sample per run and platform even on a retry.

The committed `.github/windows-test-timings.json` and `.github/linux-test-timings.json` become fixed starting maps. The current fold averages each test's previous and new durations. This operation depends on order, so replay by exact integer id makes the result independent of merge order. Apply the spec's rounding at each step.

Stage with Bun in both jobs from the same revision, retaining the current temporary filenames. Keep a separate pristine staged copy for the Linux unchanged-output comparison. Replace the literal copy assertion in `tests/scripts/ci-validate-shards.test.ts` with coverage of the actual stage and consumption on both systems.

### Decision 5. Integration

Update `CLAUDE.md` where it locates runnable commands and explains both folds. Use more than five seconds on Windows as the concrete reading of “more than a few seconds” for this change. Keep the separate Linux trigger of diverging shard times.

For concurrent edits take the current base and reapply the split to its registrations, retaining additions and positions. Reconcile census paths by union of still valid entries. Preserve unrelated guidance, job steps, test selection and assertions when merging the timing instructions, scripts, CI and tests. Carry forward any last pre-transition base refresh, convert pending old-style folds from their original runs once, and union new run paths. Repeat the affected gates on the combined tree.

## Risks / Trade-offs

Run files accumulate. Keeping independent samples makes replay reproducible and avoids a shared index. A future compaction would need to identify exactly which samples it consumed. This change does no compaction.

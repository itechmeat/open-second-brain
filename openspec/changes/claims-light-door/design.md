# Design

## Context

The claims module is declared with one door. Its importers outside the module load the door by a literal dynamic import at their point of use or import types from it. The door's eager closure is 308 files: 13 of its 44 files load at most 26 files each, the store and log foundation most writers share is 160 to 220, and the claim report, the entity registry and the labels stand on top of it. 15 module files are loaded by no other file than the door.

The importers on hot paths are the two hook entries `active-inject` and `subagent-inject`, which read `listDeadEnds`, and the two composers of the rule writers' caller value, `openRulePolicy` of the commands and `ruleClaimsOperations` of the tools, which read 14 operations.

## Decisions

1. **The door** holds `export { openClaims } from "./open.ts"`, the types of the opener and the 37 type names of the inventory. It holds no value besides the opener, so its eager closure is the door and the opener.
2. **The opener** takes no context: every claims operation receives its vault, store, identity and policy as parameters already, so the handle holds no state and needs no close. Each member is the identical binding of its file. The memos the contract page lists stay where they are, one per process, whatever handle reaches them.
3. **Groups follow the callers.** A group is loaded whole, so it holds files its callers read together. The dead ends, the attributes, the derived facts, the design notes, the claim graph and the claim ledger are each a group of one operation file, because a caller reads them alone. `guards` holds the four small checks only the rule writers read, `entityScope` the three leaf files a bridge accept reads, and `entityIndex` stands apart from `entityLexicon` because the rule writers read the index and no lexicon. `labelSuggest` and `tensionVerdicts` are groups of their own because they alone load the decision model, as the extraction prefilter of the rules handle does. Their files import its door by name; inside a group loaded on demand that adds no file to a route which asks for no suggestion or verdict, and the test selection follows the names they read instead of the whole door.
4. **Facts of a kernel.** Four values and one type the door exported are declared by `core/text` and `core/paths`. They are no member of a group: the label command and tool and the schema command take them from the kernel door. The files of the module do the same, so no file of the module imports `schema-vocab.ts`, which only forwards. Outside the module a type import of `src/core/upkeep/page-lint.ts` and tests name it, so no route loads it.
5. **Call sites.** One form: the groups of the names a site reads, `await (await import("<door>")).openClaims().groups(...)`, bound to `claims` or destructured. The truth command and tool, whose operations read different groups, bind the handle once and call its group methods. A handler loads a group once the command line or the operation name is accepted and before the operation reads it; a check of one operation's own values may follow the load, and the tension command and tool and `brain_claims`, whose operations share one group, load it before they check the operation name (a `verify` of tensions loads `tensionVerdicts` in its own branch): each entity subcommand and each operation of the truth command and tool loads its own groups, an ingest of facts loads the ledger, an attribute read loads no schema pack, and a label read opens no handle, since its reader is a kernel fact. A bound group is never passed on whole.
   Four composers load more than one call may read, because they answer a contract that names every member up front: the caller value of the rule writers holds the 14 operations of `RuleClaimsPort`, the inline scan holds the derived-fact operations before it knows whether a note has a fact marker, the marker write-back holds the attribute operations before it knows whether a note has a `set` marker, and the submit of a write session holds the schema pack read before the kind of the session is known.
6. **Synchronous readers.** A synchronous helper takes the members it reads from the handler that awaits, typed as a `Pick` of a group interface: the views of `schema_inspect`, the tension reads of `brain_tension`, the graph resolver of `brain_claims` and the refusal of an entity merge. The ports of other modules (`RuleClaimsPort`, `BridgeAcceptPort`, the notes ports and the reader of the hook library) name the group member instead of the door's export.
7. **The write session.** `submitToSession` and `dispatchSubmit` stay synchronous and read `loadSchemaPack` from the `policy` value they already take. `requireSessionSubmitPolicy` refuses a missing value, or one without `checkWriteBinding` or `loadSchemaPack`, with a `TypeError` naming the member before any read or write. `approveSession` and `submitToPanelSession` validate no artifact and keep the narrower value. `sessionSubmitOperations` of the command helpers and of the tool helpers composes the two members at the demand point.
8. **Two files, compensated.** `brain session submit` gains the claims door and its opener and loses two files that only forward: `src/core/claims/schema-vocab.ts` and `src/core/brain/note-path.ts`, whose importers on that route (`schema-pack.ts`, `schema-pack-store.ts`, `property-pushdown.ts` and `reference-privacy.ts`) now import the kernel door. Its figure does not change. The submit of `brain_write_session` gains the same two files in the server, which still loaded both forwarding files through five other importers; `indexer.ts`, `config-template.ts`, `marker-writeback.ts`, `note-title-resolver.ts` and `admin-policy-tools.ts` import the kernel doors now too, so its figure does not change either and the other server routes load two files fewer. The other two commands load no claims file of this edge at all.

## Groups

Each group method loads exactly its files. The figure after each file is the size of its load set, the count of its `route` line in `bun run boundaries:measure -- --compare`.

| Group | Interface | Members | Files |
| --- | --- | --- | --- |
| `schemaPack` | `ClaimsSchemaPackGroup` | 5 | `schema-pack.ts` 179, `schema-pack-store.ts` 157 |
| `schemaAdmin` | `ClaimsSchemaAdminGroup` | 21 | `schema-admin.ts` 229, `schema-integrity.ts` 215, `schema-mutate.ts` 218, `schema-report.ts` 214 |
| `deadEnds` | `ClaimsDeadEndsGroup` | 3 | `dead-ends.ts` 218 |
| `attributes` | `ClaimsAttributesGroup` | 5 | `attributes.ts` 163 |
| `labels` | `ClaimsLabelsGroup` | 3 | `labels.ts` 235 |
| `labelSuggest` | `ClaimsLabelSuggestGroup` | 2 | `label-suggest.ts` 288 |
| `derivedFacts` | `ClaimsDerivedFactsGroup` | 3 | `derived-fact.ts` 162 |
| `designNotes` | `ClaimsDesignNotesGroup` | 3 | `design-note.ts` 233 |
| `claimGraph` | `ClaimsClaimGraphGroup` | 8 | `claim-graph.ts` 219 |
| `tensions` | `ClaimsTensionsGroup` | 9 | `tensions.ts` 223 |
| `tensionVerdicts` | `ClaimsTensionVerdictsGroup` | 1 | `tension-verdicts.ts` 270 |
| `ledger` | `ClaimsLedgerGroup` | 7 | `truth/store.ts` 210 |
| `truth` | `ClaimsTruthGroup` | 10 | `truth/aggregate.ts` 24, `truth/claim-events-report.ts` 250, `truth/collision.ts` 1, `truth/conflicts.ts` 28, `truth/contamination.ts` 26, `truth/events-window.ts` 71, `truth/stated-claims.ts` 231 |
| `guards` | `ClaimsGuardsGroup` | 5 | `truth/correction-policy.ts` 1, `truth/merge-guard.ts` 26, `truth/validity.ts` 1, `entities/frontmatter-tier-merge.ts` 70 |
| `entityNames` | `ClaimsEntityNamesGroup` | 13 | `entities/canonical.ts` 23, `entities/person-variants.ts` 1 |
| `entityScope` | `ClaimsEntityScopeGroup` | 7 | `entities/page-scope.ts` 3, `entities/status-scope.ts` 2, `entities/types.ts` 1 |
| `entityIndex` | `ClaimsEntityIndexGroup` | 3 | `entities/index-builder.ts` 223 |
| `entityLexicon` | `ClaimsEntityLexiconGroup` | 7 | `entities/lexicon.ts` 220, `entities/person-nicknames.ts` 220 |
| `entities` | `ClaimsEntitiesGroup` | 13 | `entities/label-hygiene.ts` 228, `entities/registry.ts` 234, `entities/semantic-dedup.ts` 226 |
| `entityMerge` | `ClaimsEntityMergeGroup` | 4 | `entities/page-merge.ts` 230 |
| `extraction` | `ClaimsExtractionGroup` | 3 | `fact-extract.ts` 229 |
| `decomposition` | `ClaimsDecompositionGroup` | 4 | `atomic-facts.ts` 26, `truth/ingest.ts` 232 |
| `beliefs` | `ClaimsBeliefsGroup` | 3 | `belief-semantic.ts` 12 |

## Contract additions and removals

- Removed from the door's exports: the 146 values. 142 stay reachable as a member of exactly one group under the same name, the identical binding; `readLabels`, `normalizeSchemaToken`, `SCHEMA_VOCAB_CATEGORIES` and `isKnownSchemaToken`, with the type `BrainSchemaVocabulary`, are reachable from the kernel door that declares each.
- Added: the value `openClaims`; the types `ClaimsHandle`, `ClaimsGroups`, `ClaimsGroupName`, `ClaimsGroupsOf` and the 23 group interfaces.
- Notes: `submitToSession` and `dispatchSubmit` require `loadSchemaPack` in their policy value. `validateArtifactForSession`, which reads it, is private to its file: `submitToSession` was its one caller.

## Route pins

The route and hook tests pin each traced figure as a ceiling. Measured on the head; the base figures stand in the evidence.

| Route | Pin |
| --- | --- |
| CLI `bridges accept`, `bridges list`, `moc-audit`, `inbox-drain` | 636, 633, 447, 568 |
| CLI `session submit`, `session approve`, `panel submit` | 427, 423, 423 |
| CLI `scan-inline`, `apply-markers`, `note-lifecycle move`, `page-dedup --apply` | 482, 428, 694, 401 |
| CLI `pending list`, `pending list --lane notes`, `pending apply` of a `sig-` id, of a page, as a preview | 425, 401, 430, 406, 401 |
| CLI `claims`, `schema report`, `dead-end list`, `design-note`, `tension list` | 342, 656, 401, 478, 363 |
| CLI `entity set`, `entity list`, `entity list --status`, `entity lexicon rebuild`, `entity merge --dry-run` | 420, 420, 421, 407, 413 |
| CLI `label --show`, `label` assign, `attr --show`, `attr` assign | 334, 418, 325, 378 |
| CLI `truth ingest`, `sweep`, `events` | 404, 404, 487 |
| CLI `truth slots`, `conflicts`, `aggregate`, `collisions`, `state` | 429 each |
| CLI `facts decompose`, with `--ingest` | 352, 354 |
| CLI `feedback`, `reject`, `merge`, `lifecycle`, `expire`, `extract-signals`, `lessons` | 478, 482, 463, 470, 460, 491, 464 |
| CLI `apply-evidence`, `retention`, `audit`, `rules`, `standing-rules`, `signal`, `note` | 363, 393, 363, 335, 408, 396, 457 |
| MCP `brain_claims`, `brain_dead_ends`, `brain_tension`, `brain_entity`, `brain_labels` show | 1656, 1656, 1655, 1655, 1653 |
| MCP `brain_truth` ingest, events | 1655, 1666 |
| MCP `brain_truth` slots, conflicts, aggregate, collisions, state | 1660 each |
| MCP `brain_design_note`, `schema_inspect` | 1662, 1658 |
| MCP `brain_bridges` accept, list; `brain_moc_audit` | 1656, 1653, 1653 |
| MCP `brain_trigger` scan, `brain_hygiene` refresh, `brain_hygiene` apply, `brain_scaffold_stub` write, `brain_ingest_source` | 1663, 1661, 1663, 1664, 1661 |
| MCP `brain_expire`, `brain_extract_signals` | 1663, 1682 |
| MCP `brain_write_session` submit | 1656 |
| MCP `brain_feedback`, `brain_apply_evidence`, `brain_retention`, `brain_audit`, `brain_lifecycle`, `brain_rules`, `brain_note` | 1657, 1656, 1655, 1655, 1661, 1655, 1653 |
| Hooks `active-inject`, `subagent-inject` at a sub-agent start, `subagent-inject` after a tool, `session-capture` | 942, 677, 674, 657 |
| The other 20 hook rows | 74 to 566, in `tests/hooks/hook-load-pins.test.ts` |

## Load points

The door's own load point gains `src/core/claims/open.ts` and loses 307 files: an accepted load (`accepted-loads.json`). The opener names 43 files by literal dynamic imports, each a new load point. No other load point gains a file.

A route that opened the door on the base and still opens it gains the opener and loses every file of the groups it does not read. Since 15 files of the module were reachable through the door alone, in 14 different groups, and no route reads all of those groups, every such route loads fewer files than before. A read of labels opens it no more. `brain session submit` and the submit of `brain_write_session` open it for the first time; their figures are unchanged, as Decision 8 states.

## Censuses

`tests/helpers/opener-forms.ts` reads the opener forms of any light door: a census names each door by its label, its opener and the test of its specifier, and every followed and refused form holds for each: the refusal of a chained, optional, asserted or computed use of a member or of its alias, of a pattern with a default or a rest element, and of one alias for two members included. It replaces the recogniser of the rules door alone.

1. **Two doors in one file.** Both censuses resolve a name per file. A name bound through the openers of two doors would read the members of one through the other, so it is refused, whether it stands for a group, a handle, a member, an opener or the module of a door.
2. **The door destructured in a second statement.** The visibility census followed `const door = await import("<claims door>"); const { a } = door;` for the claims door. The shared recogniser refuses a door read as a whole value, as it did for the rules door, so the form is refused now and no real file uses it.
3. **An opener is no caller.** The opener names its members to forward them. The census of durable writes resolves a caller through the opener to the file that defines the member, and counts no call from the opener itself; otherwise a group of one file that holds a reader and a writer would list the opener as a reader above the write.
4. **Ports.** A member of `RuleClaimsPort` is read as `Claims<Name>Group["<member>"]` and a pick of the notes ports as `Pick<Claims<Name>Group, "<member>">`. A member the claims opener does not forward, one written in another form, and a claims group named in the notes ports outside a `Pick` of literal names fail the census, as those of the rules door and of `RulePolicyPort` do.

The table, the populations and the registry are unchanged. Against the census of the base tree, no row loses a handler or a read, and 9 rows gain the handler `sessionSubmitOperations`, the composer of Decision 7.

## Stop rules

- Any traced route or hook loads more files than on the base.
- Any census table, population or surface snapshot differs.
- A group member is not the binding its file declares.

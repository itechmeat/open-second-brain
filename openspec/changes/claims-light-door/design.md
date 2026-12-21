# Design

## Context

The claims module is declared with one door. Its importers outside the module load the door by a literal dynamic import at their point of use or import types from it. The door's eager closure is 308 files: 13 of its 44 files load at most 26 files each, the store and log foundation most writers share is 160 to 220, and the claim report, the entity registry and the labels stand on top of it. 15 module files are loaded by no other file than the door.

The importers on hot paths are the two hook entries `active-inject` and `subagent-inject`, which read `listDeadEnds`, and the two composers of the rule writers' caller value, `openRulePolicy` of the commands and `ruleClaimsOperations` of the tools, which read 14 operations.

## Decisions

1. **The door** holds `export { openClaims } from "./open.ts"`, the types of the opener and the 37 type names of the inventory. It holds no value besides the opener, so its eager closure is the door and the opener.
2. **The opener** takes no context: every claims operation receives its vault, store, identity and policy as parameters already, so the handle holds no state and needs no close. Each member is the identical binding of its file. The memos the contract page lists stay where they are, one per process, whatever handle reaches them.
3. **Groups follow the callers.** A group is loaded whole, so it holds files its callers read together. The dead ends, the attributes, the derived facts, the design notes, the claim graph and the claim ledger are each a group of one operation file, because a caller reads them alone. `guards` holds the four small checks only the rule writers read, `entityScope` the three leaf files a bridge accept reads, and `entityIndex` stands apart from `entityLexicon` because the rule writers read the index and no lexicon.
4. **Facts of a kernel.** Four values and one type the door exported are declared by `core/text` and `core/paths`. They are no member of a group: the label command and tool and the schema command take them from the kernel door. The files of the module do the same, so `schema-vocab.ts`, which only forwards, is loaded by no claims route.
5. **Call sites.** One form: the groups of the names a site reads, `await (await import("<door>")).openClaims().groups(...)`, bound to `claims` or destructured. Each entity subcommand loads its own group instead of receiving the whole door. A bound group is never passed on whole.
6. **Synchronous readers.** A synchronous helper takes the members it reads from the handler that awaits, typed as a `Pick` of a group interface: the views of `schema_inspect`, the tension reads of `brain_tension`, the graph resolver of `brain_claims` and the refusal of an entity merge. The ports of other modules (`RuleClaimsPort`, `BridgeAcceptPort`, the notes ports and the reader of the hook library) name the group member instead of the door's export.
7. **The write session.** `submitToSession` and `dispatchSubmit` stay synchronous and read `loadSchemaPack` from the `policy` value they already take. `requireSessionSubmitPolicy` refuses a missing value, or one without `checkWriteBinding` or `loadSchemaPack`, with a `TypeError` naming the member before any read or write. `approveSession` and `submitToPanelSession` validate no artifact and keep the narrower value. `sessionSubmitOperations` of the command helpers and of the tool helpers composes the two members at the demand point.
8. **Two files, compensated.** `brain session submit` gains the claims door and its opener and loses two files that only forward: `src/core/claims/schema-vocab.ts` and `src/core/brain/note-path.ts`, whose importers on that route (`schema-pack.ts`, `schema-pack-store.ts`, `property-pushdown.ts` and `reference-privacy.ts`) now import the kernel door. Its figure does not change. The other two commands load no claims file of this edge at all.

## Groups

Each group method loads exactly its files. The figure after each file is the size of its load set, the count of its `route` line in `bun run boundaries:measure -- --compare`.

| Group | Interface | Members | Files |
| --- | --- | --- | --- |
| `schemaPack` | `ClaimsSchemaPackGroup` | 5 | `schema-pack.ts` 179, `schema-pack-store.ts` 157 |
| `schemaAdmin` | `ClaimsSchemaAdminGroup` | 21 | `schema-admin.ts` 229, `schema-integrity.ts` 215, `schema-mutate.ts` 218, `schema-report.ts` 214 |
| `deadEnds` | `ClaimsDeadEndsGroup` | 3 | `dead-ends.ts` 218 |
| `attributes` | `ClaimsAttributesGroup` | 5 | `attributes.ts` 163 |
| `labels` | `ClaimsLabelsGroup` | 5 | `labels.ts` 235, `label-suggest.ts` 237 |
| `derivedFacts` | `ClaimsDerivedFactsGroup` | 3 | `derived-fact.ts` 162 |
| `designNotes` | `ClaimsDesignNotesGroup` | 3 | `design-note.ts` 233 |
| `claimGraph` | `ClaimsClaimGraphGroup` | 8 | `claim-graph.ts` 219 |
| `tensions` | `ClaimsTensionsGroup` | 10 | `tensions.ts` 223, `tension-verdicts.ts` 219 |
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
- Added: the value `openClaims`; the types `ClaimsHandle`, `ClaimsGroups`, `ClaimsGroupName`, `ClaimsGroupsOf` and the 21 group interfaces.
- Notes: `submitToSession` and `dispatchSubmit` require `loadSchemaPack` in their policy value, and `validateArtifactForSession` takes it as a fourth parameter.

## Load points

The door's own load point gains `src/core/claims/open.ts` and loses 307 files: an accepted load (`accepted-loads.json`). The opener names 43 files by literal dynamic imports, each a new load point. No other load point gains a file.

A route that opens the door gains the opener and loses every file of the groups it does not read. Since 15 files of the module were reachable through the door alone, in 12 different groups, and no route reads all of those groups, every such route loads fewer files than before.

## Censuses

`tests/helpers/opener-forms.ts` reads the opener forms of any light door: a census names each door by its label, its opener and the test of its specifier, and every followed and refused form holds for each. It replaces the recogniser of the rules door alone.

1. **Two doors in one file.** Both censuses resolve a name per file. A name bound through the openers of two doors would read the members of one through the other, so it is refused, whether it stands for a group, a handle, a member or an opener.
2. **The door destructured in a second statement.** The visibility census followed `const door = await import("<claims door>"); const { a } = door;` for the claims door. The shared recogniser refuses a door read as a whole value, as it did for the rules door, so the form is refused now and no real file uses it.
3. **An opener is no caller.** The opener names its members to forward them. The census of durable writes resolves a caller through the opener to the file that defines the member, and counts no call from the opener itself; otherwise a group of one file that holds a reader and a writer would list the opener as a reader above the write.
4. **Ports.** A member of `RuleClaimsPort` is read as `Claims<Name>Group["<member>"]` and a pick of the notes ports as `Pick<Claims<Name>Group, "<member>">`. A member the claims opener does not forward fails the census.

The table, the populations and the registry are unchanged. Against the census of the base tree, no row loses a handler or a read, and 9 rows gain the handler `sessionSubmitOperations`, the composer of Decision 7.

## Stop rules

- Any traced route or hook loads more files than on the base.
- Any census table, population or surface snapshot differs.
- A group member is not the binding its file declares.

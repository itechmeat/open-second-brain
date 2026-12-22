# Design

## Context

Paths are relative to the repository root. Apply after `pilot-review`, after `cut-remaining-cycles` through its pull request 4, after both parts of `store-door`, after `combined-relocation`, the merged doors of policy, secret custody, decision model and claims, the rule lifecycle door and `rule-writer-inputs`, and after `notes-module`, whose light door this change follows. Their results are constraints: the revised module conventions with the levels G1 and G2, the load rule D6 and the fixed `until` forms of M1; the graduation template `docs/module-graduation.md` with the committed commands `bun run boundaries:measure` and `bun run boundaries:catalogue`; the portability cuts of pull request 4; the configuration split into `core/paths`; and the declared `core/store-engine`, whose catalogue row replaces `core/store`. This change repeats no cut. It follows `docs/module-conventions.md` and both catalogue forms, and section "Template steps" names what each of the twelve steps of `docs/module-graduation.md` decides here.

The figures below were measured on `main` before the rule lifecycle door with the module listing that `pilot-review` adds (forecast on main before the rule lifecycle door; re-measured at task 0). Every part measures again at its first task, and the program decides, not these figures.

| Fact | Value |
| --- | --- |
| Unit `src/core/brain/portability/` | 17 files, 6473 lines on main before the rule lifecycle door (16 files and 5883 lines besides the 590-line `export.ts`, which already lies in the root); 15 files after the seams part, which deletes `codec.ts` and `vault-map-document.ts` |
| Flat-root groups of the catalogue row | Only `core/brain/pack-stamp.ts`, held by `combined-relocation`; the tar files lie in `core/snapshots` |
| Outside source targets of the unit | 43 `exception` lines (42 once the time shim is rewritten), 5 inner lines, 4 `allow` modules (`core/brain/policy`, `core/claims`, `core/fs`, `core/paths`) and 1 `shim` marker, `src/core/brain/time.ts` |
| Imports into them | 143 `incoming` lines: 102 of class `development` from 73 files, 39 `eligible` from 31 files, 2 `reachable` from 1 file and 0 `forbidden`; 8 of the 11 `reachable` and `forbidden` pairs are already cut |
| Carried entries | 12: six R4 entries to the time shim from `bundle.ts`, `export.ts`, `knowledge-pack.ts`, `okf.ts`, `page-contract.ts` and `preference-restore.ts`, and six D1 entries (`knowledge-pack.ts` to the policy `context-guard.ts` and the claims `topic-key.ts`; `preference-restore.ts` to the policy `config-exports.ts` and `defaults.ts` and the claims `topic-key.ts`; `vault-map-document.ts` to the policy `vault-map-document.ts`). Decision 4 ends the six R4 entries, and Decisions 3 and 6 end the six D1 entries |
| Static load before the change | The value closure of the unit is 406 files (17 module files and 389 others), about 407 on the route with the door. The MCP entry already loads 8 of the 17 module files. Static door additions: +334 files at `src/cli/main.ts`, +309 at `src/openclaw/index.ts` and +10 at `src/mcp/index.ts`. The door of Decision 5 adds none of these |

**Scope corrections.** The corrected scope splits the work into two pull requests. Pull request 4a (`portability seams`) holds explicit instants, the knowledge pack stamp read lowered to `src/core/text/session-stamp.ts`, the vault map forwarders removed, the session codec lowered to `src/core/text/plain-text.ts` with the forwarding file `codec.ts` removed, and the forwards of `pointer.ts` and `graph.ts` dropped with their consumers re-pointed. The forwarding file `role-tokens.ts` stays until the rules door has a light shape (section "Seams part"). It needs no notes door and may start on the rule lifecycle and `rule-writer-inputs` base. Pull request 4b (`declare portability`) holds the ports, the lowered facts of Decision 6, the light door, `module.json`, both catalogue forms, the door and promise tests, the format test through the door, the contract page, the handlers, the censuses and the records. It stands on the declaration of notes.

The vault map facts are already lowered into `src/core/paths/vault-map-document.ts` on the base: `src/core/brain/policy/vault-map-document.ts` and `src/core/brain/portability/vault-map-document.ts` are pure forwarders, so the remaining work deletes both and re-points four importers. The only new source files this change adds are `src/core/brain/portability/index.ts` and `src/core/brain/portability/open.ts`. The stamp read is lowered, not added to the rules door, because a rules door edge there would grow 202 load points, including six hooks. The load rule is: no module door imports another module's door statically on a startup or hook route; an operation is taken by the caller at its demand point and passed as a narrow port; a pure fact goes into an existing kernel file, only when no route gains a file; no hook and no route of another module may load more than before; an owned route outside startup and hooks may load up to four files more, compensated first, measured, stated and pinned.

**Measurement.** Every measurement uses the committed commands of `docs/module-graduation.md` (section "Measurement"), never a pasted program:

    bun run boundaries:measure -- --module core/brain/portability
    bun run boundaries:measure -- --save "$T/base" --base origin/main
    bun run boundaries:measure -- --compare "$T/base" --declared <n>

The listing measures the files under the root, `export.ts` included, which `combined-relocation` already moved there. Every importer already imports the final path, so the listing needs no rewrite first, and part 2 takes its exception list from the listing.

An edge against the catalogue order shows in the listing as a marker of a target (`later` or `host` for a target the declaration cannot carry, `inner` for an inner file of a declared module, `shim`) or as an incoming importer of class `forbidden` or `reachable`. The lane leaves none, and the tasks require none. The listing only prints and exits 0. The gate fails on such an edge (M2 for an unlisted target, M1 with a base for the removal form in a declaring change, D1 for an inner file), and the comparison and `tests/core/architecture/module-cycles.test.ts` fail on an import that closes a module cycle.

The comparison applies D6. It reads each saved path at the path that succeeds it, through a validated shim that the later tree holds or through a move plan, so a moved file is not an addition. At an existing load point it admits only the door of a declared module and the files of a declared kernel module. Any other addition is a finding; this change has none and no accept file (Decision 6). Every part compares against its own merged base, saved at its first task.

## Template steps

The change is a substantive batch of one module (`docs/module-graduation.md`, "Substantive batch"); it moves no file. Admission: the relocation that claims the files of the row, `combined-relocation`, is merged and its design publishes the path map; `bun run boundaries:check -- --base origin/main` passes on `main`; no open change relocates a portability file by direct relocation; the catalogue row stays `domain`, tier 1. Part 2b also needs the declaration of notes and the light doors of rules and claims (section "Parts").

| Step | What it decides here |
| --- | --- |
| 1. Measure | The commands of "Measurement" on the merged base of each part, at tasks 2.1 and 2.4 of part 2b; part 2a measured its routes and hooks with the resolve tracer (`evidence.md`) |
| 2. Level | Declared (G1). Section "Level" lists each unmet condition of G2 with its projected count |
| 3. Dependencies | No `later` or `host` target and no incoming entry that a declaration cannot carry: the cuts of pull request 4 of `cut-remaining-cycles` removed them. `forbidExternal` (M3) stays omitted while the files reached through the exceptions decide what the module reaches; a later change sets it once `exceptions` is empty |
| 4. Context, host inputs and state | C1: every call names its vault root, configuration path or project directory. C2, C3 and L1: nothing is carried; the six R4 entries of the time shim ended in part 2a (Decision 4). S1 and S2: the only module-level values are constants and lookup tables that depend on no vault, store or identity, such as the kind sets of `okf.ts`, so no exception is recorded |
| 5. Doors and own imports | `bundle.ts`, `knowledge-pack.ts` and `preference-restore.ts` already import `./export.ts`, and no module file imports a shim. Operations of other declared modules arrive on the caller's value in part 2b (Decision 6); the door is Decision 5, nothing forwarded from another module |
| 6. Declare | Decision 3, in part 2b |
| 7. Handlers and eligible outside importers | Decision 6: the owned commands and tools take the groups of the door by a literal `await import`; each retained importer has one disposition |
| 8. Contract page and tier tests | Decision 7: no `## Exceptions` section, seven promises, the last "Vaults do not affect each other" (T4) |
| 9. Tier 2 evidence | Does not apply: the module is tier 1 |
| 10. Records, loads and the remaining conditions of G2 | Decision 8 and the acceptance tables of both parts. Part 2a compares without an accept file; part 2b compares with `--declared 1`, also without an accept file |

## Parts

The move (part 1) is merged by `combined-relocation`: `src/core/brain/portability/export.ts` exists and no shim remains. The declaration is split into two parts.

| Part | Content | Changed files | Acceptance |
| --- | --- | --- | --- |
| 1. The move | Done by `combined-relocation` | 0 | none |
| 2a. Portability seams | Explicit instants, the stamp read and the session codec lowered to `core/text`, the vault map forwarders and the forwarding file `codec.ts` deleted, and the forwards of `pointer.ts` and `graph.ts` dropped with their consumers re-pointed; `role-tokens.ts` stays (section "Seams part"). No declaration and no door | 57 on the second notes pull request: 56 tracked paths and one new test, counted without this folder | "Acceptance of part 2a" |
| 2b. The declaration | After the declaration of notes: the ports, the lowered facts, the vault map reader, the light door, `module.json`, Decisions 1, 3 and 5 to 8, the tests, the contract page, the handlers, the censuses and the records, in one pull request | 107 changed files, counted without this folder | "Acceptance of part 2b" |

The seams part (2a) needs no notes door. The declaration part (2b) stands on the declaration of notes. It is one pull request: the ports are the first slice and the door with the declaration the second. No part holds a relocation.

## Seams part

Every edge of the seams part is load-neutral: no route or hook loads more files after it than before it, and `evidence.md` states the figures.

- **The session codec is a kernel fact.** `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` and `expand` are constants and string functions without an import, shared by the rules files `signal.ts` and `memory-pages.ts`, the `brain codec` command and the portability tests. Taking them from the rules door would load the rules door's closure on `brain codec` (367 to 556 files). Their bodies move unchanged into the existing `src/core/text/plain-text.ts`, beside the plain-text form, and the text door exports them; the rules door stops exporting them, so no door forwards them. No route gains a file, every route that read the codec file loses one, and `brain codec` loses two.
- **The pointer forwards go whole.** `pointer.ts` keeps its writer and registry and forwards no kernel name; readers of the pointer facts take the paths door.
- **The rules door edit and the light rules door.** Removing the five codec names from the rules door is a contract change of the rules door, stated as the added requirement "The rules door does not export the session codec" of `specs/rule-lifecycle-module/spec.md`, pinned by the rules door test (inventory and a test that the text door, not the rules door, exports them) and the rules contract page. The requirement names no other export and no group, so it holds whichever of this change and the light rules door change lands first. This part is stacked on the second pull request of `notes-module`, which stands on the light rules door, where the codec names sit in the `facts` group of the opener and not in an eager export, and these parts were derived again on that base (evidence, "Stacked on the notes policy context"): the `Pick`, the literal import and the five member lines of `./lifecycle/session-codec.ts` leave `RulesFactsGroup` and `facts()` of `src/core/rules/open.ts`, by the door's own group tables (the `GROUP_FILES` of the door test and of the load test and the inventory of the door test); the door test states the removal the way it states its inventory, over the loaded door and every loaded group; `facts` holds 36 members of 13 files and the eighteen groups 307 members (305 in twenty groups after the third notes pull request), which `specs/rules-light-door/spec.md` states with the route figures; the census of `memory-pages.ts` and `signal.ts` to the text door grows no load point; and the traced figures of the rules routes and hooks in `evidence.md` are measured again against that head, with the pins of `tests/cli/rules-door.test.ts`, `tests/mcp/rules-door.test.ts`, `tests/cli/notes-routes.test.ts`, `tests/cli/link-graph-routes.test.ts`, `tests/mcp/link-graph-routes.test.ts` and `tests/hooks/hook-load-pins.test.ts` set to the measured figures, none above the head.
- **The vault map reader stays behind `role-tokens.ts`.** `loadVaultMap` reads the operator's setting, the legacy file and the device-local archive, with a one-time carry-over write, so it is no pure fact. The commands that reach `importVaultGraph` (`brain graph-import` and `brain bank-import`) and the `vault map` command take no context that could carry it without loading the rules door, and a demand point inside `importVaultGraph` would change when the carry-over runs. The rules door form raises `brain graph-export` 373 to 560, `brain graph-import` 499 to 632, `brain bank-export` 422 to 566, `brain bank-import` 515 to 638 and `vault map` 502 to 635. `role-tokens.ts` and its consumers stay as they are in this part; part 2b ends them (Decision 6).

## Decision 1. The file set

The module is the 14 source files the seams part and Decision 6 leave of the unit, `export.ts` among them at `src/core/brain/portability/export.ts`, its door `index.ts`, its opener `open.ts` and its `module.json`. Of the two catalogue groups that this change first planned to move out of the row, one is already done and one is held:

| Group | State | Row |
| --- | --- | --- |
| `core/brain/tar-*.ts` | The correction is already in the tree: `tar-extract.ts`, `tar-names.ts` and `tar-writer.ts` lie in `core/snapshots` by `combined-relocation`. They feed only the snapshot code, and no portability file imports them | `core/snapshots`, beside `src/core/snapshots/snapshot*.ts` |
| `core/brain/pack-stamp.ts` | It stamps a context pack, not a knowledge pack, and its name collides with `portability/pack-stamp.ts`. `combined-relocation` (its Decision 12) holds it in the portability row to avoid an 11-module cycle, so it is not assigned to `core/delivery`, beside `src/core/delivery/context-*.ts`, until a lower home of the stamp vocabulary exists | `core/brain/portability` (held) |

Only `core/brain/pack-stamp.ts` remains among the flat-root groups of the row, and `core/brain/tar-*.ts` no longer appears in it. Record the evidence in both catalogue forms: in hypothesis 10 the sentence "Correction (change `portability-module`): tar-extract.ts, tar-names.ts and tar-writer.ts lie in `core/snapshots` by combined relocation; they feed only snapshots and no portability file imports them", and in hypothesis 14 the hold and its evidence, in the form item 15 already uses. The placement of `core/snapshots` stays as it is. The unit is kept whole as the catalogue plans it, including the registries that find a vault (open question 2).

## Decision 2. The move is done

No move plan is due: `combined-relocation` moved `src/core/brain/export.ts` to `src/core/brain/portability/export.ts` directly, as R3 allows. The old path is absent and no shim exists. This change writes no R2 shim and no L4 entry, runs no rewrite and updates no R5 reference for a move: no importer targets the old path, the tests already import the final path, and the captured format bytes (Decision 7) were taken before the move and stay the reference. The joined move with `link-graph-module` is moot, since that move is merged too.

## Decision 3. Declaration and dependencies

`src/core/brain/portability/module.json` has `layer` `"domain"`, `tier` 1 and no `forbidExternal`. No shim exists.

`allow` is `core/paths`, `core/rules` and `core/text`, exactly the declared modules the listing prints. `core/rules` is there for types only: the ports of the caller's values are picks of its group types and of `RuleCallerPort`, and no file of the module loads a rules file. There is no `core/brain/policy`, no `core/claims` and no `core/brain/notes`: the topic key comes from `core/text`, the pure policy facts are kernel facts (Decision 6), the policy operations ride on the caller's value, and the two names the module once took from notes, `vaultDisplayName` and `renderStub`, lie in `src/core/brain/manifest.ts` and `src/core/brain/wikilink.ts`, below notes. M2 counts a type-only import, so no type of the policy door is named either.

Every other target has one entry in `exceptions`, sorted by `imports`, with the `until` the listing prints for the owner the catalogue plans: 33 entries.

| Planned owner | Files, relative to `src/core/` |
| --- | --- |
| `core/store-engine` (11) | `brain/log-days.ts`, `brain/log-jsonl.ts`, `brain/log.ts`, `brain/paths.ts`, `brain/vault-identity.ts`, `store/lane-pages.ts`, `store/read/log-events.ts`, `store/read/memory-ids.ts`, `store/read/protection-store.ts`, `store/store-only.ts`, `vault-adapter/index.ts` |
| `core/paths` (6) | `brain/types.ts`, `origin-channel.ts`, `types.ts`, `vault-unexaminable.ts`, `vault.ts`, `version.ts` |
| `core/fs` (4) | `fs-atomic.ts`, `fs-lock.ts`, `fs-utils.ts`, `path-safety.ts` |
| `core/graph` (4) | `graph/frontmatter-relations.ts`, `graph/privacy-markers.ts`, `graph/transport-reach.ts`, `graph/visibility.ts` |
| No row (3) | `brain/host-path-free.ts`, `brain/manifest.ts`, `short-name.ts` |
| `core/sources` (2) | `sources/provenance/content-class.ts`, `sources/source-cleanup.ts` |
| `core/audit` (1) | `audit/continuity/store.ts` |
| `core/egress` (1) | `redactor.ts` |
| `core/text` (1) | `brain/wikilink.ts` |

Every planned owner comes before `core/brain/portability` in the catalogue, and the listing prints no `inner`, `shim`, `later`, `host` or `carried` line.

## Decision 4. Explicit instants

Six files import `isoSecond` from the shim `src/core/brain/time.ts`: `export.ts`, `bundle.ts`, `knowledge-pack.ts`, `okf.ts`, `page-contract.ts` and `preference-restore.ts`. Import `isoSecondAt` from `src/core/paths/index.ts` instead. A call that holds a `Date` `d` becomes `isoSecondAt({ nowMs: d.getTime() })`. A call that holds milliseconds passes them. The three calls without an argument (`export.ts`, `bundle.ts`, the OKF bundle assembly) become `isoSecondAt({ nowMs: Date.now() })`. They read the clock once, at the same point as before, so no signature changes. For every valid instant the text is identical. This removes the six R4 entries of these importers. Measured on main before the rule lifecycle door: 9 calls in 6 files (`export.ts` line 506, `bundle.ts` line 152, `knowledge-pack.ts` lines 577 and 1455, `okf.ts` lines 410, 1047 and 1701, `page-contract.ts` line 100 and `preference-restore.ts` line 706). A line without an argument uses `Date.now()`, and a line that holds a `Date` uses `.getTime()`. `isoSecondAt` throws a `TypeError` for a non-finite instant and a `RangeError` for one out of range, before any write, where the legacy `isoSecond` throws a `RangeError` for an invalid `Date`; no caller passes an invalid instant, and no test file is touched.

## Decision 5. The door

The door has the light form of the rules, claims and notes doors. `src/core/brain/portability/index.ts` exports the opener `openPortability` and whole `export type` statements, nothing else: 1 value and 32 types, 14 of the handle and its groups and 18 of the operations. `src/core/brain/portability/open.ts` holds the handle. Each group method loads its files by literal dynamic imports and returns their members, each the identical binding its file declares; `groups(...)` returns the members of several groups in one object. Opening the handle loads no other file, so the door costs a caller two files, and an operation costs the closure of its own group. An eager door would cost each owned command the closure of all fourteen operation files.

| Group | Files | Members |
| --- | --- | --- |
| `preferences` | `export.ts` | `EXPORT_FORMATS`, `exportPreferencesJson`, `exportPreferencesLlmsTxtDetailed`, `isExportFormat`, `preferenceDenialNotice` |
| `bank` | `bundle.ts` | `BankImportError`, `exportBankBundleDetailed`, `importBankBundle` |
| `graph` | `graph.ts` | `exportVaultGraph`, `importVaultGraph` |
| `knowledgePack` | `knowledge-pack.ts` | `KnowledgePackError`, `installKnowledgePack`, `listInstalledKnowledgePacks`, `previewKnowledgePack`, `readKnowledgePack`, `sealKnowledgePack`, `selectKnowledgePack`, `uninstallKnowledgePack` |
| `okf` | `okf.ts` | `OKF_INDEX_FILENAME`, `OKF_MANIFEST_FILENAME`, `buildLog`, `buildOkfBundleFromPages`, `collectOkfPages`, `importOkfBundle`, `readOkfBundle`, `renderIndex`, `renderOkfManifest`, `writeOkfBundle` |
| `sources` | `sources.ts` | `aggregateSources` |
| `pointer` | `pointer.ts` | `linkedProjectsStatus`, `listLinkedProjects`, `registerLinkedProject`, `removeVaultPointer`, `unregisterLinkedProject`, `writeVaultPointer` |
| `profiles` | `profiles.ts` | `createProfile`, `listProfiles`, `switchProfile` |
| `origins` | `origin-reach.ts`, `origins.ts` | `ORIGIN_REACH`, `ORIGIN_REACH_REASON`, `listSearchOrigins` |
| `recallSources` | `recall-sources.ts` | `addRecallSource`, `listRecallSources`, `removeRecallSource` |

The members are the names the source files outside the module use. Names only tests use stay private, for example `probeOriginReach`. No name of another module is forwarded: the codec, the pack stamp read and the prompt injection detector come from `core/text`; the vault pointer reads, the profile reads and `LOCAL_ORIGIN` from `core/paths`; the vault map reader and the token resolution from `core/rules`. The groups and their files are pinned in `tests/helpers/portability-groups.ts`, the members in the door test. The door and the opener are the only source files the change adds.

## Decision 6. Consumers, commands and tools

The registrations stay where they are: 13 commands in `src/cli/registrations/core/brain/portability.ts`, and `brain_sources` and `brain_switch_vault` in `src/mcp/registrations/core/brain/portability.ts`. The command manifest, positions, flags, profiles and tool schemas do not change.

- **Handlers.** A handler takes the groups it uses at its demand point, after its flags are read: `const { exportVaultGraph } = await (await import("...")).openPortability().graph()`. Synchronous helpers receive the bindings as arguments. `brain codec` takes the codec from the text door and loads no module file.
- **Other importers.** `src/core/search/cross-vault.ts`, `src/core/brain/temporal/operator-snapshot.ts`, `src/mcp/wiring-tools.ts` and `src/cli/brain/verbs/explorer.ts` take the door the same way; `src/core/search/recall-types.ts` and `src/core/delivery/recall-inject.ts` take a type. Readers of a lowered fact take the kernel door.
- **Retained pairs.** Five pairs of two files keep their recorded inner edges. `src/core/brain/sdk.ts` (`bundle.ts`, `export.ts`, `graph.ts`, `okf.ts`) is the in-process facade whose methods return values, not promises, and `src/core/brain/explorer.ts` (`export.ts`) builds its document in one synchronous call; a group is loaded asynchronously, so the door form would change what both publish. Each edge ends when that surface becomes asynchronous. Test importers keep their recorded edges.
- **The published SDK call.** The package ships `src/`, declares no `exports`, and its released `src/core/brain/sdk.ts` is called as `createBrain(vault)`, so this call is a contract although no guide documents it. Earlier changes that are in no release had made the configuration path, the snapshot gate and the policy value required; the policy value was the type `RuleCallerPort`, and this change needs the ports of the exports and imports, which hold rules operations that type lacks. The call works again: the three parameters are optional, and so are the host values the released method options did not name (`policy`, `platformDirsEnv`, `configPath`, `readMarkdownNeutralizeMode`). The file composes the product's operations through the light doors of policy, claims and rules when it is loaded, so the methods stay synchronous and no inner edge is added. An operation the caller names replaces the product's own, and one it names with no value is refused by the core function. No command, tool or hook loads the file. Its one limit: the file now waits for the doors as it loads, so `import` works and `require()` of it does not. `tests/core/brain/sdk-published-call.test.ts` holds the call.
- **The configuration edge is gone.** `src/core/config.ts` read a project pointer and the active profile through `pointer.ts` and `profiles.ts`, so every entry point loaded module files at startup. The read side, `resolvePointerVault`, `resolveActiveProfileVault` and `readProfilesRegistry` with its validation, its type `ProfilesRegistry` and its path `profilesPath`, lies in the existing `src/core/paths/vault-pointer.ts`; the writers stay in the module and read the registry through the paths door. No load point grows and 371 of the 454 load points shrink, this edge among the causes.
- **Ports.** Each function that calls an operation of rules or policy takes it on the caller's `policy` value, under a port that names only the members it reads: `PreferenceRowPort`, `BankExportPolicy`, `BankImportPolicy`, `GraphImportPolicy`, `PackReadPort`, `PackInstallPolicy`, `InstalledPackPort` and `SourceReadPort`. No port holds the whole. Each function checks its members first, through `requirePolicyOperations` of `core/paths`, and throws a `TypeError` that names the missing member and the function before any read or write.
- **Composers.** One composer per port sits in `src/cli/brain/helpers.ts`, and `sourceReadOperations` also in `src/mcp/rule-claims-operations.ts`. Each loads the groups its port needs, so an export loads no writer.
- **The restore.** `restorePreferences` reads its operations before the `try` that falls back to the shipped window, so the fallback covers only a configuration that cannot be read, never a missing member. The shipped window `UNCONFIRMED_WINDOW_DAYS_DEFAULT` lies in `src/core/paths/policy-vocabulary.ts`, where `DEFAULT_BRAIN_CONFIG` of the policy module reads it. A window that is not a positive whole number is refused with a `RangeError` before any row is written.
- **The context guard is no caller value.** The preview, selection and installation of a pack use the pure detector `maskPromptInjection` with `CONTEXT_GUARD_PLACEHOLDER` of `src/core/text/untrusted-source.ts`. The policy guard composes the same detector with its fence, so no caller can pass a permissive or absent one.
- **The vault map reader.** `role-tokens.ts` is deleted. `importVaultGraph` takes `loadVaultMap` and `resolveTokens` as members of its port, and `vault map` takes them from the `vaultMap` group of the rules handle. The role tokens stay a rules fact: only the graph import and that command read them, and both load the group anyway.
- **Compensation.** `brain export` loads the transcript reader for the transcript format only; `brain knowledge-pack` loads the egress guard and the migration gate for its export and the snapshot gate for its uninstall only.
- **Routes that load more.** Three, of two owned commands used by hand: `project list` and `project status` load one file more, and `brain sources` two, the door and the opener less what the ports save. This is within the four files the load rule accepts for an owned route outside startup and hooks; the figures are pinned in `tests/cli/portability-door.test.ts`. No tool, hook or route of another module loads more.
- **Censuses.** The visibility census recognises the producers of the door. The lane census follows the portability files group by group, as it follows notes, and reads the ports. The content-class census reads the members a verb takes from the handle, so a verb that takes only the denial notice is no page exporter, and it fails on a use of the opener it cannot follow. Each census keeps its population.
- **Accepted loads.** None: the comparison prints `findings 0` without an accept file. The `route` lines are the door, its eleven operation files, and five files a handler now loads at execution: the transcript reader, the egress guard, the migration gate, the snapshot gate and the composer of the tool handlers. The load points grow from 454 to 470.

## Decision 7. Contract page and tests

`docs/modules/core/brain/portability.md`, at most 80 lines, in the shape of `docs/modules/core/fs.md`: its title, `## State` and `## Promises`, held to that shape by `tests/contract/module-pages.test.ts`. It has no `## Exceptions` section, because the module keeps no exception to a Review rule (template step 5), so G2 condition 5 holds. **State:** no module-level value that depends on a vault, a store or an identity, and no handle. Every call names its vault root, configuration path or project directory. Durable state the module writes: the staging folder `OKF Review/` with `okf_review: pending`, the knowledge pack stamps `knowledge_pack` and `knowledge_pack_sha` on installed pages and rules, the vault pointer `.o2b-vault.json` of a project, and `profiles.json`, `projects.json` and `recall-sources.json` in the directory of the configuration file the caller names. Restored rules belong to the rule transaction it calls. **Promises:** seven, in the order of the spec requirements from "Export formats are byte-stable" to "Vaults do not affect each other", the last as T4 requires.

New tests of the door, the promises and the routes import the module only through its door. The two refusal tests under `tests/core/brain/portability/` import inner files and keep recorded edges: they read the pinned member lists and call functions no group holds, such as `restorePreferences`. All use `tempDirs()` from `tests/helpers/temp-dir.ts` and pin the clock with `setSystemTime` from `bun:test`.

| Test | Proves |
| --- | --- |
| `tests/contract/portability-door.test.ts` | The Decision 5 inventory: one value, whole type statements, the members of each group with binding identity, that no group holds a name of another module, that the handler files of the owned commands and tools resolve no module file but the door, and that `probeOriginReach` is in no group |
| `tests/contract/portability-loads.test.ts` | Each group method imports exactly its files, literally, and opening the handle loads no other file |
| `tests/contract/portability-formats.test.ts` | Promise 1 against `tests/fixtures/portability-formats/`, through the door and through the commands, built by `tests/contract/portability-fixture.ts` |
| `tests/contract/portability-promises.test.ts` | Promises 2 to 7, one `describe` each, the last the two-vault test of T4. The codec round trip and listing-order independence use fast-check. Split the file below 700 lines if needed |
| `tests/cli/portability-door.test.ts` | Each of the 13 commands in process with an isolated environment: same result as the door call, made on a twin vault when the operation writes, and each traced route is at its pin. The answer of `brain explorer` is a document of the synchronous builder, so there the notice of the reserved rules is compared; `brain codec` is compared with the text door. The archive path of a pack uninstall lies in the state directory of each vault, so its name is compared |
| `tests/mcp/portability-door.test.ts` | Both tools, and the projects view of `second_brain_wiring`, through `mcpHarness` from `tests/helpers/in-process-mcp.ts`, with the same check; that view hides both paths of a link behind references, so its other fields are compared |

**Fixture.** The builder makes one vault from literal text at `join(dir, "portability-fixture")`, where `dir` comes from `tempDirs()`. The fixed last segment matters: `vaultDisplayName` writes it into both preferences exports, the bank bundle, `okf.json` and `index.md`, and through them into the knowledge pack and its hashes. Frontmatter instants are fixed and every file time is set to the pinned instant. The builder receives the export functions as arguments and imports nothing of the module. It returns one text per output: preferences JSON, `llms.txt`, bank bundle, graph, Open Knowledge Format bundle, knowledge pack and a codec sample. A directory output is one JSON object from bundle-relative path to file text, with sorted keys. A second function runs the export commands of the module through `runCli` against the same vault (the preferences export in both formats, `bank-export`, `graph-export`, `okf-export`, `knowledge-pack export` and `codec`) and returns their standard output and the files they write as one more JSON text. The handlers serialize, filter and redact, and Decision 6 changes them, so their bytes are recorded too. When a directory output differs, the format test names every differing bundle-relative path, not only the first.

**Capture.** The expected bytes are taken on the merged base before the move (task 0.4). In each of two fresh copies of the tree, a temporary capture test pins the clock, feeds the builder the functions from their paths on that tree and writes one masked file per output. The two runs have separate temporary roots and must give identical bytes. The files already lie in `tests/fixtures/portability-formats/`, and the format test compares through the door and the commands. The builder `tests/contract/portability-fixture.ts` and the eight recorded files already exist in the tree, so task 0.4 verifies their bytes against the base capture and updates them only if the base changed; a capture never comes from a tree that has changed the export code.

**Masks.** The capture and the format test apply these and no others, and the fixtures hold the masked form, so a release bump changes no fixture:

1. The producer version is in no `okf.json`, which names the producer without a version. It is in `generated.by` of every rendered page file of an Open Knowledge Format bundle and of a knowledge pack (`OKF_GENERATED_BY` in `okf.ts`). The test requires that value to be `open-second-brain/` followed by `OPEN_SECOND_BRAIN_VERSION` from `src/core/version.ts`, and replaces only the version segment.
2. In `knowledge-pack.json`, the `integrity.files` entries of those page files and `integrity.digest`. Before masking, the test checks the table and the digest with its own code, the released form written out in it, not through the module. Each listed hash is the SHA-256 hex digest of the UTF-8 text of that file as written. The digest is the SHA-256 hex digest of the UTF-8 text made of the line `osb-knowledge-pack/1` (the released kind spelling, `SHORT_NAME_SPELLINGS.knowledgePackKind.released`, then `/` and `KNOWLEDGE_PACK_SCHEMA`), the lines `name=<name>` and `version=<version>`, and one line per listed file, its path, a tab and its hash, in code-unit order of the paths, each line ended by a line feed. The test also requires `readKnowledgePack(dir).integrity.verified === true` on the pack as written. The writer and the reader share `packDigest` in `knowledge-pack.ts`, so verification alone would accept a digest form that both sides changed; the written-out form pins the form that released packs, and the stamps `knowledge_pack_sha` of installed pages, carry. The entries of `okf.json`, `index.md` and `preferences.json` stay unmasked.
3. In the standard output of the commands, the temporary directory, with the separators of that one path written as `/`, and the pack digest that the knowledge pack export prints, after the test requires it to equal `integrity.digest` of the manifest as written.

**Property vaults.** The two vaults of the listing-order property lie at `join(dir, "portability-fixture")` under two separate `tempDirs()` roots, with fixed frontmatter instants and every file time set to the pinned instant, so the order of creation and of listing is the only difference.

If any other value cannot be pinned, stop and report it.

## Decision 8. Records

- **Baseline.** `bun run boundaries:update -- --base origin/main` records D1 entries for the retained pairs of Decision 6 and the test pairs, ends the D1 entries of the module's own files, and adds `module core/brain/portability` to `boundaries/recorded.txt`. No shim is recorded. No cut entry is added.
- **Catalogue.** In both forms, the portability row takes the declared `allow`, and every other module its `allow` named on the merged base moves to an `intended` list, sorted, as `sessions-module` does. In the Markdown row, the last column reads the declared modules, then `intended:` and those names, each in backticks. Its groups no longer name `core/brain/tar-*.ts`, which lie in `core/snapshots`, and keep `core/brain/pack-stamp.ts` under the merged hold. The status names one more declared directory and the number of exceptions. Reconcile the measured lists of the two undeclared rows with `python3 -I scripts/catalogue/measure.py fill docs/module-catalogue.json`, and check both forms with `bun run boundaries:catalogue`.
- **Package.** `package-files.txt` gains the door, the opener and `module.json` and loses `role-tokens.ts`. Rebuild `openclaw/index.js` with the pinned Bun and include it only if it changed.

## Level

The change reaches declared (G1). The listing prints `level declared` with three unmet conditions of G2:

1. Condition 1, one file: the merged hold keeps `src/core/brain/pack-stamp.ts` in the row (P5), until a catalogue change gives it a lower home.
2. Condition 2, 33 entries: the exceptions of Decision 3. Each ends when its owner is declared.
3. Condition 3, 5 recorded source pairs from two files, both `eligible`: the retained pairs of Decision 6. No importer is `reachable` or `forbidden`.

Condition 4 is met: no shim targets a portability file, and the old export path is absent. Condition 5 holds: the contract page has no `## Exceptions` section.

## Acceptance of part 1

Part 1 is done by `combined-relocation`, and none of its commands applies to this change. The checks that stay true, the capture of the format bytes and the gate of section 9, are part of the acceptance of parts 2a and 2b.

## Acceptance of part 2a

Run each command on the final tree of the part; a known violation is made only in a disposable copy (tasks.md rule 5).

| Command | Success | Known violation that must fail |
| --- | --- | --- |
| `bun run boundaries:check -- --base origin/main` | Exit 0 and `boundaries: ok` | In the copy, restore `import { compress } from "../../rules/lifecycle/session-codec.ts"` in `src/core/brain/portability/export.ts` with that file: D1 names the edge |
| `bun run boundaries:update -- --base origin/main`, then `bun run boundaries:measure -- --compare "$T/base"` | The update only removes entries and a second run writes nothing; the comparison prints `added 0`, `findings 0` and, on the light rules door, `removed 1` (the opener's literal import of the deleted codec file) with no accept file | A static import of the rules door in `src/core/brain/portability/graph.ts`: `added` lines at the `bank-export`, `bank-import`, `graph-export` and `graph-import` load points, exit 1 |
| The traced routes and hooks of `evidence.md`, `bun test tests/hooks/hook-load-pins.test.ts tests/cli/rules-door.test.ts tests/mcp/rules-door.test.ts tests/cli/notes-routes.test.ts tests/cli/link-graph-routes.test.ts tests/mcp/link-graph-routes.test.ts` | Every figure at or below its base figure; the pins equal the measured figures and pass | The rules door form of `evidence.md`: six routes rise |
| `bun test tests/contract/kernel-doors.test.ts tests/contract/rules-door.test.ts` | Pass | Put `compress` back into a group of the opener: the codec test and the group inventory of the door test fail |
| `bun test tests/contract/portability-formats.test.ts tests/core/brain/portability` | Pass with the recorded format files unchanged | Change the codec marker in `src/core/text/plain-text.ts`: the codec form differs |
| `bun run scripts/cli-surface.ts --check`, `mcp-surface.ts`, `plugin-surface.ts` and `store-golden.ts` with `--check` | Pass with no snapshot changed | Their existing negative controls |
| `bun run boundaries:catalogue`, `bun run pack:check`, `bun run catalog:check`, `bun run sync-plugin-mirrors:check` | Pass | A package list that still names a deleted file fails `pack:check` |
| `bun test tests/core/architecture tests/contract --parallel` | Pass, the forwarding-paths register included | The time shim row with its old importer count fails the register test |

## Acceptance of part 2b

Run each command on the final tree of the part. Make each known violation as in part 1. A control that needs the base runs in a detached worktree of the part's head, removed after the control.

| Command | Success | Known violation that must fail |
| --- | --- | --- |
| `bun run boundaries:check -- --base origin/main` | Exit 0 and `boundaries: ok` | In the copy, `bun run boundaries:check`: restore an inner import of the module in `src/cli/brain/verbs/export.ts` (D1). Delete the `core/short-name.ts` exception (M2). Insert into `allow`, at its code-unit sorted position so that M1 does not mask M2, a declared module the listing does not print, on the declared `allow` (M2). Write the `until` of `core/short-name.ts` as `core/paths claims this file and the import uses its door` (M1, naming the file and the form `a module claims this file and the import uses its door`). In the detached worktree, add an exception in the form `the import is removed`: the gate with `--base origin/main` gives an M1 finding naming the entry |
| `bun run boundaries:measure -- --module core/brain/portability` | `allow` and `exception` lines equal the declaration; no `inner`, `shim`, `host`, `later` or `carried` line; no incoming line of class `forbidden` or `reachable`; `level declared` with the `unmet` lines of section "Level" | In the copy, an import in `src/core/brain/portability/sources.ts` of a file the catalogue plans for `core/search`: the listing prints a `later` line, and the gate gives M2 naming the importing file |
| `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json` | One more declared module, the module at the level `declared` in `modules.levels`, `modules.invalid` unchanged, no new proposal, `unlisted` not higher | A copy without `src/core/brain/portability/module.json` reports the declared count of the base. The cycle edit of the next row raises `proposals` and `unlisted` by one each |
| `bun test tests/core/architecture/module-cycles.test.ts` | Passes | Append `export type {} from "../brain/portability/index.ts";` to `src/core/rules/memory-pages.ts`: the test names the edge, the listing prints `src/core/rules/memory-pages.ts` as an incoming importer of class `reachable`, and the comparison exits 1 with a `new proposal` line and a `new cycle member` line |
| `bun run boundaries:measure -- --compare "$T/base" --declared 1` | Exit 0 with `findings 0`; the `route` lines are those of Decision 6 "Accepted loads" | A static door import in `src/cli/vault/verbs/profile.ts`: `added` lines name inner files of the module at the load point `src/cli/vault.ts`, exit 1. |
| `bun test tests/contract/portability-*.test.ts tests/cli/portability-door.test.ts tests/mcp/portability-door.test.ts tests/contract/module-pages.test.ts` | All pass | Export `probeOriginReach` from the door: the inventory fails. Set `OKF_VERSION` to `"0.3"`: the format test fails and names `index.md`. Set `OKF_SCHEMA_VERSION` to `"2"`: the format test fails and names `okf.json` and `index.md`. Swap the `name=` and `version=` lines in `packDigest` of `knowledge-pack.ts`: the pack still verifies, and the format test fails at the digest it recomputes. An eighth promise on the contract page: the page test fails and names the page |
| `bun test tests/contract --timeout 60000`, `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check`, `bun run scripts/plugin-surface.ts --check`, `bun run scripts/store-golden.ts --check` | All pass with snapshots, fixtures, exclusions and released stores unchanged | Their existing negative controls |
| `bun run boundaries:catalogue` | Exit 0, `RESULT pass` twice | In one copy, the portability row of `docs/module-catalogue.json` with `allow` `[]`; in a second copy, the portability row of `docs/module-catalogue.md` changed alone. Each gives exit 1 |
| `bun run pack:check` | Passes | A package list without the door fails |
| `bun run catalog:check` | Passes | In the copy, a `code` path in `docs/catalog/sources.json` that names no file: the check exits 1 and names the path |

## Reconciled review points

Review reports were settled into this design, and `review.md` records each finding. Points 7 and 9 describe the move part, which `combined-relocation` completed; they are kept as history. Where two reports differ, or a report and the revised conventions differ, the code or the conventions decide:

1. **The knowledge pack digest.** The first round kept a mask with verification and rejected a recomputation. The second round showed that the writer and the reader share `packDigest` in `knowledge-pack.ts`, so verification passes for a digest form that both sides changed, while released packs and the stamps of installed pages keep the old form. The test now recomputes every hash and the digest with its own code and the released form written out, and checks the printed digest against the manifest, before it masks them; verification on disk stays. The released form begins with the released kind spelling, not the current one, which a rename of the short product name would otherwise carry into the digest unnoticed.
2. **The format constant control.** Both constants keep a control. `OKF_VERSION` reaches only `index.md` (`renderIndex` in `okf.ts`); `OKF_SCHEMA_VERSION` reaches `okf.json` and the schema line of `index.md`, which sorts first, so the test names every differing path and the control names both.
3. **The gate in a copy.** The copy without `--base` is kept: on a copy of the current tree the check prints `boundaries: ok` without `--base` and exits 2 with it, and `scripts/boundaries/shims.ts` validates the shim and emits R4 records without a base. The one control that needs a base, the removal form in a declaring change, runs in a detached worktree, as the template prescribes.
4. **The version constants.** They are named as the code names them: `BRAIN_EXPORT_SCHEMA_VERSION`, `BANK_BUNDLE_SCHEMA_VERSION`, `GRAPH_VERSION`, `OKF_SCHEMA_VERSION` with `OKF_VERSION`, and `KNOWLEDGE_PACK_SCHEMA`. The preferences `llms.txt` and the codec form embed none.
5. **When and what to capture.** The vault's last path segment is fixed, and the capture runs before the move and through the commands: the move is checked against bytes that predate it, and `src/cli/brain/verbs/knowledge-pack.ts` redacts a pack before it seals it, so the handler bytes are part of the format.
6. **A change of format bytes.** `export.ts` states that `BRAIN_EXPORT_SCHEMA_VERSION` versions the envelope and that rows gain fields additively without a new version. Promise 1 therefore makes every byte change a deliberate change of the recorded files, and requires a new version constant only for a change an earlier reader cannot read.
7. **The joined plan.** A proposed plan with one `until` per move is invalid: `validatePlan` accepts one plan-level `until` and moves with exactly `from` and `to`. One shared condition is used, and every later single-move plan repeats it, because `classify` compares the shim at the old path with the shim its plan would write.
8. **Mapping moved paths.** A report asked to map both moved paths in the pasted comparison and to compare the declaration with a listing saved after the move. The revised conventions replace the pasted programs by `bun run boundaries:measure`, whose comparison follows every validated shim and runs against the merged base of each part, so both requests hold without a hand mapping.
9. **Evidence across parts.** Part 1 removes `$T`, and part 2 may start in another session. Part 2 saves its own base with `--save --base origin/main` and rebuilds the captured bytes from the revision before part 1 when they are absent (task 2.2), never from a moved tree.
10. **A default bank import.** `importBankBundle` refuses a row whose revision conflicts with the target vault or that is malformed, and lists it in `failed` (`tests/core/brain/portability/bundle-roundtrip.test.ts`). The fresh-trial promise covers the rows it restores, and the refusals are promised as they are.
11. **A listing that fails by itself.** A report asked the dependency listing to exit 1 on an edge against the catalogue order. The revised conventions replace it by the committed listing, which only prints. The requirement fails through the gate (M2, M1 with a base, D1), the comparison's cycle figures and the module-cycles test, and the acceptance names a control for each direction.
12. **Owners and the storage remainder.** The first round took storage owners from `docs/module-store-remainder.md`. The revised M1 takes every owner from the catalogue, and the listing prints the forms with those owners, so the inventory decides no owner here.
13. **Exempted allowed modules.** The first round's load comparison exempted every file of a module in `allow`. D6 admits only doors of declared modules and files of declared kernel modules; inner files of another allowed module are accepted loads, listed exactly.
14. **Tests and the door.** The first round moved test importers to the door when every name was in the inventory. Template step 9 makes a voluntary move need the class `eligible`, which a test never has, so tests keep their recorded edges.

## Risks

- **An invalid instant.** The legacy function throws `RangeError` on an invalid date. The door throws its own error first. Both throw before any write, and no caller passes one.
- **A heavier owned run.** An owned operation loads its own group. The pins of the route tests hold every owned command and tool to its measured figure.
- **A clock in a pack digest.** A knowledge pack digest covers its OKF files, which carry the generated instant. The format test pins the clock, so the digest is reproducible.
- **A path in an output.** The vault's last path segment reaches five outputs. The fixture fixes it. Any other path that reaches an output changes its bytes, and the capture stops on it.

## Open questions

1. **The two ownership corrections.** The catalogue planned the tar writer in this module so that snapshots could use it. Assumption: the tar correction is already in the tree, the pack stamp stays under the merged hold until a lower home of the stamp vocabulary exists, and both are recorded in the catalogue forms in this change.
2. **The registries that find a vault (settled).** The read side that `core/config.ts` needs lies in `src/core/paths/vault-pointer.ts`; the writers of `pointer.ts`, `profiles.ts` and `recall-sources.ts` stay here as the catalogue plans (Decision 6).
3. **The cost of an owned command (settled).** An owned command loads the groups it uses (Decision 5). Three routes of two commands load one or two files more than before, stated and pinned.
4. **An importer no row plans (2026-12-14).** `src/core/brain/explorer.ts` imports `export.ts` and lies in no row. Assumption: it keeps its recorded edge until its synchronous builder changes (Decision 6), and a catalogue change plans the file.
5. **The vault map reader (settled).** The graph import takes it on the caller's value and `vault map` from the rules handle; `role-tokens.ts` is gone (Decision 6).

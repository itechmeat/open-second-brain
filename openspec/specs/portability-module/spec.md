# portability-module Specification

## Purpose

The module of Open Second Brain that exports a brain and imports it again: its file set, its door, its declared dependencies, the code that reaches it, and the promises it keeps for the formats it writes and reads.

## Requirements

### Requirement: Portability is one declared domain module

The directory `src/core/brain/portability/` SHALL be the declared module `core/brain/portability`, with layer `domain` and tier 1, at the level declared. It SHALL hold its 14 source files, `export.ts` among them (moved by `combined-relocation`), its door `index.ts`, its opener `open.ts` and its `module.json`. The old path `src/core/brain/export.ts` SHALL be absent, with no shim. Its contract page SHALL exist and SHALL record no exception to a Review rule.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the report counts one more declared module than the base and states the level declared for this one

#### Scenario: The unmet conditions of graduation

- **WHEN** the module listing runs on the tree that declares the module
- **THEN** it prints the level declared with the unmet conditions the design lists, and none for the contract page

### Requirement: Dependencies are declared exactly

`allow` SHALL list exactly the declared modules that files of the module import. Every other source file the module imports SHALL be listed exactly once in `exceptions`, with the condition of removal that rule M1 gives for its target and the owner the module catalogue plans for that file. No entry SHALL name a file of a declared module or a shim, and no entry SHALL take the form `the import is removed`.

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names the importing file

#### Scenario: A dependency that is declared but not used

- **WHEN** `allow` names, at its sorted position, a declared module that no file of the module imports
- **THEN** the gate fails with a finding of rule M2

#### Scenario: A condition in the wrong form

- **WHEN** the condition of an entry names another owner than the one the catalogue plans for its file
- **THEN** the gate fails with a finding of rule M1 that names the file and the expected form

### Requirement: No edge runs against the catalogue order

No file of the module SHALL import a file whose planned owner comes after the module in the catalogue, and no file whose planned owner comes before it SHALL import a file of the module, type-only imports included.

#### Scenario: No edge against the catalogue order

- **WHEN** the module listing of the committed measurement command runs on the change
- **THEN** it prints no marker of a target the declaration cannot carry and no incoming importer of class `forbidden` or `reachable`

#### Scenario: An import of a later module

- **WHEN** a file of the module imports a file that the catalogue plans for a module after it
- **THEN** the listing prints a `later` marker for that file, and the gate fails with a finding of rule M2 that names the importing file

#### Scenario: An import that closes a module cycle

- **WHEN** a file planned for a module before this one, which the module already reaches, imports the door, even by a type-only import
- **THEN** the module cycle test names the edge, and the comparison with the base names the new proposal and the new cycle member and exits 1

### Requirement: Archive files belong to snapshots and the pack stamp is held

The tar files `src/core/snapshots/tar-*.ts` SHALL lie in `core/snapshots`, as `combined-relocation` assigned them, and SHALL NOT be part of this module. The context pack stamp `src/core/brain/pack-stamp.ts` SHALL stay in the portability row under the merged hold, recorded with its evidence in both catalogue forms, until a lower home of the stamp vocabulary exists, and SHALL NOT be assigned to `core/delivery` meanwhile.

#### Scenario: The catalogue agrees with the declaration

- **WHEN** the committed catalogue command checks the data file and compares it with the document
- **THEN** it exits 0, the portability row names no tar group and keeps only the held `pack-stamp.ts` group, its `allow` equals the declaration, and the other modules its `allow` named before are listed as `intended`

### Requirement: The door exports its opener and types

The door SHALL export the value `openPortability` and types, and nothing else, types by whole `export type` statements. Every operation that source files outside the module use, except those that only the recorded edges of the in-process SDK and the explorer builder take, SHALL be a member of exactly one group of the handle. No group SHALL hold a binding of another module or a name only tests use.

#### Scenario: Public inventory

- **WHEN** the door is imported and every group is loaded
- **THEN** its value and type names and the members of each group equal the inventory pinned in the door test

#### Scenario: A lowered name stays out

- **WHEN** a group is made to hold `LOCAL_ORIGIN`, which the `core/paths` kernel declares
- **THEN** the inventory test fails

#### Scenario: A private name stays private

- **WHEN** the door is made to export `probeOriginReach`
- **THEN** the inventory test fails

### Requirement: A group loads its own files

The groups SHALL be `preferences`, `bank`, `graph`, `knowledgePack`, `okf`, `sources`, `pointer`, `profiles`, `origins` and `recallSources`. A group method SHALL load exactly the files pinned for its group, by literal dynamic imports, and return their members, each the identical binding its file declares. `groups` SHALL return the members of the named groups in one object.

#### Scenario: Opening the handle

- **WHEN** a caller opens the handle and loads no group
- **THEN** no file of the module but the door and the opener is loaded

#### Scenario: Two groups are loaded together

- **WHEN** `groups("pointer", "profiles")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

### Requirement: Code reaches the module through its door or a recorded edge

The handlers of the 13 commands and 2 MCP tools that the module registers, and every outside source file but the in-process SDK and the synchronous explorer builder, SHALL take module values only from a group of the door, at the point of use. Every other outside importer, tests included, SHALL keep only the inner imports recorded when the module was declared, with one disposition stated in the design. No source file SHALL import the old path of the brain export, which no longer exists.

#### Scenario: An owned command

- **WHEN** any command registered by the module runs in process with an isolated environment
- **THEN** its handler file resolves no module file other than the door, and the result equals the result of the same door call; the handler of `brain codec` resolves no module file, and its result equals that of the `core/text` door

#### Scenario: The explorer export

- **WHEN** `brain explorer --export` runs in process with an isolated environment
- **THEN** a recorded edge builds the document, and the notice of the reserved rules equals the one the door returns

#### Scenario: An owned tool

- **WHEN** `brain_sources` or `brain_switch_vault` is called through the MCP server
- **THEN** its handler reaches the module only through the door, and the result is the one the door returns

#### Scenario: A new inner import

- **WHEN** an owned handler imports an inner file of the module instead of the door
- **THEN** the gate fails with a finding of rule D1 for that edge

### Requirement: The published SDK call keeps working

`createBrain(vault)` of the in-process SDK SHALL work without a further argument, and each of its methods SHALL accept the options it accepted in the last release. An operation the caller names SHALL replace the product's own, and one named with no value SHALL be refused by name.

#### Scenario: A caller of the last release

- **WHEN** code calls `createBrain` with a vault alone and exports, imports, ingests a source, deletes it and creates a note with the released options
- **THEN** each method returns its result, a default import lands a rule as a fresh trial, and the deletion takes a recovery point

#### Scenario: An operation named with no value

- **WHEN** the fourth argument names `storeMemoryPages` with no value and preferences are exported
- **THEN** the export throws a `TypeError` that names `storeMemoryPages`

### Requirement: Declaring the module adds no module code at startup

Declaring the module and moving importers to its door SHALL NOT make any existing load point of rule D6 load more files. `src/core/config.ts` SHALL load no file of the module. No hook and no route of another module SHALL load more files than before; an owned command SHALL load no more than before, and each owned command and tool SHALL stay within its pin.

#### Scenario: Load points compared with the base

- **WHEN** the committed comparison runs against the merged base
- **THEN** it reports no finding without an accept file and exits 0, and no load point that exists on the base has more files

#### Scenario: A static door import in a shared dispatcher

- **WHEN** the profile command imports the door statically
- **THEN** the load point of the `vault` dispatcher gains the opener of the module, and the comparison names it and exits 1

#### Scenario: Owned routes at their pins

- **WHEN** each owned command and tool runs in a fresh process under the resolve tracer
- **THEN** it loads no more source files than its pin, and no pin is above the figure of the base

### Requirement: Timestamps come from an explicit instant

Every whole-second timestamp the module writes SHALL be formatted by the `core/paths` door from an instant passed to it. For every valid instant the text SHALL be identical to the text written before.

#### Scenario: A pinned clock

- **WHEN** an export runs with the clock pinned
- **THEN** each stamp it writes is the whole-second form of that instant, as before

### Requirement: Export formats are byte-stable

For a fixed vault, the last segment of its path included, and a fixed clock, every export format of the module and the output of its commands SHALL equal the bytes recorded on the base before the move. Only the producer version of Open Knowledge Format page files, and what covers it, MAY differ between releases; pack hashes and digests SHALL keep their released form. A byte change SHALL record new files, and one an earlier reader cannot read SHALL also change its version constant.

#### Scenario: Formats recorded on the base

- **WHEN** the fixture vault is exported through the door, and the codec sample compressed through the `core/text` door, and both are taken through the commands with the clock pinned
- **THEN** the preferences JSON, the preferences `llms.txt`, the bank bundle, the graph, the Open Knowledge Format bundle, the knowledge pack and the codec form equal their recorded files byte for byte after the masks of the design, and the written knowledge pack passes its integrity check

#### Scenario: The released digest form

- **WHEN** the written knowledge pack is checked before its hashes and digest are masked
- **THEN** each listed hash and the pack digest equal the values the test computes itself in the released form of the design, and the digest the command prints equals the digest of the manifest

#### Scenario: A changed digest form

- **WHEN** the text that the pack digest covers is changed in a copy of the tree, for the writer and the reader alike
- **THEN** the written pack still passes its integrity check, and the format test fails

#### Scenario: Version constants

- **WHEN** the fixture vault is exported
- **THEN** the preferences JSON carries `BRAIN_EXPORT_SCHEMA_VERSION`, the bank bundle `BANK_BUNDLE_SCHEMA_VERSION`, the graph `GRAPH_VERSION`, the Open Knowledge Format manifest `OKF_SCHEMA_VERSION`, its index `OKF_VERSION` and `OKF_SCHEMA_VERSION`, and the knowledge pack manifest `KNOWLEDGE_PACK_SCHEMA`, while the preferences `llms.txt` and the codec form carry no version

#### Scenario: A release bump

- **WHEN** `OPEN_SECOND_BRAIN_VERSION` changes
- **THEN** only the version segment of `generated.by` in each Open Knowledge Format page file, the knowledge pack hashes of those files, the pack digest and the digest a command prints differ

#### Scenario: A changed index version

- **WHEN** `OKF_VERSION` is changed in a copy of the tree
- **THEN** the format test fails and names `index.md`

#### Scenario: A changed manifest schema

- **WHEN** `OKF_SCHEMA_VERSION` is changed in a copy of the tree
- **THEN** the format test fails and names both `okf.json` and `index.md`, every differing path of the bundle

### Requirement: An export does not depend on listing order

For one vault and one instant, two exports SHALL produce identical bytes. The bytes SHALL NOT depend on the order in which the vault's files were created or are listed.

#### Scenario: Shuffled creation order

- **WHEN** two vaults with the same last path segment and the same pinned file times receive the same generated pages and rules in different orders and are exported at the same instant
- **THEN** every export of the two vaults is byte-identical

### Requirement: Round trips preserve content

`expand` of `compress` SHALL return its input. A graph imported into an empty vault SHALL export again with its nodes, links and single-target relations, and a relation with several targets SHALL return as links. A bank bundle restored trusted into an empty vault SHALL export the same rule rows again, apart from `fieldsNotRestored`. A default import SHALL land each row it restores as a fresh trial and list each row it refuses in `failed` with its reason, leaving the target's record as it was.

#### Scenario: Generated text through the codec

- **WHEN** generated text, including long whitespace runs, code spans and the codec's own marker character, is compressed and expanded
- **THEN** the result equals the input

#### Scenario: A graph with single-target relations

- **WHEN** a vault whose relations each name one target is exported, imported into an empty vault and exported again
- **THEN** the second graph equals the first

#### Scenario: A relation with several targets

- **WHEN** a page with a relation that names two targets makes the same round trip
- **THEN** both targets are among the page's links and the relation is absent

#### Scenario: A trusted bank bundle

- **WHEN** a bank bundle is exported, imported with a trusted restore into an empty vault and exported again
- **THEN** the rule rows equal the first export, apart from the fields listed in `fieldsNotRestored`

#### Scenario: A default bank import

- **WHEN** a bank bundle that carries a confirmed rule is imported with the defaults
- **THEN** the rule lands unconfirmed with a fresh trial window and is listed in `demotedToUnconfirmed`

#### Scenario: A conflicting revision

- **WHEN** a bank bundle carries a rule whose record in the target vault has a newer revision, or the same revision with other content, and is imported with the defaults
- **THEN** the row is listed in `failed` with the revision conflict reason, the target's record is byte-identical, and the restored and failed rows add up to the rows carried

### Requirement: Denied content stays in the vault and is reported

By default, a rule that carries a privacy deny marker or the remote-deny visibility token SHALL be left out of the preferences JSON, the `llms.txt` export and the bank bundle, and each one left out SHALL be reported with its deny key. A page with a visibility token or a privacy deny marker SHALL NOT be selected into a knowledge pack. An Open Knowledge Format bundle SHALL leave out the log events of the private partition.

#### Scenario: A denied rule and a private page

- **WHEN** a vault with one rule whose `access` is `private`, one page with the same marker and one page without a marker is exported with the defaults and a pack is selected from all three
- **THEN** the rule is in none of the preferences JSON, the `llms.txt` export and the bank bundle, each of them reports it with the deny key `access`, and the selection carries the open page and lists the rule and the private page as blocked

#### Scenario: Nothing left to pack

- **WHEN** every entry of a pack selection is blocked as private
- **THEN** the selection fails with a knowledge pack error

#### Scenario: The personal backup override

- **WHEN** the same vault is exported as a bank bundle with the personal backup override `includeReserved`
- **THEN** the rule is carried, the bundle has no `preferences_omitted`, and the result names the rule in `reserved`

#### Scenario: Private log events

- **WHEN** a vault whose store log holds events of the private partition is exported as an Open Knowledge Format bundle, which as the operator's own copy keeps private pages with their markers
- **THEN** `log.md` holds none of those events and `log_private_omitted` counts them

### Requirement: An import refuses damaged input and stages untrusted pages

An import SHALL refuse a bank bundle of an unsupported schema, and a knowledge pack with a file that fails its integrity table, before it writes anything. A graph node whose path escapes the vault or lands in the brain machinery root SHALL be refused and written nowhere, while valid nodes are imported. An untrusted Open Knowledge Format import SHALL stage its pages under `OKF Review/` with `okf_review: pending` and change no live page.

#### Scenario: A tampered pack

- **WHEN** one byte in the body of a page file that the integrity table of a sealed knowledge pack covers is changed, and the pack is read and installed
- **THEN** reading reports the integrity check as failed, the install fails with a knowledge pack error, and every file of the vault is byte-identical

#### Scenario: An untrusted bundle

- **WHEN** an Open Knowledge Format bundle is imported untrusted
- **THEN** its pages are staged for review and no page outside the staging folder changes

### Requirement: A knowledge pack installs and uninstalls as a unit

Installing a pack SHALL stamp every page and rule it adds with the pack's name and digest, and listing SHALL report the pack by that stamp. An uninstall without confirmation SHALL write nothing. A confirmed uninstall SHALL remove only entries stamped with that pack's name, and SHALL keep rules with local evidence, promoted pages and edited pages. Other packs and unstamped content SHALL stay unchanged.

#### Scenario: Two packs, one removed

- **WHEN** two packs are installed and one of them is uninstalled with confirmation
- **THEN** the other pack is still listed with all its entries, and every unstamped page and rule is unchanged

### Requirement: Vaults do not affect each other

Operations of the module on one vault SHALL NOT change what it reports for, or writes into, another vault in the same process. Profiles, linked projects and recall sources SHALL be kept in the directory of the configuration file the caller names. Two configuration files in different directories SHALL NOT share them, and two configuration files in one directory SHALL share them.

#### Scenario: Two vaults and two configuration directories

- **WHEN** exports, imports, pack installs and registry changes run alternately in one process against two temporary vaults with separate stores and with configuration files in two directories
- **THEN** each vault and each registry reflects only the operations made on it

#### Scenario: Two configuration files in one directory

- **WHEN** a profile is created through one of two configuration files that lie in one directory
- **THEN** listing the profiles through the other file shows it

### Requirement: No policy, claims or notes edge remains

The module SHALL have no import of the policy, claims or notes doors or of their inner files, type imports included, and SHALL import only types from the rules door. Pure facts come from the kernel doors (the topic key, the vault map facts, the prompt injection detector, the default trial window), and operations of rules and policy arrive on the caller's `policy` value. Each function SHALL declare a port that names only the members it reads.

#### Scenario: The policy operations arrive on the caller's value

- **WHEN** the module listing runs on the declaring change
- **THEN** no module file imports the policy door, not even a type, and each function that calls an operation of rules or policy takes it from its `policy` value

### Requirement: Refusals stay inside the module

A function of the module SHALL assert every required member of the caller's `policy` value before any read or write and throw a `TypeError` naming the missing member; no catch SHALL turn a missing member into a default. The module SHALL run the prompt injection detector itself, and SHALL refuse an invalid trial window that the settings operation returns before it writes anything.

#### Scenario: A policy value without a required member

- **WHEN** an export, a restore, a graph import, a pack operation or the source aggregation is called with a policy value that lacks a member it reads, `loadBrainConfig` of a restore among them
- **THEN** it throws a `TypeError` that names the member before any read or write, and the vault is unchanged

#### Scenario: A permissive trial window

- **WHEN** the policy value's `loadBrainConfig` returns a trial window that is not a positive integer
- **THEN** a restore is refused before any row is written, and a bank import before any page is written

#### Scenario: Settings that cannot be loaded

- **WHEN** the policy value's `loadBrainConfig` throws
- **THEN** the restore takes the shipped trial window, and the rule transaction still decides whether each row is written

#### Scenario: An injection pattern in a pack

- **WHEN** a knowledge pack page carries a prompt-injection pattern and the pack is previewed or installed with any policy value
- **THEN** the page's sample is masked and the page is listed in the warnings, as on the base

#### Scenario: The declared dependencies

- **WHEN** the module listing runs on the declaring change
- **THEN** it prints no `inner` line, and `allow` is `core/paths`, `core/rules` and `core/text`

### Requirement: Commands, tools and stored data stay as they were

Declaring the module SHALL NOT change any command, flag, position, tool, schema, profile, resource, plugin record, stored byte or supported upgrade of Open Second Brain.

#### Scenario: Compatibility evidence

- **WHEN** the surface snapshots, the startup smoke test, the store golden archive and the released-store upgrades are checked
- **THEN** each passes without a snapshot, fixture or exclusion being changed

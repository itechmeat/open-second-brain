# Proposal

## Why

Portability carries a brain out of a vault and back in: preference exports, bank bundles, graph and Open Knowledge Format bundles, knowledge packs, and the registries that find a vault (project pointers, profiles, recall sources). Its outputs are files that users keep and move between machines and versions. Today it is reached through 16 private files and one flat-root file, and nothing states which of its bytes are a contract. Once the cycle cuts have removed its imports against the planned order, it can be declared as a module with one door and stated promises, format stability among them.

## What Changes

- `src/core/brain/export.ts` is already claimed at `src/core/brain/portability/export.ts` by the direct relocation of `combined-relocation`, with no shim under R3; part 1 is done.
- Record two catalogue facts by evidence. The tar files `src/core/snapshots/tar-*.ts` already lie in `core/snapshots` (moved by `combined-relocation`), so no catalogue group remains to correct. The assignment of `src/core/brain/pack-stamp.ts`, the stamp of a context pack, is a held conflict, not a settled correction: the merged hold keeps it in the portability row until a lower home of the stamp vocabulary exists.
- Declare `core/brain/portability` as a domain module of tier 1 at the level declared (rule G1). `allow` lists exactly the declared modules it imports. Each other imported file is a temporary exception in the form rule M1 gives, with the owner the catalogue plans for it.
- Rewrite the module's imports of the time shim to the `core/paths` door, with the instants the calls already use. Lower the read half of the knowledge pack stamp into the existing `src/core/text/session-stamp.ts` and export it from the text door, so no rule contract names are added for the stamp. The vault map facts are already lowered into `src/core/paths/vault-map-document.ts`; delete the two forwarders and re-point their four importers. Lower the pure session codec into the existing `src/core/text/plain-text.ts` and export it from the text door, delete the forwarding file `codec.ts`, drop the forwards of `pointer.ts` and `graph.ts`, and re-point their consumers. The forwarding file `role-tokens.ts` stays until part 2b. These seams form pull request 4a and need no notes door.
- Leave no static policy, claims or notes edge. The prompt injection detector of the context guard, the shipped trial window, the local search origin and the read side of the vault pointer and the profile registry are lowered into existing kernel files, so no caller supplies a guard or a default and `src/core/config.ts` loads no file of the module. The operations of rules and policy ride on the caller's value, typed by one narrow port per function, with every required member checked before any read or write. `role-tokens.ts` is deleted.
- Add a light door: the opener `openPortability` and the types. Every operation is a member of one of ten groups, loaded with its own files at the point of use. Route the 13 commands and 2 tools the module registers through it, and every other importer but two synchronous facades, `src/core/brain/sdk.ts` and `src/core/brain/explorer.ts`, whose five edges stay recorded, with the published call `createBrain(vault)` working again; tests keep their recorded edges.
- Add the contract page with seven promises, the last "Vaults do not affect each other", including byte stability of every export format and the released form of the knowledge pack digest. Add door, load, format, promise, command and tool tests. The expected format bytes are captured on the base before the move, through the module's functions and through its commands, from a vault whose path ends in a fixed name.
- Measure and compare with the committed commands of `docs/module-graduation.md`; no load is accepted. Update the baseline, both catalogue forms, the OpenClaw bundle and the package list.

## Capabilities

### New Capabilities

- `portability-module` covers the boundary of the module that exports and imports a brain: its file set, door, declared dependencies, consumers and the promises it keeps for the formats it writes and reads.

### Modified Capabilities

- `kernel-doors`: the text door holds the read half of the knowledge pack stamp and the session codec, lowered in part 2a, and the prompt injection detector; the paths door holds the read side of the vault pointer, the local search origin and the shipped trial window (part 2b).
- `rule-lifecycle-module`: the rules door no longer exports the session codec, which the text door declares (part 2a).
- `rules-light-door`: the groups of the rules handle hold 305 members, `facts` 36 of 13 files, and the owned routes keep the measured pins. The requirement is worded as in the delta of `notes-module`, which modifies it too, so the order in which the two are archived does not matter.

## Impact

This change follows `pilot-review`, `cut-remaining-cycles` through its pull request 4, `store-door`, `combined-relocation`, the merged doors, the rule lifecycle door and `rule-writer-inputs`. It reaches the level declared only. Of the five conditions of graduation (G2), three stay unmet or partly unmet: condition 1 by one file while the merged hold keeps `src/core/brain/pack-stamp.ts` in the row; condition 2 by 33 exceptions, because the module depends on storage readers, sources, audit, graph, egress and kernel files that their owners have not yet claimed; and condition 3 by 5 recorded source pairs of the two synchronous facades. Condition 4 is met, since no shim targets the module and the old export path is absent. Condition 5 holds, since the contract page records no exception.

The move (part 1) is merged by `combined-relocation`: zero files remain of it. The declaration is split into two parts, each with its own acceptance:

2a. Portability seams, 57 changed files on the second notes pull request, counted without this folder: explicit instants, the stamp read and the session codec lowered to `core/text`, both vault map forwarders and the forwarding file `codec.ts` deleted, and the pointer and graph forwards dropped with their consumers re-pointed; `role-tokens.ts` stays. This part needs no notes door and adds no declaration and no door.

2b. The declaration, 107 changed files, counted without this folder, on the declaration of notes: the ports, the light door, `module.json`, the handlers, the tests, the contract page, the censuses, the records and generated files.

No new source file is added except the door and its opener.

Commands, tools, export and import formats, stored bytes and supported upgrades do not change. No version change, release heading or changelog entry is due.

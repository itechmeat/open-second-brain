# Proposal

## Why

Portability carries a brain out of a vault and back in: preference exports, bank bundles, graph and Open Knowledge Format bundles, knowledge packs, and the registries that find a vault (project pointers, profiles, recall sources). Its outputs are files that users keep and move between machines and versions. Today it is reached through 16 private files and one flat-root file, and nothing states which of its bytes are a contract. Once the cycle cuts have removed its imports against the planned order, it can be declared as a module with one door and stated promises, format stability among them.

## What Changes

- `src/core/brain/export.ts` is already claimed at `src/core/brain/portability/export.ts` by the direct relocation of `combined-relocation`, with no shim under R3; part 1 is done.
- Record two catalogue facts by evidence. The tar files `src/core/snapshots/tar-*.ts` already lie in `core/snapshots` (moved by `combined-relocation`), so no catalogue group remains to correct. The assignment of `src/core/brain/pack-stamp.ts`, the stamp of a context pack, is a held conflict, not a settled correction: the merged hold keeps it in the portability row until a lower home of the stamp vocabulary exists.
- Declare `core/brain/portability` as a domain module of tier 1 at the level declared (rule G1). `allow` lists exactly the declared modules it imports. Each other imported file is a temporary exception in the form rule M1 gives, with the owner the catalogue plans for it.
- Rewrite the module's imports of the time shim to the `core/paths` door, with the instants the calls already use. Lower the read half of the knowledge pack stamp into the existing `src/core/text/session-stamp.ts` and export it from the text door, so no rule contract names are added for the stamp. The vault map facts are already lowered into `src/core/paths/vault-map-document.ts`; delete the two forwarders and re-point their four importers. Lower the pure session codec into the existing `src/core/text/plain-text.ts` and export it from the text door, delete the forwarding file `codec.ts`, drop the forwards of `pointer.ts` and `graph.ts`, and re-point their consumers. The forwarding file `role-tokens.ts` stays until the rules door has a light shape, because its vault map reader is no kernel fact and the rules door would raise the load of its consumers. These seams form pull request 4a and need no notes door.
- Leave no static policy or claims edge: `topicKey` comes from `core/text`; the pure detector of the context guard and the shipped default trial window are lowered into kernel files, so no caller supplies a guard or a default; the policy operations the module calls ride on the caller's value, typed by narrow ports from the rules door, with every required member asserted before any read or write. The rules files are reached through the rules door in pull request 4b, with the `sources.ts` edge waiting for notes pull request 2a, and the notes files through the notes door. Portability takes exactly `vaultDisplayName`, `renderStub` and the type `DestructiveSnapshotGate` (from `src/core/brain/types.ts`).
- Add a door that exports by name what eligible outside code imports today, bindings defined in portability only, as the only new source file. Every new static door edge follows the load rule: class 1 and class 2 are allowed, class 3 is forbidden, and class 4 is listed exactly in `accepted-loads.json`. Route the 13 commands and 2 tools the module registers through it, loaded on demand. Move the in-process SDK to the door. Give each other importer one recorded disposition; tests keep their recorded edges.
- Add the contract page with seven promises, the last "Vaults do not affect each other", including byte stability of every export format and the released form of the knowledge pack digest. Add door, format, promise, command and tool tests. The expected format bytes are captured on the base before the move, through the module's functions and through its commands, from a vault whose path ends in a fixed name.
- Measure and compare with the committed commands of `docs/module-graduation.md`; list any accepted load in `accepted-loads.json` of this change. Update the baseline, both catalogue forms and the package list.

## Capabilities

### New Capabilities

- `portability-module` covers the boundary of the module that exports and imports a brain: its file set, door, declared dependencies, consumers and the promises it keeps for the formats it writes and reads.

### Modified Capabilities

- `kernel-doors`: the text door holds the read half of the knowledge pack stamp and the session codec, lowered in part 2a.
- `rule-lifecycle-module`: the rules door no longer exports the session codec, which the text door declares (part 2a).
- `rules-light-door`: the groups of the rules handle hold 305 members, `facts` 36 of 13 files, and the owned routes keep the measured pins. The requirement is worded as in the delta of `notes-module`, which modifies it too, so the order in which the two are archived does not matter.

## Impact

This change follows `pilot-review`, `cut-remaining-cycles` through its pull request 4, `store-door`, `combined-relocation`, the merged doors, the rule lifecycle door and `rule-writer-inputs`. It reaches the level declared only. Of the five conditions of graduation (G2), three stay unmet or partly unmet: condition 1 by one file while the merged hold keeps `src/core/brain/pack-stamp.ts` in the row; condition 2 by 31 exceptions, because the module depends on storage readers, sources, audit, graph, egress and kernel files that their owners have not yet claimed; and condition 3 by 12 recorded source pairs from 9 files, because use of the door by those files would load more code. Condition 4 is met, since no shim targets the module and the old export path is absent. Condition 5 holds, since the contract page records no exception. These figures are forecast from the module listing on the tree of part 2a and measured again in part 2b.

The move (part 1) is merged by `combined-relocation`: zero files remain of it. The declaration is split into two parts, each with its own acceptance:

2a. Portability seams, 57 changed files on the second notes pull request, counted without this folder: explicit instants, the stamp read and the session codec lowered to `core/text`, both vault map forwarders and the forwarding file `codec.ts` deleted, and the pointer and graph forwards dropped with their consumers re-pointed; `role-tokens.ts` stays. This part needs no notes door and adds no declaration and no door.

2b. The declaration, about 80 to 88 changed files (measured again at task 0), admitted after both notes pull requests and the light rules door are merged: the policy context, the rules and notes door edges, the door, `module.json`, the routes, the tests and fixtures, the contract page, the censuses, the records and generated files, and the archived change. If the first measured count is above 90, the routes and the archive move whole to a third part after the declaration.

The change is archived in the declaration part. No new source file is added except the portability door.

Commands, tools, export and import formats, stored bytes and supported upgrades do not change. No version change, release heading or changelog entry is due.

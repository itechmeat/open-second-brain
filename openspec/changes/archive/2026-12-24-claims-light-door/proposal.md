# Proposal

## Why

The door of `core/claims` re-exports 146 values from 44 module files, so loading it loads 308 source files. Every route that takes one claims operation at its demand point pays for all of them: `brain bridges accept` loads about 50 files it does not use. For the same reason the last import of an inner file in the notes module, `write-session/engine.ts` to the schema pack, could not move to the door: `brain session submit`, `brain session approve` and `brain panel submit` would each have loaded 68 files more. The rules door already solves this with an opener and groups of operations loaded on demand.

## What Changes

- Add `src/core/claims/open.ts`: `openClaims()` returns the claims handle, one method per group of operations, each loading only its own files through literal dynamic imports, and `groups(...)`, which loads several groups together and returns their members in one object.
- The door exports `openClaims`, the group and handle types and the type inventory. Of the 146 values it exported, 142 become members of exactly one of 23 groups, each the identical binding its file declares.
- **Contract change:** the other four values and one type are facts a kernel door declares and leave the claims door: `readLabels` and `normalizeSchemaToken` of `core/text`, and `SCHEMA_VOCAB_CATEGORIES`, `isKnownSchemaToken` and type `BrainSchemaVocabulary` of `core/paths`. Their importers take them from those doors.
- Every command, tool, hook entry and module that loads the door at its point of use loads the groups it reads instead.
- The submit of a write session takes the schema pack read from its caller, and refuses a caller that does not supply it. No file of the notes module imports an inner file of `core/claims`, `core/rules`, `core/brain/policy` or `core/brain/secrets` any more.
- The two censuses that follow handle members read the forms of both doors through one recogniser, and refuse a name that a file binds through both openers.

## Capabilities

### New Capabilities

- `claims-light-door` covers the shape of the claims door, the groups of the claims handle, what loading the door and a group loads, and how the censuses read two light doors.

### Modified Capabilities

- `claims-module`: the inventory of the door is the opener and the types, every operation being a group member.
- `rule-writer-inputs`: the port of the rule writers names group members, the claims door exports no name of a kernel, and the lane census resolves a port call through the claims opener.
- `notes-module`: no import of an inner claims file is left, and the reach census reads the claims groups the notes ports name.

The deltas apply once the changes that add those capabilities are archived.

## Impact

`src/core/claims/index.ts`, the new `src/core/claims/open.ts`, the files that load the claims door at their point of use, `write-session/engine.ts` and `panel.ts` of notes with the two handlers that submit a session, the door, load and route tests, the two censuses, the module page and the package manifest. `label-suggest.ts` and `tension-verdicts.ts` import the door of the decision model by name, each in a group of its own.

Commands, tools, hooks, stored bytes, outputs and every surface snapshot do not change. No route and no hook loads more files than on the base.

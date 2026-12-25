# Tasks

Slices 1, 2 and 4 can be built side by side. Slice 3 has two halves in one file and is one slice. Slice 5 is last.

## 1. Marks (side by side with 2 and 4)

- [x] 1.1 Test first: `tests/mcp/tool-annotations.test.ts`: the exact mark of every tool from its kind; every writing tool states `replaces`, no reading one does; a tool whose name or whose enum values say delete, remove, clear, purge, forget, reset, discard, unset, restore, overwrite or replace is `true` or stands in a list with its reason; the tools that can start a program outside the product; the same marks for each tool profile and for a token that may only read.
- [x] 1.2 `src/mcp/registrations/compose.ts` (field, check, passed on), the registration files under `src/mcp/registrations/core/` and `mcp.ts`; every row settled by reading its writer.
- [x] 1.3 `handleToolsList` in `src/mcp/server.ts` and the two scripts through one projection; the comment on `kind` in `src/mcp/tool-contract.ts`; the set of keys in `tests/mcp/mcp.test.ts`.
- [x] 1.4 Test: two reads sent at once over stdio give what the same two give in a row.

## 2. Refusals (side by side with 1 and 4)

- [x] 2.1 Test first: `tests/mcp/call-guidance.test.ts`: the scenarios; a property test over every schema of the table with generated calls (declared names only, all required, passes the guard once filled, no value of the caller); an accepted call is byte-identical.
- [x] 2.2 `src/mcp/argument-guard.ts`; the one call site in `invokeToolHandler`. No new file, so the load pins stay.

## 3. Query by ids and by the narrowest selector

- [x] 3.1 Test first: `tests/mcp/query-selectors.test.ts`: the scenarios; a property test over all subsets of the selectors; a property test that each row equals its single read; hidden against absent, byte for byte, by owner, reach and expiry. The change log names the call that was refused before.
- [x] 3.2 `src/mcp/coerce.ts` (the picker), `src/mcp/brain/query-tools.ts`, the read of a signal by id in `src/core/search/query.ts` behind the group `records`.
- [x] 3.3 `plugins/hermes/_schemas.py` from the live list; the Python tests with this checkout's `scripts/` first on the path.

## 4. Retired skills (side by side with 1 and 2)

- [x] 4.1 Test first: beside `tests/core/surface/` and `tests/mcp/` of the skills: the scenarios, both ways of offering, scores of the others unchanged.
- [x] 4.2 `src/core/surface/skills.ts`, `src/core/surface/skill-attach.ts`, `src/mcp/skill-tools.ts`.

## 5. Records and acceptance

- [x] 5.1 `docs/mcp.md`, the guide for skills, present features in `docs/catalog/setup.json`, `consolidation.json` and `skills.json`; `bun run scripts/mcp-surface.ts`, `bun run catalog:build`, the changelog under Unreleased. The size of the tool list before and after with `scripts/measure-token-surface.ts`.
- [x] 5.2 In a scratch home: list the tools as a full, a writer and a catalog server and with a read token; each refusal of the premises again; four ids in one call; a retired skill. The load tests pass with their present pins.

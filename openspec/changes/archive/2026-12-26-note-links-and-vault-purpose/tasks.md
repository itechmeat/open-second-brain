# Tasks

Slices 1 and 3 can be built side by side. Slice 2 needs 1. Slice 4 is last.

## 1. The graph and the open links (side by side with 3)

- [x] 1.1 Test first: the promises of the new group, in `tests/contract/`: rows with directions; the chain equals a plain search over the graph the caller may read, for generated notes, written names, aliases, hidden notes, hidden links and hidden aliases; the same answer for every order of input; with everything open the links equal the resolved ones of the index; the bound of six; nothing judged off the shortest chains; seen failing with a walk that returns the first chain found, with the judgement of links left out and with names resolved over all notes.
- [x] 1.2 `src/core/brain/link-graph/note-links.ts` (new, pure), the two reads in `graph-store.ts`, the group `noteLinks` in `open.ts` and the type in `index.ts`; `tests/helpers/link-graph-groups.ts`, `tests/contract/link-graph-door.test.ts`, `docs/modules/core/brain/link-graph.md`.
- [x] 1.3 Test first, then all written links in `src/core/search/store/links.ts`, all aliases in `store/aliases.ts` and their methods in `src/core/search/store.ts`.
- [x] 1.4 Test first: a target that is only a part of another word in the front matter does not count. Then the test for links in open text leaves `src/core/search/dangling-targets.ts` for `src/core/search/open-links.ts` in a group `openLinks` of its own; the present tests of links that resolve to nothing stay as they are.

## 2. The tool (after 1)

- [x] 2.1 Test first: `tests/mcp/note-links.test.ts`: the scenarios over a real index at local and remote reach and with the owner gate, hidden against absent byte for byte, a note deleted and a link removed after the index run, a hidden note that shares a name, an alias in a private region, one open direction of two.
- [x] 2.2 The definition in `src/mcp/brain/knowledge-tools.ts`, the handler in `src/mcp/brain/note-links-tool.ts` loaded on the call, the registration at the end of the table in `src/mcp/registrations/core/brain/link-graph.ts`; the row in `src/core/search/visibility-surface-registry.ts` (`tests/core/architecture/visibility-surface-census.test.ts`); the lists of tools: `tests/mcp/remote-reader-answers.ts`, `tests/helpers/tool-probe-catalogue.ts`, `tests/mcp/token-access-read-tools.test.ts`, `tests/mcp/mcp.test.ts`, `tests/mcp/visibility-matrix.test.ts`, `tests/core/install/tool-ceiling.test.ts`, `tests/mcp/list-pagination-census.test.ts` with the reason of the cap, `src/mcp/registry-guard.ts` with the reason for no preview budget, `tests/core/architecture/migration-gate-census/table.ts`.
- [x] 2.3 Its load figure as a new row in `tests/mcp/link-graph-routes.test.ts`; the present pins of the server start stay. The time at 10,000 notes with 60,000 links is measured.

## 3. The purpose (side by side with 1)

- [x] 3.1 Test first: `tests/mcp/vault-purpose.test.ts`: the scenarios in each scope, a link instead of a file, a file that cannot be read, the deferred mode, a withheld `brain_pulse`, the mark of a block, a path of the host for a remote caller, the bytes without a purpose; `tests/mcp/pulse-instruction-offsets.test.ts` and its fixture gain the case with a purpose of full length, the present numbers stay.
- [x] 3.2 `src/core/brain/vault-instruction-file.ts` (`readVaultPurpose`), the shared reach in `src/mcp/brain/`, `src/mcp/instructions.ts`, `src/mcp/instruction-segments.ts`, `handleInitialize` in `src/mcp/server.ts`.

## 4. Records and acceptance

- [x] 4.1 `docs/mcp.md` (the tool, the purpose, what a cut takes from the writer scope), the page that describes the instruction file, present features in `docs/catalog/`; the generated files, `docs/catalog/INDEX.md` inside its limit, the changelog under Unreleased.
- [x] 4.2 In a scratch home: two vaults, two servers, the handshake of each; a chain with a step against a link; the same questions at remote reach with a private note and a private region.

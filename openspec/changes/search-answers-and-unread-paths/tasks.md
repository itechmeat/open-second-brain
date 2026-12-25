# Tasks

Rules for every slice: the test is written first and is seen to fail. No load figure is raised, and no hook, command or tool that exists today loads an added file. No existing test is weakened. Unit files run with `--isolate`. Tests run on Linux, macOS and Windows: a folder without permission is made by a helper that skips by name where the system or the user ignores the permission, and the same cases run there through an injected reader that throws.

Order: 1, 2 and 3 are built one after another, because they share `indexer.ts`, `search.ts`, `types.ts` and `serialize.ts`. 4 and 5 can be built side by side with each other and with 1 to 3. 6 needs the scanner of comments only. 7 is last.

## 1. Unread paths (first; side by side with 4 and 5)

- [x] 1.1 Test first: `tests/core/search/walker.test.ts`: the callback for a folder, a file and the root; not for a missing path and not for a path outside the scope; without a callback the result is the one of before.
- [x] 1.2 Test first: new `tests/core/search/unread-paths.test.ts`: refresh, deletion beside it, readable again, folder without indexed notes, forced run and its record; rebuild refused for a folder, a file and the root with equal bytes of the live index and no call of the provider; `--skip-unreadable`; deletions only. A property test over random trees with random unread paths compares the kept documents with a list worked out from the tree.
- [x] 1.3 Test first: `tests/core/search/behind-count.test.ts`, `self-heal.test.ts` (damaged, missing, newer, only older), `link-ratchet.test.ts` (the record of the last full run); `index-vault-unexaminable.test.ts` stays green.
- [x] 1.4 `src/core/search/walker.ts`, `indexer.ts`, `self-heal.ts`, `pipeline/store-open.ts`, `search-error.ts`, `types.ts`, `serialize.ts`.
- [x] 1.5 `src/cli/search/verbs/indexing.ts`, `status.ts`, `src/cli/registrations/core/search.ts`; a new `tests/cli/search-unread-paths.test.ts` for the text, the refusal and the exit code.

## 2. Section and dates (after 1)

- [x] 2.1 Test first: `tests/core/search/chunker-heading-path.test.ts`: the replay equals a line-by-line reading of the whole note over a generated corpus with overlaps, fences, front matter and repeated headings.
- [x] 2.2 Test first: `tests/core/search/card-snippet.test.ts`, `disclosure.test.ts`, `outcome-shape-census.test.ts`: section and dates on rows and cards, every source label, `unknown`, the cut at 240, a semantic hit, two vaults. An answer without `details` is byte-equal to the one of before.
- [x] 2.3 Test first: `tests/core/search/query-cache.test.ts`: the two kinds of answer do not mix. `tests/mcp/search-expand-scopes.test.ts`: `section`, unknown section, repeated heading, private heading for a remote caller.
- [x] 2.4 `src/core/search/chunker.ts`, `cards.ts`, `search.ts`, `search-result.ts`, `serialize.ts`, `types.ts`, `query-cache.ts`.
- [x] 2.5 `src/mcp/search-tools.ts`, `src/cli/search/outcome-render.ts`, `src/cli/search/verbs/query.ts`, `expand.ts`, `src/cli/registrations/core/search.ts`.

## 3. Before the window (after 2)

- [x] 3.1 Test first: `tests/core/search/event-anchor-hard-filter.test.ts` for the date rules; new `tests/core/search/before-window.test.ts`: March and April, declared end, end in the text, no date, at most three, order, every other filter, results byte-equal; `withheld-page-every-shape.test.ts` with the new field, fresh and cached; `cross-vault.test.ts`.
- [x] 3.2 `src/core/search/pipeline/event-time.ts`, `pipeline/outcome.ts`, `search.ts`, `cross-vault.ts`, `types.ts`, `serialize.ts`; `src/mcp/search-tools.ts`, `src/cli/search/outcome-render.ts`.

## 4. The question of a long query (side by side with 1 to 3 and 5)

- [x] 4.1 Test first: `tests/core/search/embeddings.input-window.test.ts` and new `tests/core/search/query-focus.test.ts`: 499 and 500 characters, last of two questions, no question, one long sentence, a part longer than the window, surrogate pairs at the cut. A recording provider shows the text it was given. `retrieval-trail.test.ts`: the code and both lengths.
- [x] 4.2 `src/core/search/embeddings/query-embed.ts`, `semantic-phase.ts`, `belief-semantic-load.ts`, `vocabulary.ts`, `retrieval-trail.ts`, `pipeline/cache-slot.ts`.

## 5. The report of a pack (side by side with 1 to 4)

- [x] 5.1 Test first: `tests/core/brain/context-pack.test.ts`, `context-pack-packing.test.ts`, `context-pack-tail-trim.test.ts`: the pair 250 and 500, a guard, the attention block, a character limit, a budget of zero. A property test packs random candidates with random budgets, checks that each candidate appears once, and packs again with the named budget.
- [x] 5.2 `src/core/delivery/context-pack.ts` (both ways to build a pack and their early returns), `src/mcp/brain/pack-context-tools.ts`, `src/cli/brain/verbs/context-pack.ts`; `tests/mcp/context-pack-tool.test.ts`, `tests/cli/brain-context-pack.test.ts`.

## 6. The listings

- [x] 6.1 Test first: new `tests/core/search/annotations.test.ts`: counts against the property filter for every key and value of a generated vault, types, normalized keys, a page edited after indexing, smallest count, paging; comments with fences, several lines, two on one line, unclosed, private region, a note that disappears.
- [x] 6.2 `src/core/search/annotations.ts`, the shared comparison in `property-filter.ts`, the comment scanner in `chunker.ts`, the group in `open.ts`; `tests/helpers/search-groups.ts`, `tests/contract/search-door.test.ts`, `search-loads.test.ts`, `docs/modules/core/search.md`.
- [x] 6.3 `src/core/search/visibility-surface-registry.ts`, `tests/core/architecture/visibility-surface-census.test.ts`.
- [x] 6.4 Verbs: `src/cli/search.ts`, new `src/cli/search/verbs/annotations.ts`, `src/cli/registrations/core/search.ts`; new rows in `tests/cli/search-routes.test.ts`; the command snapshots in `tests/contract/snapshots/`.
- [x] 6.5 Tool: `src/mcp/search-tools.ts`, `src/mcp/registrations/core/search.ts`, `src/mcp/token-access.ts`; `tests/helpers/tool-probe-catalogue.ts`, `tests/mcp/list-pagination-census.test.ts`, `visibility-matrix.test.ts`, `agent-scope-matrix.test.ts`, `token-access-reads.test.ts`, a new row in `tests/mcp/search-routes.test.ts`; the tool snapshots. State the measured size of the description and schema.

## 7. Records and acceptance

- [ ] 7.1 `docs/cli-reference.md`, `docs/mcp.md`, `docs/modules/core/search.md`, `docs/catalog/search.json` (the verbs and the tool join existing features), `CHANGELOG.md` under Unreleased.
- [ ] 7.2 `plugins/hermes/_schemas.py` when the description or input schema of `brain_search` or `brain_context_pack` changed; the Python plugin tests with this checkout first on `PATH`.
- [ ] 7.3 `bun run catalog:build`, `bun run boundaries:update -- --base origin/main`, `bun run scripts/pack-manifest.ts --write`, the OpenClaw bundle when its bytes change.
- [ ] 7.4 In a scratch home: a folder without permission through refresh, status, rebuild and `--skip-unreadable`; a card and the expand of its section; March and April; both listings; a pack with the budget it named.
- [ ] 7.5 Times on 10,000 notes before and after: refresh without changes, query, listing.

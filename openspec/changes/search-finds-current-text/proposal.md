# Proposal

## Why

The store keeps every version of a brain page as a record, and the search index held each of them as a document. Text a person took out of a page, a rule, a topic or the pinned context was still found and shown, also after a rebuild, and a page made private stayed findable with its earlier shared text.

## What Changes

- The index of a store holds of each page, rule, topic, pin and line of the human view the text its reader sees now. What a later version replaced is left out field by field.
- A search refuses a record of which nothing holds any more, also while an index still holds its text. One of which only a part was replaced is shown until the index is brought in line.
- An index of an earlier release is brought in line by the first search or by a rebuild, and keeps the stored embeddings of every text that stays. The same happens when a server of an earlier release has read new records into it.
- A damaged line or a malformed record takes no valid text out of the search.

No record in a store changes, and the index format stays.

## Capabilities

### New Capabilities

- `current-text-search`: which versions of a brain text a search may answer with.

### Modified Capabilities

None.

## Impact

- `src/core/search/brain-store/` and `src/core/search/store/brain-records.ts`.
- `docs/brain-store.md`.

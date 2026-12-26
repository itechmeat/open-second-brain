## Why

A folder that cannot be read for a moment costs the index all its notes, without a word, and a rebuild then replaces the good index with the smaller one. Beyond that, a search answer does not say in which section a match stands, when a note was filed or written, or what held before the asked period. Nothing tells a caller which fields can be filtered by, and a context pack does not say how much budget it lacked.

## What Changes

1. Notes under a path that cannot be read stay in the index. A rebuild that would lose them is refused.
2. A hit names its section and its dates, each date with its source. An expand can return one section.
3. A search with a start date lists up to three earlier notes apart from the results, and its warnings name only pages the caller may read.
4. A long query is embedded by its question instead of its opening instructions.
5. Two listings: the properties that can be filtered by, and the notes that carry a comment.
6. A context pack says where each left-out entry is, whether the budget cut it, and which budget would hold all.

## Capabilities

### New Capabilities

- `index-unread-paths`: what a refresh and a rebuild do with paths that cannot be read.
- `search-hit-provenance`: section and dates of a hit, and the expand of one section.
- `search-window-carry`: earlier notes beside the results of a dated search.
- `query-embedding-focus`: which part of a long query is embedded.
- `search-annotations`: the listing of properties and of comments.
- `pack-budget-report`: what a context pack says about entries it left out.

### Modified Capabilities

None. No published capability covers these behaviours.

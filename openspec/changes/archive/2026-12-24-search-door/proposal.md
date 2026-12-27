# Proposal

## Why

Search is the largest domain unit of Open Second Brain without a door: 218 files that index a vault, rank what they find, measure recall and serve commands, tools and hooks. Its files reach inner files of the declared modules policy, secrets, claims, decision model, rules and link graph by 76 edges, so it cannot be declared. Code outside takes 310 value names from 106 of its files, many of them through `search-config.ts`, which re-exports 134 names and loads 517 files for a caller that wants the configuration resolver alone. Without the re-exports it loads 311.

The doors declared before this one hold an opener and types, and load an operation where it is needed. Search takes the same shape. An eager door over the present inventory would load the whole module at every hook that reads a search setting.

## What Changes

The change has two parts, one pull request each.

**Part 1, cuts, lowered facts and ports.**

- The door of the decision model becomes light, because search and its callers open it on hook routes when the decision rerank is configured.
- Names that a kernel door already declares are imported from that door. The mode vocabulary of the search trust gate moves from the rules module into search, which is its only user.
- `search-config.ts` keeps the names it declares. Its re-exports are removed and every importer takes the defining file.
- Every remaining operation of another module arrives as a port or is loaded at the point where it runs. Each port is checked by member name before the first read or write, and an absorbing catch lets that one refusal through.
- Rules, claims, policy and the link graph gain small read groups, so that a search loads the doors and openers of those modules and no other new file.
- The search command loads the file of the verb it runs, and four tool files load their search file when they run. This pays for the openers.

**Part 2, door and declaration.**

- `src/core/search/index.ts` exports `openSearch`, types and 12 dependency-free values that a table or a class check reads when its file is loaded. Every other value is a member of one of 44 groups.
- Commands, tools, hooks and other modules take their groups at their demand points. The importers that cannot do so without a larger contract change or an added load keep recorded edges, each with its reason.
- `core/search` is declared as a domain module of tier 1, with its contract page, promises, route pins and records.

Ranking, results, warnings, exit codes, tool schemas and stored bytes do not change. No hook and no route of another module loads more files than on the base before part 1, and each file that arrives at a traced point is named in the design.

## Capabilities

### New Capabilities

- `search-module`: the declaration, the light door, the ports, the loads and the promises of `core/search`.

### Modified Capabilities

- `kernel-doors`: the paths door gains the error class of a missing operation.
- `decision-model-module`: the door holds an opener and types.
- `rules-light-door`: three read groups are added, and five members move to search.
- `claims-light-door`: one read group is added.
- `policy-module`: two read groups are added, and the scope group gains one member.
- `link-graph-module`: one read group is added.

## Impact

- Code: `src/core/search/`, the openers of five modules, the composers of the commands, tools and hooks, and the importers of search.
- Preconditions: the declarations of the notes, link graph and portability modules are merged. The figures were measured on that base; the design marks those that are projected.
- Not changed: commands, options, tools, profiles, plugin records, settings, the index schema and the brain store.

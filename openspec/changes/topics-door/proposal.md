# Proposal

## Why

Topics of Open Second Brain hold what the owner and the agents work on over weeks. The command line, the MCP server, the note commands, the digests and the nightly pass read and change them. The unit has 29 files and no door, so other code takes 96 of its names from inner files. It resolves the configuration, the agent, the device and the platform folders by itself, and it takes values from inner files of the decision model and of the dream.

The first version of this change was written before policy, rules, claims, notes, the link graph, portability, the decision model and search had light doors, and before the dream decided to keep its registry of work operations. Its door, its context object and its lists no longer fit the tree. This version measures them again and keeps the intent.

Reading the code against its promises also found five that do not hold today:

1. Planning and its questions treat a signal the owner rejected, or made private after its capture, as an ordinary shared one.
2. The list and the show of topics give a partial answer without saying so when a shard is unreadable.
3. The wording question takes an unreadable state for a current one.
4. A freeze does not stop a topic change on a machine that has not switched to the store.
5. Text typed on a private topic is written to the shared partition when the item belongs to a shared topic that was merged into it.

## What Changes

Two pull requests.

**Part 1, corrections and seams.** Most of it starts now.

- A test for every promise that has none, written before any code moves.
- The five corrections, each a commit of its own with its test. The first four go ahead of the rest as a change of their own.
- Facts a kernel module owns are imported from its door. The readers of standing verdicts leave the file of the closed questions, so a read of topics no longer loads them.
- The agent, the device, the folders, the budget, the facts of the decision model and the operations of the dream arrive from the caller. One composer loads them before the first write. The registration of the topic operations becomes an explicit call with the same set and order.
- A missing member is refused by name before the first read or write, and no catch hides it.

**Part 2, the door.** It starts when `core/dream` is declared.

- `src/core/topics/index.ts` exports `openTopics`, types and the constants a table reads while it loads. Every operation is a member of a group loaded by a literal dynamic import.
- Commands, tools, the digest, the doctor and the maintenance lane take the groups. The board, the pulse board, the human view, repairs and the hooks keep recorded edges until their own modules are declared.
- `core/topics` is declared as a domain module of tier 1, with its contract page, promises, route pins and records.

Apart from the five corrections, answers, exit codes, records, prompts, schemas, the order of served work and stored bytes do not change. No route, hook or command loads more files than on its base.

## Capabilities

### New Capabilities

- `topics-module`: the promises, corrections, ports, declaration, light door and loads of `core/topics`.

## Impact

- Code: `src/core/topics/`; the commands `topic`, `brain note`, `brain digest`, `brain dream` and `dream`; the tools and resources of the same subjects; `src/core/delivery/digest.ts` and `store-status.ts`; three doctor files; two files of the maintenance lane; one file of the board.
- Preconditions of part 1: the search change. The slices marked in `tasks.md` also wait for the corrections of the dream. Preconditions of part 2: part 1 and `dream-door`.
- The change does not wait for `store-migration-door`. Topics import one file of that unit, which is an exception while the unit is undeclared.
- No delta of another capability: every group topics need from the decision model exists.
- Not changed: commands, options, tools, settings, the store format, the topic format and the registry of work operations.

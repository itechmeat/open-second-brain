# Proposal

## Why

Three faults of the pulse board could put records where no board reads them, or stop the page:

1. The watch service gives a new number to an item that lost its number when two machines raised at once. It read the board from the store it holds and appended the renumber to the store the machine config named at that moment. After a change of the config the record of one store went into another at every check, and the item kept its lost number.
2. On a frozen store that append is refused. The refusal ended the check, so the page file could miss a rewrite and the web page stopped following the board until the freeze was lifted.
3. A board write inside a private operation answered `ok`, but its records went to the `private` partition, which no board reads.

## What Changes

1. A renumber goes to the store the board was read from, as every other board record does.
2. A renumber the store refuses (a freeze, a migration, a partition this machine does not hold, a record that may not go to `shared`) waits; any other failure still ends the check. The rest of the check runs, the page and the web page follow the board, the service's log names the reason once, and the first check that can append it does.
3. A board write inside a private operation is refused by name before anything is written. It is not moved to `shared`: a private operation's records never leave `private`, and the board is `shared` only.

## Capabilities

### New Capabilities

- `pulse-renumber-store`: where the board's records go, and what the watch service does when the store takes none.

## Impact

`src/core/pulse/handler.ts`, `move.ts` and `adopt.ts`, `src/core/pages/pulse/watch.ts`, the shared settings commit (`src/core/brain/policy/settings-store-commit.ts`), and the store write (`src/core/store/dual-write.ts`, `store-write.ts`), which gains the failure reason `shared-only`. `docs/mcp.md` and `docs/brain-store.md`. No setting, command, tool schema or stored format changes.

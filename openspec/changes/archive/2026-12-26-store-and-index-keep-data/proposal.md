# Proposal

## Why

Commands that ought to change nothing of what a brain holds could set it aside, double it or lose it.

- A machine that uses the brain store and has not recorded it reads the store only while the vault has no `Brain/` folder. `o2b index`, `o2b brain init` and `o2b brain migrate-store` made that folder, and the records in the store were no longer found.
- A vault whose `Brain/vault-id.json` was missing got a new id, or was imported without one. Every item was then in the store twice, which cannot be undone.
- A search at the wrong moment stopped a rebuild of the search index or left an empty file in its place. With two previous indexes beside the live one every rebuild was refused, and a failed swap could cost stored embeddings that had been paid for.

## What Changes

- `o2b index` and `o2b brain init` create no `Brain/` folder where the brain of the vault is in a store, and `o2b brain migrate-store` connects the machine without one. The doctor names a machine that left its store and the command that brings it back.
- One rule tells the id of a vault, and every import, `o2b brain init` and the automatic migration ask it.
- A migration waits for the completion record of another machine that began first, and says what to do when sync does not bring what is missing.
- One plan decides which previous search index may go, before the build and at the swap. A read opens the index that is live, and never creates the file.

No record in a store is rewritten, no format changes and no setting is added. Records that are in a store twice already stay.

## Capabilities

### New Capabilities

- `store-connection`: which commands may create the `Brain/` folder of a vault, and how a machine comes back to its store.
- `vault-store-identity`: which id a vault has in a store, and when an import waits.
- `index-rebuild`: which previous search index may go, and what a search and a rebuild may do to each other.

### Modified Capabilities

None.

## Impact

- `src/core/store-migration/`, `src/core/install/`, `src/core/store/`, the migration checks of the doctor, and the commands `o2b index`, `o2b brain init` and `o2b brain migrate-store`.
- `src/core/search/indexer.ts`, `parked-index.ts`, `open.ts` and `store/lifecycle.ts`.
- The model of the store migration: the row `laterMachineWaitsForCut` also covers the marks of imported records that arrive before the completion record.
- `o2b brain init` exits 1 in states where it used to exit 0, and prints the id it took, `vault_id` under `--json`.

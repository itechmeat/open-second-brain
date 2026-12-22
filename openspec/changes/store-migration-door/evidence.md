# Evidence

Measured on Linux x64 against scratch vaults. Part 1 without its ports M4 and M5.

## Catches around a call of a port

Every call of a member of M1, M2, M3, M6 or M7 that stands inside a `try` with a `catch`, found by a walk over the syntax blocks of the unit. "Entry" is the check in the first statement of the entry point, before any read. "Rethrows" is the catch that lets `MissingOperationError` out before it answers.

| Place | Call | Rule | Case |
| --- | --- | --- | --- |
| `auto-worker.ts`, creating the store | `createStore` | entry, rethrows | `operation-inside-run.test.ts` |
| `auto-worker.ts`, the attempt | `createStore`, `runUpgrade` and the whole migration | entry, rethrows | as above |
| `auto-worker.ts`, `runAutoStoreMigration` | the whole start | entry, rethrows | as above |
| `backup.ts`, the snapshot attempts | `ensureOwnerOnlyRoot`, `copyOwnerOnly` | entry, rethrows before the retry | as above |
| `backup.ts`, the backups | the same two | entry, rethrows | `operations-required.test.ts` |
| `migrate.ts`, the dream owner claim | `claimDreamOwner` | entry, rethrows | `operation-inside-run.test.ts` |
| `migrate.ts`, the switch | `writeDeviceSettings`, `placeDeviceTokens` | entry; the catch records the failure for its cleanup and raises it again | `operations-required.test.ts` |
| `rollback.ts`, two steps | `handBackDeviceTokens`, `removeDeviceTokens` | entry; as above | `operations-required.test.ts` |
| `retire-adopted.ts` | `readProceduralState` | entry, rethrows | `operations-required.test.ts` |
| `auto-removal.ts`, the removal and the whole run | the removal | entry, rethrows | `operations-required.test.ts` |

With the rethrows of `auto-worker.ts`, `backup.ts` and `migrate.ts` taken out, 5 of the 10 cases of `operation-inside-run.test.ts` fail, one for each member. The five cases of an ordinary failure pass in both forms.

The cases named for `retire-adopted.ts` and `auto-removal.ts` prove the check at the entry. Their rethrows have no case of their own.

## Properties with their behaviour disabled

| Property | Disabled | Result |
| --- | --- | --- |
| G2, a rollback an earlier release began | the vault stays bound to the store | 2 of 4 cases fail |
| G2, a removal an earlier release began | the record of the removal reads as absent | 1 of 4 fails |
| G3, a newer store format | the format check of `store-inspect.ts` | 1 of 10 fails, the move of the store into the vault |
| G6, the stop between the snapshot and its record | the state says "backed up" first | 1 of 6 fails |
| A freeze survives both directions | the carry | 8 of 20 fail |

G1, G2 for a stopped migration, G4, G5, G6 for the failed write and G9 were each run the same way, and each failed.

G3 states a limit. At the nine other entries a second check refuses the store as well, so taking out this one alone does not show there.

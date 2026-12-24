# Module `core/maintenance`

The host module of Open Second Brain that keeps an installation and its vaults current: the refresh of a vault at the start of a session, the upgrade of its settings file and its instructions, the automatic upgrade and the rebuild of a stale index, the start of detached programs, the state of the dependency tree, and the composition of the operations the pulse board, the task board and the human view take from this machine. It is used through its door, `src/core/maintenance/index.ts`. The door exports `openMaintenance()` and types; every operation is a member of one of the ten groups `pulse`, `board`, `boardStore`, `viewPass`, `current`, `programs`, `upgrade`, `upgradeState`, `reindex` and `dependencies`, loaded with its own files at the point of use. The groups with their files are pinned in `tests/contract/maintenance-door.test.ts`.

The refresh takes the host of the migration and the operations of the search configuration from its caller and opens the doors of the migration, the search and the dream itself, all of them before its first step, so that no wait is added between the steps. A plan of an upgrade and the automatic upgrade take `loadBrainConfig` and the settings file of a new vault, `DEFAULT_BRAIN_CONFIG_YAML`, from the caller; a refresh in the foreground upgrades through the host of the migration. A missing operation is refused with a `MissingOperationError` that names it, before anything is written (`tests/contract/host-missing-operation.test.ts`); the server and the hook that refresh in the background name it on standard error and go on (`tests/cli/mcp-stdio-vault-refresh.test.ts`, `tests/hooks/active-inject-dream-day.test.ts`).

## State

The module owns the record of a failed automatic upgrade and the claim of its worker, one for each vault, and the log of the rebuild. The settings file belongs to its user, the index to `core/search`. In the process it keeps the last look at the dependency tree, in `dependency-tree.ts`; it depends on no vault.

## Promises

1. Bringing a vault current neither fails for a step that fails nor waits for a step it starts in the background (`tests/core/maintenance/ensure-current.test.ts`, `tests/core/maintenance/ensure-current-auto-migrate.test.ts`).
2. At most one worker upgrades a vault at a time (`tests/core/maintenance/self-heal-upgrade.test.ts`).
3. A repeated failure doubles the time until the next automatic upgrade, and an explicit upgrade clears it (`tests/core/maintenance/self-heal-upgrade.test.ts`).
4. An upgrade keeps the values, the order and the comments of the settings file (`tests/contract/maintenance-promises.test.ts`).
5. An upgrade writes nothing over a settings file that does not parse, nor while a migration holds the vault (`tests/contract/maintenance-promises.test.ts`).
6. An upgrade writes nothing into a frozen vault (`tests/core/install/write-guards.test.ts`).
7. Vaults do not affect each other: a failure recorded for one holds nothing off in another (`tests/contract/maintenance-promises.test.ts`).

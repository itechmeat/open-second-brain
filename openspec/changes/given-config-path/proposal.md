# Proposal

## Why

A machine can hold two brains of Open Second Brain, and a command or a program can name one of them by its configuration file. Some operations take that path, or the vault of that brain, and then read or write the store of the brain the process environment names. Reproduced with two scratch brains, the operation given brain A and the environment naming brain B:

| Given brain A | What happened | Reached by a released command |
| --- | --- | --- |
| `o2b brain claims --config` | Showed the rules of B; with `--rebuild` it wrote the claim graph under B | Yes |
| `o2b brain decision record` and `open` with `--config` | The decision, its log line and the clock went into B | Yes |
| `o2b brain lifecycle tombstone` and `correct` with `--config` | The rule changed in A, the receipt of the change went into B | Yes |
| `o2b search index` and `query` with `--config` | The metrics rows went into B | Yes |
| `o2b mcp token mint` with `--config` | The token went into the store of B | Yes |
| `o2b bootstrap` with `--config` | A lock was written into the device state of B | Yes |
| `o2b mcp token list`, `o2b init`, `o2b discipline report`, `o2b install --check` with `--config` | Showed what B holds | Yes |
| The pinned context, a schema change, the apply step of a daily pass | Written into the store of B | No |
| `regenerateActive` with the configuration of A | The digest was written under the store id of B | No |
| `rememberKey`, also below a keyed rule and a batch of notes | The receipt went into the store of B, nothing into A | No |
| `recordLineageObservation` | The observation went into the store of B | No |
| `saveSessionCheckpoint` | All records of the checkpoint went into the store of B, nothing into A | No |
| `applyRemediation`, the rule drifted in both brains | The repair was written into B | No |

The server and the daily pass open the scope of their configuration first and are not affected. A hook is given no configuration, so the environment decides there as it should. "No" rests on a census of the callers.

## What Changes

1. A command given `--config` runs whole under that file. A line on which the router and the command would read two different values is refused, and a command the run prints acts on the same brain.
2. The two digests, their cache path and the question whether they are rendered on demand use the configuration path the operation was given, and so do the two readers of the digest beside them.
3. The receipts, the session summary, the lineage ledger and the session checkpoint take a configuration path and hold to it in every step. A keyed rule and a batch of notes hand theirs on.
4. The pinned context, a schema change, the write protection of a host, the apply step of the daily pass and the work id of a captured session hold to the path they are given.
5. The repairs of lane ids and of drifted rules take a path. The daily pass was right, because it runs under its own configuration; a direct call of either repair was not.

The path decides which configuration file is read. It does not outrank the variables of the environment that name a store or a vault directly: they win, also over a given file, as before.

Without a given path every operation behaves as before. No stored form, tool, hook, flag or setting changes, and no load point gains a file.

## Capabilities

### New Capabilities

- `given-configuration`: an operation or a command that is given a configuration path takes its brain from that file and not from the file the environment names.

### Modified Capabilities

None.

## Impact

- 30 product files under `src/`, one hook, nine new test files, and the two inventories that find the command switch by its name.
- A correction of behaviour. It depends on no other open change; several open changes edit the same files, and the later one to merge resolves that.

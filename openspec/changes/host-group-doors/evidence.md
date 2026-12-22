# Evidence

Runs on scratch homes and vaults only. A disabled-behaviour run changes the named code, runs the named test, reads the failed assertion and restores the code.

## Disabled behaviour

| Test | Behaviour disabled | Failed assertion | Restored |
| --- | --- | --- | --- |
| `tests/hooks/pretool-host-backup.test.ts`, the ignore file of the first project backup | the line `!.gitignore` of the marker in `src/core/install/pretool-host-backup.ts` | the text the hook writes equals the text of the core file | 31 pass |

Each was run with `bun test --isolate <file>`.

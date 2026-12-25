# Module `core/project-history`

The host module of Open Second Brain that reads what a project on this machine has been: the commits of a local git repository, the decisions they hold, the structure of its code as an architecture note, the history of a note, the report of the code graph partner, where the project stands when a session starts, and what git knows of the work of a session. It is used through its door, `src/core/project-history/index.ts`. The door exports `openProjectHistory()` and types; every operation is a member of one of the six groups `repository`, `history`, `architecture`, `noteHistory`, `codegraph` and `resume`, loaded with its own files at the point of use. The groups with their files are pinned in `tests/contract/project-history-door.test.ts`.

The MCP tools, the hook of a session start and the worker that captures session events take the door; the worker hands the reads of the group `repository` to the board. The `resume` group reads nothing itself: the hook hands it the records, the events and the checkout, and gets the text. Commands and one hook library keep the imports recorded in `boundaries/baseline/`, and so do two files that no declared module holds: the lifecycle of sessions, which reads the layout of a repository, and the diagnosis of the installation, which looks for the code graph partner. The board and the migration of the store receive their readers from the caller.

## State

The module owns the ledger of commits with its watermark for each repository, and the generated parts of an architecture note. The repository belongs to its user and is only read. It keeps no value in the process.

## Promises

1. A read changes nothing in the repository (`tests/contract/project-history-promises.test.ts`).
2. A commit id that is not a full one is refused before git starts (`tests/core/brain/git/reader.test.ts`).
3. A folder without a history and a history without commits are different answers (`tests/core/brain/git/ingest.test.ts`), and a git that gives no answer on the work of a session is an error with a name, never "no commits" (`tests/core/project-history/work-reads.test.ts`).
4. A commit is stored once, however often the history is read (`tests/contract/project-history-promises.test.ts`).
5. The text the operator wrote into an architecture note survives the next generation (`tests/core/brain/architect.test.ts`).
6. A frozen vault gets nothing (`tests/core/install/write-guards.test.ts`).
7. Vaults do not affect each other (`tests/contract/project-history-promises.test.ts`), and what a session start is told of a project names no other project and no private record (`tests/core/project-history/resume-block.test.ts`, `tests/hooks/session-resume.test.ts`).

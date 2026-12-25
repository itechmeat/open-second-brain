# Module `core/board`

The domain module of Open Second Brain that owns this machine's private task board: the cards of the user's sessions, their columns and histories, the capture of new work, the text and export forms of the board, and the board's part of the daily pass. It is used through its door, `src/core/board/index.ts`. The door exports `openBoard()`, the constants that tables of commands, tools and hooks read while they load, and types; every operation is a member of one of the 15 groups of the handle, loaded with its own files at the point of use. Seven of them serve others: `passStep` (the step of the daily pass, for `core/upkeep`), `names` (the names of the board's files in a view folder, for the human view and the doctor), `health` (whether nothing was captured while sessions ran, for the doctor), `observed` (the cards that follow the work of a session, for the worker that captures its events), `view` (the projection, the columns and the marks the board pages of the human view are made with), `page` (the reads and the renderers of the HTML page, for `core/pages`) and `dreamWork` (the work operations of the daily pass, for `core/maintenance`). The groups with their files are pinned in `tests/helpers/board-groups.ts`, to which `tests/contract/board-door.test.ts` holds the opener. Promises 1 to 6 are tested through that door in `tests/contract/board-promises.test.ts`, promise 7 in `tests/contract/board-two-vaults.test.ts`.

A caller supplies four things, and the module resolves none of them. `BoardStoreSource`, built by `src/core/maintenance/board-store.ts`, looks at the configured store, opens it for a write, names its root and the configuration path, and carries the fold of the topics, which every read of the board takes, the rewrite of its page included; a call that names an open store instead gives the fold beside it. `BoardHost` gives the environment of the calling session, the home folder, the machine configuration, the agent name, the layout of a repository and the session folders. `BoardDreamInputs` hands the step of a pass the functions of the queue and of the owner, the reads of the topics and the read of the view writer, which its entry has loaded before the pass starts. `BoardTopicCompletion` holds the five functions of the topics a milestone is completed with; the command and the tool load them before the action. An entry refuses a value without a member it reads with a `MissingOperationError` that names the member, before its first read or write, below local reach too; no catch of the module hides that refusal. `tests/core/board/store-source-order.test.ts`, `host-members-required.test.ts` and `dream-inputs-required.test.ts` hold each member at each entry.

The group `observed` reads neither a transcript nor git: `ObservedHost` hands it the turns of the sessions door, the lines of a typed request that may be shown and the reads of `core/project-history`. It keeps its own record of each session before it writes to the board, so a run that was stopped is completed by the next one and makes no second card. `tests/core/board/observed-work.test.ts` holds it to the specification.

The module builds three work operations for the queue of the daily pass and registers none: `src/core/maintenance/board-dream-work.ts` registers them when a surface that reads the queue loads. While they are missing, the inputs of a pass, the digest and the dream executor are refused by name (`tests/core/board/board-work-registration.test.ts`, `digest-board-registration.test.ts`, `tests/mcp/dream-executor-registration.test.ts`). An operation takes the reads of the topics from the context of the queue it is reread, served or applied in (`boardTopics`), and refuses a queue made without them by name.

## State

In a store the module keeps the stream `board` of the private partition: the cards with their moves, notes, claims and proposals, and the placements of projected items. On the device, in the state folder of the store, it keeps the page of the board, the index of the transcripts of sessions, the day of the quiet notice, a record of the work of each session (identities, times, positions and paths, no text of a request; it goes seven days after its last change) and the ledger of the session logs it has read. In a vault it keeps nothing.

The board shows items it does not own: the pledges and the obligations of `core/commitments` and the milestones of `core/topics`. It writes them only through the writers of those modules.

One value outlives a call: the work items whose session log cannot be reached (`unreachedItems` in `board-candidates-operation.ts`), held for each store by its id. It is listed under Exceptions.

## Promises

1. The board is a function of its records: the same records give the same cards, columns and histories whatever their order, and a record read twice counts once.
2. The board answers only at local reach, on a machine that holds the private partition. Below local reach every entry gives its fixed refusal or nothing and reads nothing. A machine that lost the partition loses the page and the transcript index with it.
3. Every record of the board is private and of this device, and a record of another device changes nothing. A pledge or an obligation whose page the caller may not read is answered as one that does not exist.
4. A transition is checked before anything is written, and a refused one writes nothing. Showing the board writes no card. A freeze, a held migration gate and a damaged clock of the device keep the effect they have on the writers of the store; the step of a pass that meets the clock warns with the command that restores it.
5. A captured card rests on a source that was checked: a quote is kept only when a turn of the role its kind may claim holds it. Card text reaches an agent only inside a fence that marks it as data.
6. The caller passes the store, the host, the functions of the topics and the functions of the pass. One configuration decides every read and write of a call, and a missing operation is refused by name.
7. Vaults do not affect each other: work on one board changes nothing that is shown of or written into another in the same process.

## Known limits

- The checkpoint of a session writes its own ledgers, and the part of a pass outside the board its digest cache and repair mark, through functions that take no configuration. A command and a tool run them in the scope of the configuration they were given (`withConfigFile`); a caller in process with no scope reaches the brain the environment names. The board itself hands its configuration to every function that reads or writes a brain, `listPledges`, `listObligations`, `fulfillPledge`, `completeObligation`, `readTriggers`, `createTriggers` and `readLineageLedger` among them.
- A store that cannot be opened gives an empty lane fold and no error, so a pledge in quarantine is shown while the store cannot be read.
- Importers outside keep recorded edges to inner files where they read in one synchronous call for a module that has no door yet, or where the door would raise the load of a hook or a command. `tests/contract/board-door.test.ts` pins each with its files.

## Exceptions

- C1 the reach of the caller (`store/caller-reach.ts`): until no file of the board reads it and the caller passes the reach. The store reads the same scope, and two sources could disagree
- C1 the configuration of `laneVaultRoot` without a vault, of `deviceStateDirFor` and of the session ledger: until each of them takes a configuration
- S1 the unreachable work items (`unreachedItems` in `board-candidates-operation.ts`, keyed by store id): until the composition of the server holds one board handle for its lifetime and the value becomes that handle's state

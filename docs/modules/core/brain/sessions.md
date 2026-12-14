# Module `core/brain/sessions`

The host module of Open Second Brain that imports agent session logs: it recognises the format of a log from its content, reads its turns, writes what they carry into a vault, and reports which logs on the machine were never imported. It is used through its door, `src/core/brain/sessions/index.ts`; the promises below are tested through that door in `tests/contract/sessions-promises.test.ts`, one numbered group per promise.

## State

The module owns the import ledger of each vault: the content hash, runtime and import time of every log recorded as imported, kept in the machine state of that vault, which the state layout places in the vault folder or in the device-local state. It also owns the resume checkpoint of each import in progress, kept in the same machine state and removed when the import completes. The signals and other records an import writes belong to the modules it calls. One process-wide counter, the largest window the line reader has retained, serves measurement only and depends on no vault. Every other value it computes is returned to the caller.

## Promises

1. A log's format is decided by its content. Unless the caller names a format, the adapter is chosen from the head of the log, from a closed set of registered formats. A head that no adapter claims gives no adapter. A named format selects that registered adapter without reading the head, and a request for an unregistered format fails and names every registered format. No input falls back to a parser of another format, and importing a log of no registered format without a named format fails with a session import error and writes nothing.
2. The detection head holds whole lines of a regular file. A missing path gives an empty head, and so does a directory or any other file that is not regular, which is never opened for a read. A last line that ends at the end of the file without a newline counts as complete.
3. An import is idempotent and a dry run writes nothing. A second applied import of an unchanged log into the same vault creates no signal and reports each item of the first run as already present. A dry run leaves every file of the vault byte-identical while reporting its counters.
4. Discovery judges by content and writes nothing. A log is outstanding until its import is recorded, and imported afterwards for as long as its bytes are unchanged, whatever its modification time. A log whose bytes change is outstanding again. Discovery itself writes nothing, neither into the vault nor into the machine state that holds the import ledger.
5. Vaults do not affect each other. Operations on one vault do not change what the module reports for, or writes into, another vault in the same process.

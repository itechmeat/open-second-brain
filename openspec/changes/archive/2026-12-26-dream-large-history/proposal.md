# Proposal

## Why

With a large session history the dream day never closes. Reading the session logs before a pass had a fixed limit of 20 seconds, and past it nothing that was read was used: the answers the dream agent had already given stayed unapplied, in every pass. And a take of the dream agent was limited by the number of items only: one answer could hold several hundred thousand characters, while an agent host shows its model far less. The session then never saw the items, which stayed leased until the lease ended. The hint for such work named a setting of the decision model, which had no part in it.

## What Changes

1. The logs the accepted answers point to are read first and apart from the search for new logs, only as far as the offer reaches.
2. The limit of the reads is half of what the pass has left. What was read before it is used, and the search goes on in the next pass from a place kept in the scan ledger.
3. The answer of a take has a size limit, measured as it is sent. Items that do not fit are not leased. An item above the limit is handed out in parts and answered once after the last.
4. The tools of the dream executor declare `anthropic/maxResultSizeChars`. Nothing depends on it.
5. `not-reached` names what held the dream agent, from its last run on the machine.

## Capabilities

### Modified Capabilities

- `board-dream`: the sequence and the time limit of the reads before a pass, and a search that spans passes.
- `dream-model-work`: the size of a take, items in parts, and the cause named for work that was not reached.

## Impact

1. Code: `src/core/board/` (`dream-reads.ts`, `session-logs.ts`, `provenance.ts`, `scan-ledger.ts`, `board-candidates-operation.ts`, `dream-step.ts`), `src/core/dream/queue/` (`queue.ts`, `serve.ts`, `run-record.ts`, `operations.ts`, `status-view.ts`), `src/mcp/dream-executor.ts`, and the four callers of a live pass, which hand over the time that is left.
2. Stored data: the scan ledger of the device gains an optional field `scan_after`, and the device-local run record an optional count `parts_left`. An older release ignores both. No record of the store changes.
3. Settings keep their meaning: `dream_agent_batch` is the highest number of items of a take, and the safeguard times are only read.
4. A queue that is stuck empties in the following passes without a command.
5. Not in this change: an answer of the agent above 64,000 characters is still refused, an offer whose log cannot be read in three passes is still closed, and a log above 64 MiB is still not offered.

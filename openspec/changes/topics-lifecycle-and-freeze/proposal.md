# Proposal

## Why

Four faults of topics and of the content freeze:

1. Topic planning read the capture of a signal and not what happened to it later. A signal the owner had rejected, removed or marked as a tombstone was still asked about, and one made private after its capture was still asked about in the shared partition, so its text could reach a hosted decision provider and every device. A rollup of facts had the same gap for a rule made private after its item was planned.
2. The list and the show of topics answered from what could be read and did not say that a file could not be, so a topic in the unread file looked absent.
3. The wording of a new topic took an unreadable state for an unchanged input, so an answer written for an older input was accepted.
4. On a brain that keeps its pages, a content freeze and a running store migration did not stop topic writes, card writes, placements, the board's part of a pass, the pulse board, the subjects of rules and content repairs, although `docs/cli-reference.md` says that a freeze stops every content write.

## What Changes

1. Planning and its closed questions follow the lifecycle records of a signal, and an item planned before is closed or moved to private at its next take.
2. `o2b topic list`, `o2b topic show`, `brain_topic`, the topic resource and the digest say that the topics could not be read in full; the commands exit 1, as an incomplete review does.
3. The input of a wording over an unreadable state is unavailable: the item waits.
4. Every such write is refused by a freeze and by a running migration, with the message and the exit code `o2b brain feedback` has, before its first record. A command that meets a freeze prints one line instead of a stack trace.

## Capabilities

### New Capabilities

- `topic-signal-lifecycle`: planned work and its questions follow a signal that was rejected, removed or made private.
- `topic-read-gaps`: an answer over topics that could not be read in full says so, and a wording waits for a whole read.
- `content-stop`: a freeze and a running migration stop every content write that goes to the store, on every brain.

## Impact

`src/core/topics/`, `src/core/dream/queue/`, `src/core/board/`, `src/core/pulse/`, `src/core/rules/`, `src/core/repairs/`, `src/core/store/`, `src/cli/dispatch.ts`, `src/cli/topic.ts`, `src/mcp/brain/topic-tools.ts` and the digest. An answer of `list` or `show` gains `incomplete` when a file could not be read, and nothing otherwise. No setting, command or stored format changes.

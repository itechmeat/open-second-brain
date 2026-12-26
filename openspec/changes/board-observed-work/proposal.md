# Proposal

## Why

The task board waits for an agent to call it. In four weeks 6 of 847 sessions did. The board is to fill and move by itself.

## What Changes

1. Work a session did on a person's typed request becomes a card, from facts in the transcript and in git, with the person's words as its quote.
2. The card goes to Done when the work is committed, and to To do when the session leaves it open.
3. **BREAKING for the board's contract:** a rule may close a card, its own only and with evidence.

## Capabilities

### New Capabilities

- `board-observed-work`: a card from work that was seen, and how it follows the work.

### Modified Capabilities

- `board-capture`: observed work is a source beside the agent's calls.
- `board-cards`: a rule may close its own card with evidence.

## Impact

1. Code: `src/core/board/`, `src/core/project-history/`, `src/core/brain/sessions/`, `src/core/paths/session-adapter.ts`, `src/core/store/partition-leave.ts`, `hooks/lib/capture-worker.ts`, `hooks/lib/capture-observed.ts`.
2. A new protocol model `verification/observed-work/`.
3. A server that still runs from before the update shows the board without these cards until it is restarted.
4. No command, tool, setting or skill is added.

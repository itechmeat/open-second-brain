# Proposal

## Why

`event_time` of `brain_feedback` is stored as the date of a signal, but was read by a parser that takes nearly any text. Words were read in the time zone of the machine, so `May 2 2023` became the day before, and `2023-02-31` became 3 March. Nobody was told.

## What Changes

- `event_time` takes an existing day, or a time of an existing day with `Z` or an offset. Everything else is refused with the accepted forms, before anything is written.
- A time without a zone is read as UTC, so the stored day does not depend on the machine.

## Capabilities

### New Capabilities

- `exact-event-time`: which dates a signal may be given.

### Modified Capabilities

None.

## Impact

- `src/mcp/coerce.ts` and the tool `brain_feedback`. The schema of the tool stays.

# Proposal

## Why

A note whose text holds an ISO duration beyond the calendar, for example `P999999Y`, is never indexed: the run reports `Invalid Date` for the file, ends with success, and search does not find the note. The same text in a signal stops a dream pass.

The install adapters of Grok Build and Aider add their part to a host configuration that does not parse, while the adapters of JSON hosts refuse such a file. A refusal by these two needs a parser that accepts every file the host accepts.

## What Changes

- A duration whose end is no day of a four-digit year, and a day the calendar does not have, are no time constraint. The note is indexed and the pass goes on.
- The adapters of Grok Build and Aider keep adding their part without judging the file. No parser this program can rely on accepts every file these hosts accept, and a file the host accepts must not be refused. Tests hold both sides: such a file is not refused, and an uninstall gives a file that does not parse its text back.

## Capabilities

### New Capabilities

- `temporal-text`: which dates and durations in a text set a time window.
- `host-config-text`: what an install does with a TOML or YAML configuration it cannot judge.

### Modified Capabilities

None.

## Impact

- `src/core/brain/temporal-extract.ts`, read by `src/core/search/event-anchor.ts` and `src/core/dream/dream-plan-topics.ts`, which do not change.
- `src/core/install/adapters/grok.ts` and `src/core/install/adapters/aider.ts`: comments only.

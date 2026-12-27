# temporal-text Specification

## Purpose

State that a day or duration outside the calendar sets no time window and stops neither the index nor a dream pass.

## Requirements

### Requirement: Text outside the calendar sets no time window

A day the calendar does not have, and an ISO duration whose end is no day of a four-digit year, SHALL set no time window. Such text SHALL NOT keep a note out of the index and SHALL NOT stop a dream pass. A valid day beside such a duration SHALL still count as a lone day. A duration beside an impossible day SHALL NOT be counted from the clock.

#### Scenario: A note names an impossible duration
- **WHEN** a note whose text holds `P999999Y` is indexed
- **THEN** the run reports no error for it and search finds the note

#### Scenario: A valid day stands beside it
- **WHEN** a note holds `2026-03-04` and `P999999Y`
- **THEN** its time window is that day

#### Scenario: A signal names an impossible day
- **WHEN** a dream pass promotes signals whose text holds `2026-13-45 for P1D`
- **THEN** the pass completes and the rule has neither a start nor an end

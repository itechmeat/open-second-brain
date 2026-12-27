# exact-event-time Specification

## Purpose

How the time of an event given with a signal is read: exactly, or refused.

## Requirements

### Requirement: The date of a signal is taken exactly or refused

`brain_feedback` SHALL store the `event_time` it was given, whatever the time zone of the machine, or refuse the call. A refusal SHALL name the accepted forms and SHALL leave nothing written.

#### Scenario: Words

- **WHEN** `event_time` is `May 2 2023`
- **THEN** the call is refused and the message names `YYYY-MM-DD` and the form of a time

#### Scenario: A day that does not exist

- **WHEN** `event_time` is `2023-02-31`
- **THEN** the call is refused, and no signal is stored for 3 March

#### Scenario: A day

- **WHEN** `event_time` is `2023-05-02`
- **THEN** the signal is stored under that day in every time zone

#### Scenario: A time with an offset

- **WHEN** `event_time` is `2023-05-02T01:00:00+02:00`
- **THEN** the signal is stored at that moment, which is 1 May in UTC

#### Scenario: A time without a zone

- **WHEN** `event_time` is `2023-05-02T00:30:00`
- **THEN** it is read as UTC, and the signal is stored under 2 May

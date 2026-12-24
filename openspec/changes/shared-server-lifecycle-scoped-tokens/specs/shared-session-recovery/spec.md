# shared-session-recovery

## Purpose

What a session of Open Second Brain does when the shared process that serves it keeps failing.

## ADDED Requirements

### Requirement: A session goes on with a server of its own

A session SHALL reconnect to the shared process after each of its first three losses. After the next one, when no shared process can be reached or the next one refuses the session, and when one welcomes the session and does not answer the handshake replayed to it, the session SHALL go on with a server of its own and stay with it. It SHALL end only when its host ends it or that server ends. A call in flight at a loss SHALL be answered once, with an error that does not claim that nothing was done, and SHALL NOT be sent a second time.

#### Scenario: Four crashes
- **WHEN** the shared process of a session is killed four times
- **THEN** the session answers its next `tools/list`

#### Scenario: A silent shared process
- **WHEN** a session loses the shared process and the next one welcomes it and never answers the replayed handshake
- **THEN** the session answers its next `tools/list` through a server of its own

### Requirement: The change is told once and shares no sole duty

When a session goes over to a server of its own, the user SHALL be told once, in one line. That server SHALL be the ordinary server of a session and SHALL take over no duty that only the shared process may hold.

#### Scenario: One line
- **WHEN** a session goes over to a server of its own and works on
- **THEN** its standard error holds exactly one line about it

#### Scenario: Another session
- **WHEN** one session went over to a server of its own
- **THEN** a new session uses the shared process as before

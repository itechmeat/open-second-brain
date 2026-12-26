# shared-session-recovery Specification

## Purpose

What a session of Open Second Brain does when the shared process that serves it keeps failing.

## Requirements

### Requirement: A session goes on with a server of its own

A session SHALL reconnect to the shared process after each of its first three losses; a connection that lasted ten minutes begins the count again. After the next loss, when no shared process can be reached or the next one refuses the session, when the switch says off by then, and when one welcomes the session and does not answer the handshake replayed to it, the session SHALL go on with a server of its own and stay with it. It SHALL end only when its host ends it or that server ends.

#### Scenario: Four crashes
- **WHEN** the shared process of a session is killed four times
- **THEN** the session answers its next `tools/list`

#### Scenario: A loss after ten steady minutes
- **WHEN** a session lost the shared process three times, and the next connection holds for ten minutes and is lost
- **THEN** the session reconnects to a shared process

#### Scenario: A silent shared process
- **WHEN** a session loses the shared process and the next one welcomes it and never answers the replayed handshake
- **THEN** the session answers its next `tools/list` through a server of its own

### Requirement: A call in flight at a loss is answered once

A call in flight at a loss of the shared process SHALL be answered once, with an error that does not claim that nothing was done, and SHALL NOT be sent a second time.

#### Scenario: A process killed during a call
- **WHEN** the shared process is killed while a call of the session runs
- **THEN** the session reads one error for that call, and the next process never receives it

### Requirement: The change is told once and shares no sole duty

When a session goes over to a server of its own, the user SHALL be told once, in one line. That server SHALL be the ordinary server of a session and SHALL take over no duty that only the shared process may hold.

#### Scenario: One line
- **WHEN** a session goes over to a server of its own and works on
- **THEN** its standard error holds exactly one line about it

#### Scenario: Another session
- **WHEN** one session went over to a server of its own
- **THEN** a new session uses the shared process as before

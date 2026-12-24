# shared-session-recovery

## Purpose

What a session of Open Second Brain does when the shared process that serves it keeps failing.

## ADDED Requirements

### Requirement: A session goes on with a server of its own

A session SHALL reconnect to the shared process after each of its first three losses. After the next one, and when a shared process welcomes the session and does not answer its handshake, the session SHALL go on with a server of its own and stay with it. It SHALL end only when its host ends it or that server ends. A call in flight at a loss SHALL be answered with an error that says to send it again.

#### Scenario: Four crashes
- **WHEN** the shared process of a session is killed four times
- **THEN** the session answers its next `tools/list`

#### Scenario: A silent shared process
- **WHEN** a session loses the shared process and the next one welcomes it and never answers the handshake
- **THEN** the session answers its next `tools/list` through a server of its own

#### Scenario: Another session
- **WHEN** one session went over to a server of its own
- **THEN** a new session uses the shared process as before

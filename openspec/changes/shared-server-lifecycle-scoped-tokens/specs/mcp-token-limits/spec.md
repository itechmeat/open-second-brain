# mcp-token-limits

## Purpose

What an agent token of the HTTP server of Open Second Brain allows its holder, until when, and who decides it.

## ADDED Requirements

### Requirement: A token carries its access and its end

A token record MAY carry an access (`read` or `write`) and an end. A token without them SHALL behave as before: it may write and has no end. An access value that is not known SHALL allow reading only, and an end that cannot be read SHALL count as passed. A request that presents a token past its end SHALL get the same answer as one that presents an unknown token.

#### Scenario: A record written before limits existed
- **WHEN** a map written by an earlier version is read
- **THEN** each of its active tokens may read and write and has no end, and the file keeps its bytes

#### Scenario: An unknown access
- **WHEN** a record holds the access `admin`
- **THEN** its token is answered for a search and refused for an append to a note

#### Scenario: A token past its end
- **WHEN** a token ends at an instant, and is presented immediately before it and exactly at it
- **THEN** the first request is answered and the second gets the answer of an unknown token

### Requirement: A request acts inside the access of its token

The access SHALL be read from the stored record of the presented token, never from the request or the configuration of the caller. With read access a tool call SHALL run only when the tool is registered as reading or the call is declared a read; every other call SHALL be refused with `token_read_only`, naming the tool and the operation, before its handler runs.

#### Scenario: Search and append
- **WHEN** a read token calls `brain_search` and then `brain_append_note`
- **THEN** the search is answered and the append is refused with `token_read_only` and leaves the page as it was

#### Scenario: Two operations of one tool
- **WHEN** a read token calls `brain_pulse` with `op` `read` and then with `op` `write`
- **THEN** the first is answered and the second is refused

#### Scenario: A writing argument of a reading tool
- **WHEN** a read token calls `brain_search` with `reinforce`
- **THEN** the call is refused with `token_read_only`

### Requirement: What is not known counts as writing

For a read token a tool or an operation that no declaration knows SHALL be refused, a tool added later included. Every way to call a tool SHALL pass this one check.

#### Scenario: A new writing tool
- **WHEN** a writing tool is registered without a declaration and a read token calls it
- **THEN** the call is refused with `token_read_only`

### Requirement: A reading request changes no content

A call answered for a read token SHALL change no page, no record of the brain store and no configuration. The search SHALL record no use of a result, and the context tool SHALL return the current digest without writing it. Caches that any reader may fill are not content. The ledger of paid model calls SHALL be kept, since the daily limit rests on it.

#### Scenario: A stale digest
- **WHEN** the digest on disk is stale and a read token calls `brain_context`
- **THEN** the answer holds the current rules and the file on disk keeps its bytes

#### Scenario: A digest that was never written
- **WHEN** a read token reads the resource of the active rules before their file exists
- **THEN** the rules are answered and no file is made

### Requirement: Tools registered as reading keep the same promise

For a read token an argument that asks a reading tool for a record SHALL make the call a writing one, and a record that such a tool makes by itself SHALL be left out.

#### Scenario: A reading tool with telemetry on
- **WHEN** the telemetry of a tool registered as reading is on and a read token calls it
- **THEN** the call is answered and no record is added

### Requirement: A limit needs the credential requirement

The command line SHALL refuse to set a limit while `mcp_tokens_required` is off, naming the setting. A map that holds a limited token, ended and revoked ones included, SHALL count as holding tokens for that requirement.

#### Scenario: The setting is off
- **WHEN** `o2b mcp token mint --agent ada --access read` runs with `mcp_tokens_required` off
- **THEN** it exits 2, names the setting, and the map is unchanged

#### Scenario: The only limited token is revoked
- **WHEN** the requirement is on, the only token is a read token and it is revoked
- **THEN** a request without a credential is refused

### Requirement: Only the command line changes a limit, for one token, at the next request

`o2b mcp token mint` SHALL take `--access` and `--expires`, `o2b mcp token limit --name` SHALL change them on a live token, `rotate` SHALL keep them and `list` SHALL show them. No tool SHALL change a token. A change SHALL hold at the next request without a restart, also on a connection that is already open, and SHALL leave every other token as it was.

#### Scenario: An open connection
- **WHEN** a client finished its handshake with a write token, the token is set to `read`, and the client writes on the same connection
- **THEN** that write is refused

#### Scenario: Narrowing one of two tokens
- **WHEN** two write tokens exist and `limit` sets the first to `read`
- **THEN** the next append of the first is refused and the next append of the second is accepted

#### Scenario: Rotation keeps the limit
- **WHEN** a read token is rotated
- **THEN** its new material may read and not write

### Requirement: An older version never ignores a limit

A map that holds a limit SHALL be written in a version of the format that a version without limits refuses. A map without one SHALL keep the version it has. A rollback of the store migration run by a release that knows limits SHALL not widen a token: the limits of the device's map SHALL hold in the map of the vault. A release without limits that runs the rollback itself carries revocations over and no limits; the documentation SHALL say so.

#### Scenario: The first limit
- **WHEN** the first limit is set in a map of version 1
- **THEN** the map is written as version 2, and as version 1 again once no record carries one

#### Scenario: A rollback
- **WHEN** a token was limited after the migration, the vault's own map was changed meanwhile, and a release that knows limits runs the rollback
- **THEN** the map in use after the rollback holds the limit

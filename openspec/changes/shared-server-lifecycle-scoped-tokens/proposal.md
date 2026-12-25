# Proposal

## Why

Open Second Brain serves its tools over stdio, over a shared process of the user and over HTTP. Four things are missing around the two servers that outlive a session:

1. An agent token names an agent and nothing more. Whoever holds one can call every tool the server offers until somebody revokes it. An operator who wants to let a client read and not write, or let it in for a week, has no way to say so on the credential.
2. The HTTP server lives in the terminal that started it. Access from a second device ends with that terminal, and no command says whether the server runs, on which address, or what it logged.
3. After an update a long-lived HTTP server keeps running the version it started with. It refuses writes, and nothing shows the owner that the installed version is newer and that a restart is due.
4. A session served through the shared process counts every lost connection over its whole life and ends at the fourth, although it could go on with a server of its own. Several crashes of the shared process days apart therefore end every long session at once, and hosts do not start a dead server again.

## What Changes

1. **Limits on a token.** A token may carry an access (`read` or `write`) and an end (`expires_at`). A request made with a read token is answered when it reads and refused by name when it writes, whatever the caller or the configuration claims. A token past its end authenticates no request. The limits are set and changed from the command line only and take effect at the next request.
2. **No limit without the requirement.** A limit can be set only on a machine where `mcp_tokens_required` is on, so a client cannot leave the limit behind by leaving the credential out. A map with a limited token counts as holding tokens also after that token ended or was revoked.
3. **A network server in the background.** `o2b mcp http start`, `stop`, `restart`, `status` and `logs` run the HTTP server under the service manager of the user (systemd on Linux, launchd on macOS). Only the owner's `start` brings it up; it is not enabled for a login or a boot, and nothing installs, updates or restarts it by itself.
4. **The version of the running server.** `o2b mcp http status` and `o2b doctor` show the version the running server stated beside the installed one, and `restart needed` exactly when the two differ. They restart nothing.
5. **A session outlives a failing shared process.** A session that loses the shared process for the fourth time, or meets one that welcomes it and then stays silent, goes on with a server of its own instead of ending.

## Capabilities

### New Capabilities

- `mcp-token-limits`: the access and the end of an agent token, how a request is held to them, who may change them, and what an older version makes of them.
- `network-server-lifecycle`: the commands that run the HTTP server in the background, what counts as running, and what start and stop promise.
- `running-version-readout`: the running and the installed version of the background network server side by side.
- `shared-session-recovery`: what a session does when the shared process it is served by keeps ending.

### Modified Capabilities

None. The custody of tokens is described by the change `secret-custody-door`, whose requirements keep holding.

## Impact

1. Code: `src/core/brain/secrets/` (the token record, its reader and writers), `src/core/serving/` (the identity of a request, the record of the network server), `src/core/runtime/device-config.ts` (a rollback keeps the limits), `src/mcp/` (the refusal by name, the reading form of the search and the context tool, the handshake), `src/cli/` (the commands, the service definition, the doctor), `native/forward/o2b-forward.c`.
2. Verification: the custody model gains the limits of a token first; its kept traces are derived again.
3. Files on the machine: a token map that holds a limit is written in version 2 of its format, which an older version refuses as a whole. A background network server keeps a small record of itself and of its start in the device-local state folder of Open Second Brain, on macOS its service definition and its log too.
4. Who switches nothing on sees no change: a token without a limit behaves as before, its map keeps version 1, no server starts by itself, and the shared process stays off by default.

## Left out

1. A list of memories or paths a token may reach, a rate limit, a write-only token and a separate level for deletion. The first needs a filter in every reader; the others have no user yet.
2. The background network server on Windows and on a machine whose user service manager does not answer. `start` refuses there by name, and the server in the foreground works as before.
3. A shared key for the background server: a key would have to lie in a service definition. Clients of that server use tokens.
4. A forwarder for Windows, direct HTTP registration of hosts, and a change of the default of the shared process, which waits for a measurement over a day of idling.
5. A deadline for calls that wait inside the shared process.

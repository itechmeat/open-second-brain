# Design

## Context

What the code holds today, read before this design:

1. `src/core/brain/secrets/token-store.ts` keeps named tokens per agent: a hash, a status, a rotation with a grace window. `resolveAgentForTokenAt` answers the agent of a presented credential. `src/core/serving/http.ts` turns that into a `RequestIdentity` for the one request. Nothing in the record says what the holder may do.
2. `src/mcp/server.ts` runs every tool call through `invokeToolHandler`. A tool is registered as `read` or `write`, and `write` as soon as any of its operations can write: 72 tools, among them `brain_search` (it records what was used), `brain_context` (it writes the digest file when it is stale) and tools with both kinds of operation, such as `brain_pulse`.
3. On a loopback address a request without a credential has the rights of the owner, unless `mcp_tokens_required` is on and a token exists.
4. The HTTP server runs in the foreground only. The pulse watch service is the one precedent of a service of the user's manager (`src/cli/install/pulse-watch-unit.ts`).
5. The version is part of the socket name of the shared process, so its status command reaches only a process of its own version; `o2b doctor` already lists older processes that still serve sessions. The version readout is missing for the network server only.
6. The forwarder of the shared process already answers calls in flight with an error, reconnects and replays the handshake (`native/forward/o2b-forward.c`). It counts the losses over the whole session and ends it at the fourth, and it ends the session at once when a new shared process welcomes it and then does not answer the replayed handshake.

## Goals and Non-Goals

Goals: a credential that says what its holder may do; a network server that outlives the terminal and can be asked, stopped and restarted; a visible version difference; no session lost to a failing shared process while a server of its own can serve it.

Non-goals: see "Left out" in the proposal. The default of the shared process does not change. No command, tool or hook loads more files than before.

## Decisions

### D1. The limit lies on the token record

`McpTokenRecord` gains two optional members: `access` (`"read"` or `"write"`) and `expires_at` (an ISO instant). Absent means what a token means today: write, without an end. The reader decides once, in the custody module:

1. `access` absent or `"write"` may write; every other value, known or not, may only read.
2. `expires_at` absent has no end; a value that is not an instant counts as passed.
3. The resolve answers `{ agent, name, mayWrite }`, and nothing for a token that ended, which the transport turns into the generic refusal of a revoked token.

The limit is not in the permissions document. That document names agents, and the agent of a stdio session is what its configuration claims, while the holder of a token is proven.

Rejected: a scope handed in by the caller or the configuration, because the holder controls both.

### D2. A map with a limit is a newer format

A map in which any record carries one of the two members is written as `version: 2`; without one it stays `version: 1`. The writers (mint, limit, rotate, revoke) derive the version from the records; the reader accepts both. An older version of Open Second Brain refuses a version 2 map as a whole. That is safe only together with D3: with the requirement on, an older server that cannot read the map refuses requests without a credential as well. An older command line cannot revoke in such a map and says why. A server of an older version whose requirement is off reads no token from the map and serves a loopback request without a credential as it always did; the documentation says so.

A rollback of the store migration hands the map of the device back to the vault. Where the vault's own map was changed meanwhile it only takes over revocations today; it takes over the limits of a token too, so a rollback never widens one.

### D3. No limited token without the requirement

`mint` and `limit` refuse to set a limit while `mcp_tokens_required` is off, and name the setting and the restart of a running HTTP server, which reads it once when it starts. This leaves the rule for requests without a credential as it is: who limits nothing sees no change, and the way back is the setting.

`hasAnyAgentTokenAt` counts a map as holding tokens when it holds a record, whatever its status, so a server that requires tokens keeps requiring one after the last token ended or was revoked. A revoked token keeps its limit: a release that does not know limits then still refuses the map, and does not serve requests without a credential from one it takes for empty.

When the requirement is switched off later while limited tokens exist, the server says so on standard error at its start, where it serves requests without a credential (on loopback without a shared key), and `mcp token list` says it beside the token. It is the owner's switch and is obeyed.

Not a boundary, and documented as such: a stdio server, the shared process and the shared key carry no token, and whoever can run commands as the owner can change the map.

### D4. A read token is held to reading in one place

`RequestIdentity` carries `readOnly: true` for such a token. `invokeToolHandler` asks before the handler and before the outdated-server guard:

1. a `read` tool runs, unless the call holds an argument the table names as writing for it;
2. a `write` tool runs only when the table `src/mcp/token-access.ts` declares this very call a read: a tool as a whole, or named values of its selecting argument; and only when no argument the table names as writing is present (`reinforce` of `brain_search`, `operations` of `brain_pinned_context`);
3. everything else, a tool or an operation the table does not know included, is refused with `token_read_only`, naming the tool and the operation.

The table is loaded with a dynamic import on the first request of a read token, so no other server loads it.

Two declared reads write today as a side effect. With a read token `brain_search` records no use, and `brain_context` renders the digest in memory (`renderActiveForReader`, which exists) instead of refreshing the file. The day check that may start the nightly pass and the latency metric are skipped for such a request. A tool registered as `read` that keeps a record about itself keeps none for such a request, and the resources of the digests are rendered in memory. What a first use keeps for later is not kept for it either: the server runs the request in a scope of its own (`runAsReader`), under which no installation secret and no device id is made (but for the row of the ledger of paid calls, which needs the id), the default attention flow is answered without its page, and an index run leaves no metric row. What stays are the caches any read may fill (the search index, parked results, the snapshot of the pulse board, the digests a store-only machine renders into its device-local folder, the list of record files already read) and the ledger of paid model calls, on which the daily limit rests.

Rejected: refusing at the freeze check of the storage for the time of the request. A frozen brain does not answer `brain_context` with its rules, the check misses writes that go another way, and work shared between requests would carry the refusal of one caller to another.

The handshake of a read token carries one more line: this token may read, a writing call is refused. The tool list stays the same.

### D5. The network server is a service of the user's manager

`o2b mcp http start` asks the manager to run `o2b mcp http serve`, the foreground server that exists plus the record of D6:

1. Linux: a transient unit (`systemd-run --user --unit=open-second-brain-mcp-http`). No file is written, nothing is enabled, and the unit is gone after a boot. The manager refuses a second unit of the name, so two starts at one moment end with one server. Only the server is ended (`KillMode=process`): a worker it started detached stays in the control group of the unit and goes on, as it does after a server in a terminal. systemd keeps the name of an ended unit while such a worker runs in it and would refuse the next start, so the command moves the worker into a scope of its own (`StartTransientUnit` with its process ids), which ends with it.
2. macOS: an agent whose definition lies in the state folder and not in `~/Library/LaunchAgents`, so a login does not load it. A second load is refused by the manager. launchd ends what is left in the process group of the job; a detached worker leads a session of its own, so it goes on without a further key.
3. Windows, or a manager that does not answer: refused by name, with the foreground command.

Why not a lock and a record of our own: who holds the server, whether it lives and how it is stopped would then be a protocol of ours, with a crash between two writes and a process id that changed hands. The manager owns all three.

`start` checks the arguments with the resolver of the foreground server first, so a bind outside loopback without a token is refused before anything starts. It refuses, naming process id and address, while the unit runs. It passes the location variables the watch service passes, the configuration, the drain deadline, the two rules of access that may be set in the environment (`OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED`, `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE`) and the absolute folders of the shell's `PATH`, after the folder of the runtime and before the system's; never a variable that names a session or an agent. One of them that holds a control character is refused by name. The definition of the start is written to `mcp-http/start.json` before the manager is asked, so an uninstall finds a server that never recorded itself. `--api-key` and its variable are refused by name. It waits until the server recorded itself or ended, prints process id and address, and exits non-zero with the last log line when the server ended (a taken port reads "address in use"). A server that neither recorded itself nor could be stopped is named with its process id and the stop command, and nothing of it is removed. The port is `7858` unless named.

`stop` asks the manager: the server gets the signal it drains on today, and the manager forces it after the drain deadline and five seconds. `restart` starts it again with the same arguments and resolves the installed command anew, so an update that moved the command does not leave the service at a folder that is gone. The command, the folder and the launch, resolved with the recorded arguments, variables, configuration and folder, are checked before the running server is stopped. A start that fails after that keeps `start.json`, and the next `restart` starts from it. The removal of the product from the machine stops the server and removes its files. `logs` prints the last lines from the journal or the log file, `--follow` goes on.

### D6. The server records itself, the manager proves it

`serve` writes `mcp-http/server.json` in the device-local state folder once it listens: process id, version, address, start instant, and the arguments, folder and variables it was started with. It removes an older one before it listens. `status` believes the record only when its process id is the one the manager names as the running main process. Without such a record, but with a process the manager names, it says that this process runs and has not said that it listens, or that its record is gone, with no address and no version. Else it says that no server runs, and after a crash how the last one ended. The version in the record is the one the server itself runs, so it is as good as its handshake, which needs a credential the command does not hold. `/health` stays as it is, so the network learns no version.

`status` prints the running and the installed version and `restart needed` exactly when they differ (`running_version`, `installed_version`, `restart_needed` with `--json`). `o2b doctor` adds the check `network_mcp` only when the state folder of the server exists or the service manager knows the service, and the uninstall asks the same question. A server started in a terminal is not listed, and the text says so.

### D7. The forwarder falls back instead of ending

After the fourth loss, when no shared process can be reached or the next one refuses the session, and when a new shared process stays silent during the replay, the forwarder starts the server of its own it already knows how to start and stays with it. Only the end of that server ends the session, and the user is told once, in one line. That server is the ordinary server of a session; the lock, the socket and the modules of the shared process stay with the shared process. A call in flight is answered once and never sent again, and its error does not claim that nothing was done, since a silent process may still finish it.

## Modules, load points and generated files

1. `core/brain/secrets` (tier 2) owns the rules of D1 to D3; callers use its door. No new import.
2. `core/serving` owns the identity, the record and the transient unit (`network-server.ts`, reached by a lazy operation in `load-transports.ts`); `src/cli/mcp-http.ts` renders the agent definition of macOS. It allows `core/runtime` and `core/paths` already.
3. `src/mcp/token-access.ts` and `src/cli/mcp-http.ts` are loaded on demand only. The load pins stay as they are.
4. New writes for the census: `mcp-http/server.json`, `mcp-http/start.json` and, on macOS, the agent definition. No new reader of private pages.
5. Built again: the catalog index, the package file list, the command and tool snapshots, the OpenClaw bundle if its inputs changed, the module catalogue. No tool description or schema changes, so the vendored Hermes schemas and the Codex plugin mirrors stay.

## Verification

Task numbers are those of `tasks.md`.

| Task | Sentence | Level | Check |
| --- | --- | --- | --- |
| 1, 2 | A request acts only inside the access stored for the token it presents, whatever access the request claims. | protocol | row `credentialScope` of `verification/secret-custody`, control `ACCESS_FROM_CLAIM`, witness `scopeUnreached` |
| 1, 2 | A revoked or expired credential authorizes no request, an ended one included. | protocol | row `credentialAuthority`, extended by the end of a token |
| 2 | Limiting or revoking one token takes effect at its next request and changes nothing for any other token of the map. | law | `tests/core/brain/secrets/token-limits-property.test.ts` |
| 2 | An access value that is not known gives no more than reading, and an end that cannot be read gives no access. | law | the same file |
| 3 | With a read token every writing call is refused by name before its handler runs, and its reads are answered. | law | `tests/mcp/token-access-property.test.ts` |
| 3 | No call made with a read token changes a page, a record or the configuration. | example | `tests/mcp/token-access-reads.test.ts`, `tests/mcp/token-access-read-tools.test.ts` and `tests/mcp/token-access-refresh.test.ts` |
| 3 | A limited token is refused while `mcp_tokens_required` is off, and a map whose only token ended or was revoked still asks for a credential. | example | `tests/cli/mcp-token-limits.test.ts` and `tests/mcp/http-token-limits.test.ts` |
| 4 | A second start while the background server runs exits non-zero naming its process id and address, and starts nothing. | example | `tests/cli/mcp-http.test.ts` |
| 4 | Stop lets requests in flight finish up to the drain deadline before the server is forced, and afterwards the port is free. | example | `tests/cli/mcp-http-serve.test.ts` and a run under the real manager |
| 4 | After the server ended on its own, status says it does not run and never shows the recorded process id as alive. | example | `tests/cli/mcp-http.test.ts` |
| 5 | Status shows the version the running server stated beside the installed one, and a restart needed exactly when they differ. | example | `tests/cli/mcp-http.test.ts` |
| 5 | The readout restarts nothing, and with no background server running it says so. | example | the same file |
| 6 | A session that lost the shared process four times, or met one that stays silent, still answers its next call. | example | `tests/mcp/shared/forwarder-fallback.test.ts` |

Pairs:

1. A read token calls a search: answered. The same token appends to a note: refused with `token_read_only`. The same append with a write token: accepted.
2. Start on a free port: process id and address printed. Start again: refused, non-zero.
3. A server started before an update: two versions and `restart needed`. Restarted after it: equal versions, no flag.
4. The shared process killed three times: the session is served by the fourth. Killed a fourth time: the session is served by a server of its own.

Faults the checks must catch:

1. `credentialScope`: an access value other than `"read"` counts as write.
2. The property over the tools: an operation the table does not know counts as a read.
3. The property over the map: `limit` changes the first record instead of the named one.

The level of the lifecycle: it adds no lock, claim or record that decides who runs; the manager of the user does, so there is no protocol of ours to model. Changing the custody model is a contract change that strengthens it: a new environment action (`limit`), two facts per token, one new row. No invariant, bound or threshold is weakened, and every kept trace is derived again because a state holds more variables.

## Risks

1. The access table can name a call a read that writes. The example test runs every declared call and every tool registered as `read` against a real brain and compares pages, records and configuration byte by byte.
2. A transient unit needs a user manager; a machine reached only over ssh without lingering stops it at logout. `start` says so when lingering is off.
3. The custody model grows. Its time is measured and recorded, and stays within half of the limit of its leg.

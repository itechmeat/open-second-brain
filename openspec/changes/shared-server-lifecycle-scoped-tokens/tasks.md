# Tasks

Each check is written and seen failing before the code it guards.

## 1. The custody model learns limits

- [x] 1.1 `source-packet.md` and `invariants.md`: the sentences of this change, the row `credentialScope`, the end of a token in `credentialAuthority`, their pairs by hand.
- [x] 1.2 `model.qnt`, `controls.qnt`, `checks.json`: the access and the end of a token, the action `limit`, the wanted and the claimed access of a request; control `ACCESS_FROM_CLAIM`, witness `scopeUnreached`.
- [x] 1.3 Derive the kept traces again; add traces for a read token that asks to write, a token at its end and a token limited between two requests. Record the times in `decisions.md`.

## 2. Limits in the custody module

- [x] 2.1 `mapping.md`, `conformance.ts`, `door-worker.ts`, `properties.ts`, `schedules.ts`: the action `limit`, the new fields and counters; the decision comes from the door, never from the adapter. Fault `credentialScope.patch`.
- [x] 2.2 `tests/core/brain/secrets/token-limits-property.test.ts`: unknown values, one token of many, version 1 and 2.
- [x] 2.3 `token-store.ts` and its door: the two members, `mayWrite`, `limitAgentToken`, the derived version, rotation, the count of tokens.
- [x] 2.4 `src/core/runtime/device-config.ts`: a rollback keeps the limits, with its test.
- [x] 2.5 `src/cli/bootstrap/token-cli.ts` and the command registration: `--access`, `--expires`, `limit`, the listing, the refusal without the requirement.

## 3. A read token in the server

- [x] 3.1 `tests/mcp/token-access-property.test.ts`: every tool of the full table with recording handlers and generated arguments.
- [x] 3.2 `tests/mcp/token-access-reads.test.ts`: every declared read against a real brain, bytes before and after.
- [x] 3.3 `tests/mcp/http-token-limits.test.ts`: the pairs over HTTP, the requirement, the end of a token, a change without a restart.
- [x] 3.4 `transport-contract.ts`, `token-source.ts`, `http.ts`: the identity carries the limit; the warning at the start.
- [x] 3.5 `src/mcp/token-access.ts`, `src/mcp/server.ts`, the error code, the handshake line; the reading form of `brain_search` and `brain_context`.

## 4. The network server in the background

- [x] 4.1 `tests/core/serving/network-server.test.ts` and `tests/cli/mcp-http.test.ts` with a recorded service manager: start, second start, taken port, no manager, shared key, stop, restart, crash, a foreign process id, logs.
- [x] 4.2 `src/core/serving/network-server.ts`: the record, the state rule and the transient unit.
- [x] 4.3 `src/cli/mcp-http.ts` with the agent definition of macOS, the route in `src/cli/dispatch.ts`, the command registration, the census lines.
- [x] 4.4 One run under a real systemd user manager with a name and folders of its own.

## 5. The version of the running server

- [x] 5.1 Tests of the two versions, the flag and the silent doctor.
- [x] 5.2 `status`, `--json` and the doctor check `network_mcp`.

## 6. The forwarder

- [x] 6.1 `tests/mcp/shared/forwarder-fallback.test.ts`: four crashes, a silent shared process, another session.
- [x] 6.2 `native/forward/o2b-forward.c`.

## 7. Documents and generated files

- [x] 7.1 `docs/mcp.md`, `docs/cli-reference.md`, `docs/features.md`, `docs/brain-store.md`, the module page, the feature catalog, `CHANGELOG.md` under Unreleased.
- [x] 7.2 Catalog index, package file list, snapshots, module catalogue, bundle.

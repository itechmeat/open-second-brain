# Module `core/serving`

The host module of Open Second Brain that serves its tools to a client: over standard input, over HTTP and through the one process that the sessions of a machine share. It holds the transports, the drain of requests in flight, the choice of a tool profile, the lookup of access tokens, and the lock, the control channel and the listener of the shared process. It knows no tool: the entry that starts a transport hands over the server and the forms of its answers. It is used through its door, `src/core/serving/index.ts`, which exports light facts, string operations and lazy loaders. One of the loaders gives the record of host values that a pass of `core/brain/doctor` takes, the same for every command and tool (`tests/core/brain/doctor/diagnostic-host.test.ts`); it opens the door of `core/install` for the rules blocks. The names of the door are pinned in `tests/contract/serving-door.test.ts`. Four shims under `src/mcp/` keep older import paths of the transports.

The promises are held by the tests each one names.

## State

A running transport keeps its open requests, its sessions and its drain state for its own lifetime. The shared process keeps, for each installed version and configuration, one lock file, one log file and one socket in a folder private to the owner. The token map belongs to `core/brain/secrets` and is read again for each request. One value lives for the process: whether the C library that locks a file is present on this system (`shared/libc.ts`); it depends on no vault.

## Promises

1. A transport without its operations refuses. A start without the server or the answers of its entry fails with an error that names what is missing, and nothing listens (`tests/mcp/transport-contract.test.ts`).
2. Loading the door loads no transport. The transports, the token lookup and the parts of the shared process load at their point of use (`tests/contract/serving-door.test.ts`, `tests/cli/entry-lazy.test.ts`).
3. An unknown tool profile is reported by name and never served as if it were the default (`tests/mcp/profiles.test.ts`).
4. An HTTP request with a foreign host is refused, and so is a bind beyond this machine without a credential to check (`tests/mcp/http-transport.test.ts`).
5. A token map that cannot be read is never taken for an empty one: a call with an agent token is refused, the reason is written to standard error, and the shared key still answers (`tests/mcp/http-token-auth.test.ts`).
6. Vaults do not affect each other. A token minted for one vault is no credential for the server of another in the same process, and a server that closes leaves the other answering (`tests/mcp/http-token-auth.test.ts`).

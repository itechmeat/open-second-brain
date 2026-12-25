/**
 * The transport operations of the serving unit and the host record of the
 * diagnostics, loaded on demand. Each
 * function holds the literal dynamic import of the one file it needs, at
 * the demand point the command line already had, so importing this file,
 * or the door that re-exports it by name, loads no transport, no
 * `node:http`, no `node:readline` and no token store. A synchronous
 * operation needed after the load is returned from the load, so its
 * contract stays synchronous.
 */

import type { TokenSourceContext } from "./token-source.ts";

/**
 * The HTTP transport's operations, loaded on the HTTP branch alone: the
 * loopback test and the token requirement a non-loopback bind is checked
 * against, and the start of the listener.
 */
export async function loadHttpTransport() {
  const { isLoopbackHost, resolveMcpTokensRequired, startHttp } = await import("./http.ts");
  return { isLoopbackHost, resolveMcpTokensRequired, startHttp };
}

/** The operations {@link loadHttpTransport} returns. */
export type HttpTransport = Awaited<ReturnType<typeof loadHttpTransport>>;

/** The stdio transport's loop, loaded for a stdio start alone. */
export async function loadStdioTransport() {
  const { serveStdio } = await import("./stdio.ts");
  return { serveStdio };
}

/** The network server in the background: its record, its service and its readout. */
export async function loadNetworkServer() {
  return await import("./network-server.ts");
}

/**
 * Whether at least one agent token is minted for `context`, read through
 * the existing token map reader, which loads behind the HTTP branch only.
 * It throws what the reader throws for a vault it cannot examine.
 */
export async function mcpTokenMinted(context: TokenSourceContext): Promise<boolean> {
  const { hasAnyMcpToken } = await import("./token-source.ts");
  return hasAnyMcpToken(context);
}

/**
 * The host record of the diagnostics. A command or a tool that runs the
 * doctor asks for it, and no other route pays for the owners it names.
 */
export async function loadDiagnosticHost() {
  const { composeDiagnosticHost } = await import("./diagnostic-host.ts");
  return composeDiagnosticHost();
}

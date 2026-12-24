/**
 * Where the network server in the background keeps its record, below the
 * state folder of the product. A file of its own, so a command can look for
 * the record before it loads anything about that server.
 */
export const NETWORK_SERVER_RECORD = Object.freeze(["mcp-http", "server.json"] as const);

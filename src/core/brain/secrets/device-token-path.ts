/**
 * Where the device-config copy of the MCP token map lives (design D14 item
 * 15): `mcp-tokens.json` beside the machine config file. A leaf, so the
 * MCP transport (`core/serving/token-source.ts`, the reader) and the store
 * migration (the writer of the copy) share one path rule.
 *
 * The config path is a required input: the default location is host
 * discovery, so entry code resolves it and hands it over.
 */

import { dirname, join } from "node:path";

/** File name of the device-config token map, beside the machine config. */
export const DEVICE_TOKEN_FILE = "mcp-tokens.json";

/** Path of the device-config token map beside `configPath`. */
export function deviceTokenStorePath(configPath: string): string {
  return join(dirname(configPath), DEVICE_TOKEN_FILE);
}

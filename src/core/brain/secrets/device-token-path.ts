/**
 * Where the device-config copy of the MCP token map lives (design D14 item
 * 15): `mcp-tokens.json` beside the machine config file. The path rule
 * lives in the paths kernel so the CLI guard can name it without loading
 * this module; the MCP transport and the store migration read it here.
 */

export { DEVICE_TOKEN_FILE, deviceTokenStorePath } from "../../paths/index.ts";

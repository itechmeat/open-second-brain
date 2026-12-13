/** Commands registered by the planned module `core/graph`. */

import { command } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 63,
    node: command("mcp-landscape", "List MCP servers configured across the vault"),
  },
];

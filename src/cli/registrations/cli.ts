/** Commands registered by the planned module `cli`. */

import { command, flag, runnable } from "./compose.ts";
import type { CliRegistration } from "./compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 7,
    node: runnable("mcp", "Run the optional MCP tool server", [
      flag("vault", "string"),
      flag("config", "string"),
      flag("repo", "string"),
      flag("scope", "string"),
      flag("writer-only", "boolean"),
      flag("read-only", "boolean"),
      flag("tool-profile", "string"),
      flag("host-target", "string"),
      flag("harness", "string"),
      flag("probe", "boolean"),
      flag("allow-tool", "string-array"),
      flag("disable-tool", "string-array"),
      flag("max-tools", "string"),
    ]),
  },
  { parent: "", position: 9, node: command("help", "Print command help or the command manifest") },
  {
    parent: "",
    position: 10,
    node: command("completions", "Print shell completion script for o2b", [
      flag("shell", "string"),
    ]),
  },
  {
    parent: "",
    position: 16,
    node: command("tool-call", "Invoke an MCP tool handler from the CLI", [
      flag("vault", "string"),
      flag("tool-arg", "string-array"),
    ]),
  },
  { parent: "", position: 19, node: command("brain", "Brain memory verbs", []) },
];

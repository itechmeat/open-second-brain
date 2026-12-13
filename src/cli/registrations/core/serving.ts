/** Commands registered by the planned module `core/serving`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  // The management sub-dispatcher: routed before the server starts,
  // so it is modelled here for help and completions even though it
  // never reaches dispatchCommand as its own case.
  {
    parent: "mcp",
    position: 0,
    node: command(
      "token",
      "Mint, rotate, revoke, or list per-agent MCP tokens",
      [],
      [
        command("mint", "Mint one named token; the material is shown exactly once", [
          flag("agent", "string"),
          flag("name", "string"),
          flag("vault", "string"),
          flag("config", "string"),
        ]),
        command("rotate", "Re-mint one named token; the new material is shown exactly once", [
          flag("name", "string"),
          flag("vault", "string"),
          flag("config", "string"),
        ]),
        command("revoke", "Revoke one named token; the material stops authenticating", [
          flag("name", "string"),
          flag("vault", "string"),
          flag("config", "string"),
        ]),
        command("list", "List tokens: names, agents, statuses, non-secret prefixes", [
          flag("vault", "string"),
          flag("config", "string"),
        ]),
      ],
    ),
  },
  // The shared MCP process behind OPEN_SECOND_BRAIN_SHARED_SERVER:
  // routed before the server starts, like `token`.
  {
    parent: "mcp",
    position: 1,
    node: command(
      "shared",
      "Run, inspect, drain or hand over the shared MCP process of this user and config",
      [],
      [
        command("serve", "Serve MCP sessions on a socket (started by the forwarder)", [
          flag("socket", "string"),
          flag("config", "string"),
          flag("watch", "string"),
        ]),
        command("status", "Show the shared process: pid, version, connections", [
          flag("socket", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("drain", "Let the shared process finish its calls and exit", [
          flag("socket", "string"),
          flag("config", "string"),
        ]),
        command(
          "handover",
          "Make the shared process stop accepting and its watch module, serve its sessions to the end, and exit",
          [flag("socket", "string"), flag("config", "string")],
        ),
      ],
    ),
  },
];

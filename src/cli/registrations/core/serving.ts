/** Commands registered by the planned module `core/serving`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

/** The flags of the HTTP server that a background one takes. */
const HTTP_SERVER_FLAGS = [
  flag("host", "string"),
  flag("port", "string"),
  flag("vault", "string"),
  flag("config", "string"),
  flag("repo", "string"),
  flag("scope", "string"),
  flag("writer-only", "boolean"),
  flag("read-only", "boolean"),
  flag("tool-profile", "string"),
  flag("allow-tool", "string-array"),
  flag("disable-tool", "string-array"),
  flag("max-tools", "string"),
];

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  // The management sub-dispatcher: routed before the server starts,
  // so it is modelled here for help and completions even though it
  // never reaches dispatchCommand as its own case.
  {
    parent: "mcp",
    position: 0,
    node: command(
      "token",
      "Mint, limit, rotate, revoke, or list per-agent MCP tokens",
      [],
      [
        command("mint", "Mint one named token; the material is shown exactly once", [
          flag("agent", "string"),
          flag("name", "string"),
          flag("access", "string"),
          flag("expires", "string"),
          flag("vault", "string"),
          flag("config", "string"),
        ]),
        command("limit", "Change what one named token may do and when it ends", [
          flag("name", "string"),
          flag("access", "string"),
          flag("expires", "string"),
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
  // The HTTP server as a service of this user's service manager: routed
  // before the server starts, like `token`.
  {
    parent: "mcp",
    position: 2,
    node: command(
      "http",
      "Run the network server in the background: start, stop, restart, status, logs",
      [],
      [
        command("start", "Start the HTTP server detached from this terminal", [
          ...HTTP_SERVER_FLAGS,
        ]),
        command("stop", "Let the background server finish its requests and end"),
        command("restart", "Stop it and start the installed version with the same arguments"),
        command("status", "Show the background server: pid, address, versions", [
          flag("json", "boolean"),
        ]),
        command("logs", "Print the background server's log", [
          flag("lines", "string"),
          flag("follow", "boolean"),
        ]),
        command("serve", "The server itself (run by the service manager)", [...HTTP_SERVER_FLAGS]),
      ],
    ),
  },
];

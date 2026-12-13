/** Commands registered by the planned module `core/project-history`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 88,
    node: command("git", "Git history as project memory: ingest, status, find, mine"),
  },
  {
    parent: "brain",
    position: 89,
    node: command("architect", "Deterministic architecture notes for a code project"),
  },
  {
    parent: "",
    position: 29,
    node: command(
      "partner",
      "Read-only reports on external code-project partners",
      [],
      [
        command(
          "codegraph",
          "Codegraph partner reports",
          [],
          [
            command("report", "Report codegraph index status and workspace members", [
              flag("vault", "string"),
              flag("fail-on-health", "boolean"),
            ]),
            command(
              "resync",
              "Print a cron or systemd recipe that re-indexes the code project when its commit moves (requires --cron-template; writes nothing)",
              [
                flag("cron-template", "boolean"),
                flag("interval", "string"),
                flag("format", "string"),
                flag("project", "string"),
                flag("vault", "string"),
              ],
            ),
          ],
        ),
      ],
    ),
  },
];

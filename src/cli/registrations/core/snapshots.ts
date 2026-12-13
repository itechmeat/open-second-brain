/** Commands registered by the planned module `core/snapshots`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 26,
    node: command(
      "snapshot",
      "Inspect Brain snapshots",
      [],
      [
        command("log", "Newest-first listing of every recovery point with its reason", [
          flag("vault", "string"),
          flag("reason", "string"),
          flag("limit", "string"),
        ]),
        command("diff", "Read-only diff between two snapshots, or snapshot vs live", [
          flag("vault", "string"),
        ]),
      ],
    ),
  },
  { parent: "brain", position: 27, node: command("rollback", "Restore Brain from a snapshot") },
];

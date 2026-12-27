/** Commands registered by the planned module `core/brain/secrets`. */

import { command, flag } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 17,
    node: command(
      "secrets",
      "Inspect $secret:NAME references without printing values",
      [],
      [
        command("list", "List $secret:NAME references found in the config", [
          flag("config", "string"),
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
        command("status", "Report whether each referenced secret resolves", [
          flag("config", "string"),
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 47,
    node: command(
      "secret",
      "Capability-gated secret custody: set, list, confirm, rm, run, lock, unlock, unwrap, export, import",
    ),
  },
];

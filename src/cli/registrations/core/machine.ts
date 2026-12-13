/** Commands registered by the planned module `core/machine`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 0,
    node: command("status", "Show Open Second Brain configuration status", [
      flag("config", "string"),
      flag("vault", "string"),
    ]),
  },
  {
    parent: "",
    position: 5,
    node: command("export-config", "Write a redacted config snapshot", [
      flag("config", "string"),
      flag("output", "string"),
    ]),
  },
];

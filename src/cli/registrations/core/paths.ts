/** Commands registered by the planned module `core/paths`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 6,
    node: command("index", "Regenerate the vault index from discovered pages", [
      flag("vault", "string"),
    ]),
  },
  {
    parent: "",
    position: 8,
    node: command("version", "Print the installed Open Second Brain version"),
  },
];

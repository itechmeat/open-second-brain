/** Commands registered by the planned module `core/maintenance`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 13,
    node: command("update", "Update Open Second Brain across detected runtimes", [
      flag("target", "string"),
      flag("dry-run", "boolean"),
      flag("force", "boolean"),
    ]),
  },
  { parent: "brain", position: 28, node: command("upgrade", "Migrate release-owned Brain files") },
];

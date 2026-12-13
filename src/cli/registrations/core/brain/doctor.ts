/** Commands registered by the planned module `core/brain/doctor`. */

import { command } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  { parent: "brain", position: 31, node: command("doctor", "Check Brain invariants") },
  { parent: "brain", position: 37, node: command("health", "Render semantic Brain health") },
  { parent: "brain", position: 38, node: command("history", "Render preference edit history") },
];

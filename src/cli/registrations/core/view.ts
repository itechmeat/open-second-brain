/** Commands registered by the planned module `core/view`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 25,
    node: command(
      "view",
      "Human view verbs",
      [],
      [
        command(
          "writer",
          "Show the view writer, or make this machine the view writer (--here, --force without a release)",
          [
            flag("here", "boolean"),
            flag("force", "boolean"),
            flag("config", "string"),
            flag("json", "boolean"),
          ],
        ),
        command("render", "Render the human view (only the view writer writes pages)", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("recover", "List the replaced versions of a view page, or print one", [
          flag("print", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command(
          "accept",
          "Show what a refused large edit of a view page changes, and apply it as the owner (--apply)",
          [flag("apply", "string"), flag("config", "string"), flag("json", "boolean")],
        ),
      ],
    ),
  },
];

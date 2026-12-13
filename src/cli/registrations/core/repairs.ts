/** Commands registered by the planned module `core/repairs`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 101,
    node: command(
      "repair",
      "Content repairs of the brain: list the rules, run them now or as a dry run, undo what they did, or withdraw a store requirement",
      [flag("config", "string"), flag("json", "boolean")],
      [
        command("status", "List the repair rules, the kill switch and the last runs"),
        command(
          "run",
          "Run the repair rules now; --dry-run names what a run would do and writes nothing",
          [flag("dry-run", "boolean"), flag("rule", "string"), flag("worker", "boolean")],
        ),
        command(
          "undo",
          "Undo the repairs of a run or a rule, as the owner: what they wrote no longer counts",
          [
            flag("run", "string"),
            flag("rule", "string"),
            flag("target", "string"),
            flag("dry-run", "boolean"),
            flag("agent", "string"),
          ],
        ),
        command(
          "withdraw",
          "Withdraw the store requirement of a repair rule, as the owner: every version may write its kinds again",
          [flag("agent", "string")],
        ),
      ],
    ),
  },
];

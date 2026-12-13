/** Commands registered by the planned module `core/dream`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 2,
    node: command(
      "dream",
      "Run deterministic consolidation; staged lifecycle via stage/validate/apply, " +
        "retriage re-runs the salience gate over a staged bundle; " +
        "--step runs one independently-runnable step, --gate overrides a phase gate for one run",
      [flag("step", "string"), flag("gate", "string-array")],
    ),
  },
  {
    parent: "",
    position: 26,
    node: command(
      "dream",
      "Dream owner and dream work queue verbs: who runs live dream passes, and the work that waits for a model",
      [],
      [
        command(
          "owner",
          "Show the dream owner, or take (--here), force (--force) or give up (--release) the role",
          [
            flag("here", "boolean"),
            flag("agent", "string"),
            flag("force", "boolean"),
            flag("release", "boolean"),
            flag("vault", "string"),
            flag("config", "string"),
            flag("json", "boolean"),
          ],
        ),
        runnable(
          "queue",
          "List the dream work queue: counts by state, the oldest ready item, parked items",
          [
            flag("state", "string"),
            flag("vault", "string"),
            flag("config", "string"),
            flag("json", "boolean"),
          ],
          [
            command("retry", "Offer a parked dream work item again (the dream owner's device)", [
              flag("vault", "string"),
              flag("config", "string"),
              flag("json", "boolean"),
            ]),
            command("cancel", "Cancel a dream work item (the dream owner's device)", [
              flag("reason", "string"),
              flag("vault", "string"),
              flag("config", "string"),
              flag("json", "boolean"),
            ]),
            command("approve", "Approve a text answer held for review (the dream owner's device)", [
              flag("vault", "string"),
              flag("config", "string"),
              flag("json", "boolean"),
            ]),
            command("reject", "Reject a text answer held for review (the dream owner's device)", [
              flag("reason", "string"),
              flag("vault", "string"),
              flag("config", "string"),
              flag("json", "boolean"),
            ]),
          ],
        ),
        runnable(
          "agent",
          "Show, set or check the command that starts the dream agent on this machine",
          [flag("config", "string"), flag("json", "boolean")],
          [
            command("show", "Show the dream agent command, its verification and the last run", [
              flag("config", "string"),
              flag("json", "boolean"),
            ]),
            command("set", "Set the dream agent command (a preset name or a JSON array)", [
              flag("fallback", "string-array"),
              flag("config", "string"),
            ]),
            command("check", "Verify the dream agent command with a real short session", [
              flag("command", "string"),
              flag("config", "string"),
              flag("json", "boolean"),
            ]),
          ],
        ),
        command(
          "run",
          "Run a whole live dream pass on the dream owner's device and record the day",
          [
            flag("claim", "string"),
            flag("vault", "string"),
            flag("config", "string"),
            flag("json", "boolean"),
          ],
        ),
        command(
          "status",
          "Show the state of the dream day: automatic dream, the owner, the last run, the retry time",
          [flag("vault", "string"), flag("config", "string"), flag("json", "boolean")],
        ),
      ],
    ),
  },
];

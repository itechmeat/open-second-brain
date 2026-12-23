/** Commands registered by the planned module `core/store-migration`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 52,
    node: command(
      "migrate-store",
      "Move the legacy brain into the brain store on this machine (--dry-run plans it and writes nothing; --resume continues an interrupted run)",
      [
        flag("vault", "string"),
        flag("dry-run", "boolean"),
        flag("resume", "boolean"),
        flag("rollback", "boolean"),
        flag("wait", "string"),
        flag("remove-legacy", "boolean"),
        flag("force-release-gate", "boolean"),
        flag("force", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "state",
    position: 1,
    node: command(
      "migrate",
      "Plan (or, with --apply --yes, perform) a digest-bound move of the vault's state to another directory",
      [
        flag("to", "string"),
        flag("vault", "string"),
        flag("config", "string"),
        flag("dry-run", "boolean"),
        flag("apply", "boolean"),
        flag("yes", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "state",
    position: 2,
    node: command(
      "rollback",
      "Restore a migration's manifest-bound files whose digests still match, refusing anything changed since",
      [
        flag("from", "string"),
        // `--to` rescues a vault that moved after the migration, which
        // is the one case the rollback plan refuses by name. Leaving it
        // undeclared hid the remedy from `o2b help --json` and from
        // shell completions - the two places an operator looks when the
        // refusal tells them a flag exists.
        flag("to", "string"),
        flag("config", "string"),
        flag("dry-run", "boolean"),
        flag("apply", "boolean"),
        flag("yes", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "store",
    position: 5,
    node: command(
      "move-into-vault",
      "Move a store that 2.0.0 left outside the vault into the vault's hidden store folder (close the agent sessions first; --dry-run plans it, --carry only carries late writes)",
      [
        flag("dry-run", "boolean"),
        flag("carry", "boolean"),
        flag("config", "string"),
        flag("json", "boolean"),
      ],
    ),
  },
];

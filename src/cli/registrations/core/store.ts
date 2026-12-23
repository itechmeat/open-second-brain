/** Commands registered by the planned module `core/store`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 18,
    node: command(
      "log",
      "Inspect Brain/log itself: verify (per-shard hash chain)",
      [],
      [
        command("verify", "Report where each log shard stops linking up", [
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 86,
    node: command(
      "payload",
      "Read, list, and collect externalized session payloads",
      [],
      [
        command("get", "Page the exact content of one payload ref", [
          flag("vault", "string"),
          flag("offset", "string"),
          flag("limit", "string"),
          flag("json", "boolean"),
        ]),
        command("list", "List stored and missing payloads with reference counts", [
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
        command("gc", "Remove unreferenced payloads (dry-run by default)", [
          flag("vault", "string"),
          flag("apply", "boolean"),
          flag("ignore-unread", "string-array"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 107,
    node: command(
      "state",
      "Overwrite-only exact-state lane keyed by aspect: set, get, list, clear",
    ),
  },
  { parent: "", position: 23, node: command("state", "In-vault state surface verbs", []) },
  {
    parent: "state",
    position: 0,
    node: command(
      "status",
      "Report every state surface in the vault with its path, reachability, and the override that placed it",
      [flag("vault", "string"), flag("config", "string"), flag("json", "boolean")],
    ),
  },
  { parent: "", position: 24, node: command("store", "Brain store verbs", []) },
  {
    parent: "store",
    position: 0,
    node: command(
      "init",
      "Create the brain store (both partitions, or --partitions shared), or complete a half-created one",
      [flag("partitions", "string"), flag("config", "string"), flag("json", "boolean")],
    ),
  },
  {
    parent: "store",
    position: 1,
    node: command(
      "path",
      "Print the store root, partitions, device-local state directory and view target, with origin and existence",
      [flag("config", "string"), flag("json", "boolean")],
    ),
  },
  {
    parent: "store",
    position: 2,
    node: command(
      "device",
      "List the devices the store knows, or retire one that is gone",
      [flag("config", "string"), flag("json", "boolean")],
      [
        command("list", "List each device with its last record and state"),
        command("retire", "Retire a device that is gone (not this machine)", [
          flag("reason", "string"),
        ]),
      ],
    ),
  },
  {
    parent: "store",
    position: 3,
    node: command(
      "partition",
      "Take a partition off this machine on purpose",
      [flag("config", "string"), flag("json", "boolean")],
      [
        command("leave", "Stop holding a partition whose folder is gone (never shared)", [
          flag("force", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "store",
    position: 4,
    node: command(
      "shard",
      "Skip one bad line of a held shard on this machine, list the skipped lines, or release one",
      [flag("config", "string"), flag("json", "boolean")],
      [
        command("quarantine", "Skip one bad line of a held shard on this machine", [
          flag("offset", "string"),
        ]),
        command("list", "List the quarantined lines with their state"),
        command("release", "Read a quarantined line again", [flag("offset", "string")]),
      ],
    ),
  },
  {
    parent: "store",
    position: 6,
    node: command(
      "clock",
      "Set this device's saved clock again when its file is damaged",
      [flag("config", "string"), flag("json", "boolean")],
      [
        command("restore", "Set a damaged saved clock from the records on this machine", [
          flag("force", "boolean"),
        ]),
      ],
    ),
  },
];

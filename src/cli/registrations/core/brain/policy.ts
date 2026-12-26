/** Commands registered by the planned module `core/brain/policy`. */

import { command, flag } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 15,
    node: command("freeze", "Stop every content write on every device", [
      flag("vault", "string"),
      flag("reason", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 16,
    node: command("unfreeze", "Lift the freeze and reopen the content lane", [
      flag("vault", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 17,
    node: command(
      "permissions",
      "Show the trust policy document and query the decision ledger",
      [],
      [
        command("show", "Render the permissions document and a dry-run decision table", [
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
        command("ledger", "List decision ledger rows with filters", [
          flag("vault", "string"),
          flag("actor", "string"),
          flag("action", "string"),
          flag("verdict", "string"),
          flag("since", "string"),
          flag("until", "string"),
          flag("limit", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  { parent: "brain", position: 22, node: command("set-primary", "Set primary Brain agent") },
  {
    parent: "brain",
    position: 23,
    node: command(
      "settings",
      "Read and change the shared brain settings",
      [flag("vault", "string"), flag("agent", "string"), flag("json", "boolean")],
      [
        command("get", "Show one shared brain setting"),
        command("set", "Set one shared brain setting"),
        command("unset", "Remove one shared brain setting; its default applies"),
        command("list", "List the shared brain settings that are set"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 24,
    node: command("protect", "Emit runtime deny rules for Brain", [
      flag("target", "string"),
      flag("vault", "string"),
      flag("apply", "boolean"),
      flag("yes", "boolean"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 25,
    node: command("unprotect", "Remove managed runtime deny rules", [
      flag("target", "string"),
      flag("vault", "string"),
      flag("apply", "boolean"),
      flag("yes", "boolean"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 114,
    node: command(
      "privacy-marker-restamp",
      "Restamp informal privacy markers as visibility: private (dry-run by default)",
      [flag("vault", "string"), flag("apply", "boolean")],
    ),
  },
  {
    parent: "brain",
    position: 170,
    node: command(
      "redaction",
      "Words the owner declares to be hidden in exports and stored rows",
      [],
      [
        command("list", "Show the declared patterns and which cannot be used", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("add", "Declare one pattern, with its exceptions", [
          flag("except", "string-array"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("remove", "Remove one pattern by its number", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("check", "Show what the list hides in a text", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  { parent: "", position: 22, node: command("vault", "Vault scope and profile verbs", []) },
  { parent: "vault", position: 0, node: command("status", "Show vault policy walk summary") },
  { parent: "vault", position: 1, node: command("inspect", "Inspect one vault-relative path") },
  { parent: "vault", position: 3, node: command("map", "Print vault-map role tokens") },
];

/** Commands registered by the planned module `core/decision-model`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 20,
    node: command(
      "decision-model",
      "Inspect the optional decision-model feature (off unless enabled with a key)",
      [],
      [
        command(
          "check",
          "Show the decision-model config, the key variable's name and whether it is set; --ping sends one synthetic request",
          [flag("vault", "string"), flag("config", "string"), flag("ping", "boolean")],
        ),
        command(
          "report",
          "Summarise decision_model_call records per use: outcomes, latency, tokens, cost, rerank shadow agreement",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("since", "string"),
            flag("use", "string"),
          ],
        ),
        command(
          "eval",
          "Run or list the preregistered per-use evals (real spend; a promote writes the machine-side tuning mark)",
          [],
          [
            command(
              "run",
              "Grade the preregistered take for --use over the configured adapter; a promote verdict marks the profile-use pair tuned",
              [flag("use", "string"), flag("vault", "string"), flag("config", "string")],
            ),
            command(
              "list",
              "List cached decision_model_eval_grade records, oldest first; malformed records are skipped with a named note",
              [
                flag("use", "string"),
                flag("since", "string"),
                flag("vault", "string"),
                flag("config", "string"),
              ],
            ),
          ],
        ),
        command(
          "thresholds",
          "The local per-model thresholds store next to config.yaml (issue #264)",
          [],
          [
            command(
              "fit",
              "Derive a use's threshold from its labelled report data against a false-action target and write it for the answering model",
              [
                flag("use", "string"),
                flag("target", "string"),
                flag("since", "string"),
                flag("vault", "string"),
                flag("config", "string"),
              ],
            ),
            command(
              "list",
              "List the stored thresholds by model and use, with per-vault overrides and kept history",
              [flag("vault", "string"), flag("config", "string")],
            ),
            command(
              "set",
              "Write one threshold by hand for a model and use; existing entries keep their history",
              [
                flag("model", "string"),
                flag("use", "string"),
                flag("value", "string"),
                flag("name", "string"),
                flag("vault", "string"),
                flag("config", "string"),
              ],
            ),
          ],
        ),
      ],
    ),
  },
];

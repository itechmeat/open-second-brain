/** Commands registered by the planned module `core/commitments`. */

import { command } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 68,
    node: command("intention", "Manage scoped current-intention chains"),
  },
  {
    parent: "brain",
    position: 92,
    node: command(
      "trigger",
      "Grounded proactive trigger queue (scan/list/ack/dismiss/act/suppress/unsuppress/snooze/unsnooze/history)",
    ),
  },
  {
    parent: "brain",
    position: 94,
    node: command("ideas", "Ranked next-direction candidates from open loops"),
  },
  {
    parent: "brain",
    position: 105,
    node: command(
      "decision",
      "Decision records: record, outcome, rate, show, list, compare, similar, history, recall, open, list_open, show_open, resolve, discard",
    ),
  },
  {
    parent: "brain",
    position: 139,
    node: command("recurrence", "Inspect and update recurrence and support diagnostics"),
  },
  {
    parent: "brain",
    position: 142,
    node: command("obligation", "Recurring obligations with cadence-driven next-due dates"),
  },
  {
    parent: "brain",
    position: 144,
    node: command("agenda", "Synthesize agenda conflicts and focus blocks from provided events"),
  },
];

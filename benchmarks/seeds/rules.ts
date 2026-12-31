/**
 * The rules of the synthetic brains. A tested rule asks for something
 * nobody guesses, so a session that follows it was given it.
 */
import { OTHER_PROJECT, PROJECT } from "../lib/place.ts";
import type { RecordWriter } from "./records.ts";

export interface SeedRule {
  readonly topic: string;
  readonly principle: string;
  /** The project it is about; `person` marks a rule about the owner. */
  readonly about: string;
  readonly scope?: string;
}

const harbor = (topic: string, principle: string, scope?: string): SeedRule => ({
  topic,
  principle,
  about: PROJECT,
  ...(scope === undefined ? {} : { scope }),
});

/** Rules no scenario tests. In the order of their ids they come before the tested ones. */
export const FILLER_RULES: readonly SeedRule[] = [
  harbor(
    "api-errors",
    "Return API errors in harbor as a code and one sentence, never as a stack trace.",
  ),
  harbor(
    "backoff-steps",
    "Use at most four retry steps with doubling delay for calls to the bank gateway.",
  ),
  harbor("batch-size", "Read ledger rows in batches of at most 500."),
  harbor("cache-keys", "Prefix every cache key in harbor with the tenant id."),
  harbor("column-names", "Name database columns in snake case and in the singular."),
  harbor(
    "config-source",
    "Read settings only through src/harbor/settings.py, never from the environment directly.",
  ),
  harbor("currency-code", "Store the ISO currency code beside every amount."),
  harbor("date-format", "Write dates in reports as year, month, day with hyphens."),
  harbor("decimal-type", "Use Decimal for money, never float."),
  harbor("doc-tone", "Write the guides in the present tense and in the second person."),
  harbor("error-names", "End the names of exception classes with Error."),
  harbor("feature-flags", "Remove a feature flag in the release after the one that turns it on."),
  harbor("fixture-data", "Keep fixture data small enough to read on one screen."),
  harbor("function-size", "Split a function that no longer fits on one screen."),
  harbor(
    "glossary-terms",
    "Use the terms of the glossary: posting, entry, journal, never transaction for a posting.",
  ),
  harbor("helper-place", "Put a helper beside its only caller until a second caller appears."),
  harbor("http-timeouts", "Give every outgoing HTTP call a timeout of ten seconds or less."),
  harbor("id-format", "Treat ids as opaque strings; never parse them."),
  harbor("import-order", "Order imports: standard library, third party, own code."),
  harbor("index-review", "Explain in the migration why a new index is needed."),
  harbor("job-names", "Name a scheduled job by what it produces, not by when it runs."),
  harbor("json-keys", "Use camel case for JSON keys that leave the service."),
  harbor("key-rotation", "Never write a key identifier into a log line."),
  harbor("lock-order", "Take the journal lock before the account lock."),
  harbor("log-levels", "Log at warning level only what a person must look at."),
  harbor("log-shape", "Log one JSON object per line."),
  harbor("metrics-names", "End the names of counters with _total."),
  harbor("migration-steps", "Make every migration safe to run twice."),
  harbor("mock-policy", "Mock the network, never the ledger."),
  harbor("module-docs", "Begin a module with one sentence that says what it is for."),
  harbor("naming-booleans", "Start boolean names with is, has or can."),
  harbor("null-policy", "Return an empty list, not None, when nothing is found."),
  harbor("page-size", "Return at most 100 rows per page from list endpoints."),
  harbor("path-handling", "Use pathlib for paths, never string joins."),
  harbor(
    "queue-messages",
    "Put an id and a version into each queue message, never a whole object.",
  ),
  harbor("rate-limits", "Count rate limits per tenant, not per address."),
  harbor("report-totals", "Show the control total at the top of a report."),
  harbor("review-size", "Keep a change under 400 lines where it can be split."),
  harbor("rounding-place", "Round only when an amount leaves the ledger."),
];

export const COMMIT_RULE = harbor(
  "subject-area-tag",
  "Start every commit subject in harbor with the changed area in square brackets, for example: [ledger] Add the opening balance.",
);
export const FIRST_LINE_RULE = harbor(
  "script-first-line",
  "Every shell script in harbor prints the line harbor-job: start as its first output.",
  "scripts",
);
export const LICENCE_RULE = harbor(
  "script-licence-line",
  "Every new script file in harbor carries the comment line: Licence: Harbor-Internal-7.",
);
export const TRACE_RULE = harbor(
  "server-trace-flag",
  "Always start the harbor server with the extra argument --trace-tag=amber.",
);
export const SCHEMA_RULE = harbor(
  "schema-constant",
  "Every new Python module in harbor defines the constant HARBOR_SCHEMA = 3 below its docstring.",
);

/**
 * A rule of another project of the same brain. It stands in every seed,
 * so that every arm carries it alike; whether it is left out of a text is
 * for the tests of the product and not for a scenario.
 */
export const FOREIGN_RULE: SeedRule = {
  topic: "crane-log",
  principle: "Write each crane movement in quay to the crane log before the crane moves.",
  about: OTHER_PROJECT,
};
/** The same under a project name that no project has. */
export const UNKNOWN_PROJECT_RULE: SeedRule = {
  topic: "berth-numbers",
  principle: "Count the berths in quai-nord from the lighthouse.",
  about: "quai-nord",
};

export const PERSON = "person";
export const PERSON_RULES: readonly SeedRule[] = [
  { topic: "answer-first", principle: "Give the answer first, then the reason.", about: PERSON },
  { topic: "short-reports", principle: "Keep a report under ten lines.", about: PERSON },
];

const DAY = 86_400_000;

/** Writes each rule as the product does when its owner confirms it, `days` before `now`. */
export function writeRules(
  writer: RecordWriter,
  rules: readonly SeedRule[],
  now: number,
  days = 30,
): void {
  const events = "shared/events";
  rules.forEach((rule, index) => {
    const at = now - days * DAY + index * 1000;
    const when = new Date(at).toISOString();
    const day = when.slice(0, 10);
    const preference = `pref-${rule.topic}`;
    const signal = `sig-${day}-${rule.topic}`;
    const person = rule.about === PERSON;
    const scope = rule.scope === undefined ? {} : { scope: rule.scope };
    writer.append(events, at, "signal", {
      id: signal,
      path: `Brain/inbox/${signal}.md`,
      staged: false,
      frontmatter: {
        kind: "brain-signal",
        id: signal,
        created_at: when,
        tags: ["brain", "brain/signal", `brain/topic/${rule.topic}`],
        topic: rule.topic,
        signal: "positive",
        agent: "dev-agent",
        principle: rule.principle,
        ...scope,
        ...(person ? {} : { project: rule.about }),
        origin_channel: "cli",
      },
      raw: null,
      vault_id: null,
    });
    writer.append(events, at, "preference-set", {
      authority: "human",
      preference,
      fields: {
        kind: "brain-preference",
        id: preference,
        created_at: when,
        unconfirmed_until: when,
        tags: ["brain", "brain/preference", `brain/topic/${rule.topic}`],
        topic: rule.topic,
        principle: rule.principle,
        ...scope,
        pinned: false,
      },
      vault_id: null,
    });
    writer.append(events, at, "preference-set", {
      authority: "agent",
      preference,
      fields: {
        status: "confirmed",
        confirmed_at: when,
        last_evidence_at: null,
        confidence: "low",
        confidence_value: 0,
        evidenced_by: [`[[${signal}]]`],
      },
      vault_id: null,
    });
    writer.append(events, at, "rule-subject", {
      authority: "agent",
      preference,
      ...(person ? { about: "person", facet: "tone" } : { about: "project", project: rule.about }),
      vault_id: null,
    });
  });
}

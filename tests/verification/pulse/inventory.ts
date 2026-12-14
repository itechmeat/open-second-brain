/**
 * The evidence inventory of the pulse protocol (task 1.2 of the change
 * `pulse-verification-pilot`): what each of the fifteen rows of the matrix
 * must have in `verification/pulse/`, checked against the independent
 * list of `matrix.ts`. A row is complete when it has its checks, its row
 * file, its sentence, sources and status, its pair worked by hand and its
 * bounds; a row whose status claims conformance also needs its seeded
 * fault and its kept traces. Each problem names the row and the missing or
 * inconsistent piece.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CONTROL_MODULE_SUFFIX,
  CONTROL_SUFFIX,
  MODEL_MODULE_SUFFIX,
  PULSE_ROWS,
  WITNESS_NAME_SUFFIX,
  WITNESS_SUFFIX,
  stepsOf,
  type PulseRow,
} from "./matrix.ts";

/** The files of the protocol the inventory reads. */
export const CHECKS_FILE = "checks.json";
export const INVARIANTS_FILE = "invariants.md";
export const DECISIONS_FILE = "decisions.md";
export const SOURCE_PACKET_FILE = "source-packet.md";
export const ROWS_DIR = "rows";
export const FAULTS_DIR = "faults";
export const TRACES_DIR = "traces";

/** The statuses of rule 11 and those that claim agreement of the code with the model. */
export const STATUSES = [
  "candidate",
  "accepted",
  "modelled",
  "conformant",
  "gated",
  "rejected",
  "modelled-only",
  "deferred",
] as const;
export const CONFORMANCE_STATUSES: ReadonlySet<string> = new Set(["conformant", "gated"]);

/** The traces every conformant row keeps: both sides of its pair and its witness situation. */
export const TRACE_SIDES = ["left", "right", "witness"] as const;

/** The headings of the source packet, each cited with the place it quotes. */
export const SOURCE_HEADINGS: Readonly<Record<string, string>> = {
  S1: "Order and folds",
  S2: "Pulse board, rule 1: rejected records",
  S3: "Pulse board, rule 2: fields",
  S4: "Pulse board, rule 3: rounds",
  S5: "Pulse board, rules 4 and 5: state and answers",
  S6: "Pulse board, rule 6: archive",
  S7: "The close, answer and round requirements",
  S8: "Tokens: the kinds beside 2.2.0",
  S9: "Public types",
};

/**
 * Clauses the packet must quote, read with the quote marks and line
 * breaks of the Markdown removed: the cited headings and one promise of
 * each source the matrix rests on.
 */
export const SOURCE_CLAUSES: ReadonlyArray<string> = [
  '`src/core/store/FORMAT.md`, heading "Order and folds"',
  "A record that is delivered twice (for example after a file was restored) is applied once, by its `id`.",
  '`src/core/store/FORMAT.md`, heading "Pulse board", rule 1',
  "the fold shows a shape the rule accepts: a `notice` shows neither",
  "An agent's close is rejected whenever its round holds an owner answer at its place, whatever the round's status",
  "a close that orders after that answer supersedes a winner from before it, whatever the authorities",
  "no earlier reopen named that close; it starts the next round, so a round is reopened once per close",
  "an archive never archives another round, nor a close another close superseded",
  "An archive naming a close that is not the winning close of its round at its place SHALL archive nothing.",
  'requirement "Retention applies without any session running"',
  'Requirement "A close or answer belongs to the round current at its place"',
  "Requirement \"An agent's close names the owner's answer it saw\"",
  "the claim first in the store's record order keeps the number; each later item SHALL be displaced.",
  'After a renumber the page SHALL mark the item "was `<old>`" for seven days',
  "`PulseFold`, `FoldedItem`, `ItemFields`, `PulseClose`, `PulseAnswer` and `DueArchive`",
];

/** Statements `decisions.md` must make about what the model leaves out and how a fault is scoped. */
export const DECISION_STATEMENTS: ReadonlyArray<string> = [
  "The two others are excluded: a `question`, `approval` or `action` with a null `waiting`, and `continuing` with a null `meanwhile`, both shown as `blocked`.",
  "## Faults of `reopenOnce`",
  "is covered by the ordinary model",
];

interface ListedCheck {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly file?: unknown;
  readonly main?: unknown;
  readonly name?: unknown;
  readonly maxSteps?: unknown;
  readonly guards?: unknown;
}

/** `text` with Markdown quote marks and line breaks folded into single spaces. */
const flat = (text: string): string =>
  text
    .replace(/\r?\n>\s?/g, " ")
    .replace(/^>\s?/gm, "")
    .replace(/\s+/g, " ");

/** The cells of every table line of `text` whose first cell matches `key`. */
function tableRows(text: string, key: RegExp): Map<string, string[][]> {
  const rows = new Map<string, string[][]>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    const name = key.exec(cells[0] ?? "")?.[1];
    if (name === undefined) continue;
    rows.set(name, [...(rows.get(name) ?? []), cells]);
  }
  return rows;
}

/** The numbered items under `heading`, by the row each one names. */
function numberedItems(text: string, heading: string): Map<string, string[]> {
  const start = text.indexOf(heading);
  if (start < 0) return new Map();
  const rest = text.slice(start + heading.length);
  const end = rest.search(/\n## /);
  const section = end < 0 ? rest : rest.slice(0, end);
  const items = new Map<string, string[]>();
  for (const part of section.split(/\n(?=\d+\. `)/)) {
    const row = /^\d+\. `(\w+)`\./.exec(part.trim())?.[1];
    if (row !== undefined) items.set(row, [...(items.get(row) ?? []), part]);
  }
  return items;
}

const read = (dir: string, file: string): string | null => {
  const path = join(dir, file);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
};

function checkProblems(dir: string): { problems: string[]; steps: Map<string, number> } {
  const problems: string[] = [];
  const steps = new Map<string, number>();
  const text = read(dir, CHECKS_FILE);
  if (text === null) return { problems: [`${CHECKS_FILE} is missing`], steps };
  const listed = (JSON.parse(text) as { checks?: ListedCheck[] }).checks ?? [];
  const byId = new Map<string, ListedCheck[]>();
  for (const check of listed) {
    const id = String(check.id);
    byId.set(id, [...(byId.get(id) ?? []), check]);
  }
  for (const [id, entries] of byId) {
    if (entries.length > 1)
      problems.push(`${id}: listed ${entries.length} times in ${CHECKS_FILE}`);
  }
  const expectedIds = new Set<string>();
  for (const row of PULSE_ROWS) {
    const file = `${ROWS_DIR}/${row}.qnt`;
    const model = `${row}${MODEL_MODULE_SUFFIX}`;
    const wanted: Array<[string, Record<string, unknown>]> = [
      [row, { kind: "invariant", file, main: model, name: row }],
      [
        `${row}${CONTROL_SUFFIX}`,
        { kind: "control", file, main: `${row}${CONTROL_MODULE_SUFFIX}`, name: row, guards: row },
      ],
      [
        `${row}${WITNESS_SUFFIX}`,
        { kind: "witness", file, main: model, name: `${row}${WITNESS_NAME_SUFFIX}`, guards: row },
      ],
    ];
    for (const [id, fields] of wanted) {
      expectedIds.add(id);
      const entry = byId.get(id)?.[0];
      if (entry === undefined) {
        problems.push(
          `${row}: the ${String(fields["kind"])} check ${id} is missing from ${CHECKS_FILE}`,
        );
        continue;
      }
      for (const [field, value] of Object.entries(fields)) {
        const actual = (entry as Record<string, unknown>)[field];
        if (actual !== value) {
          problems.push(`${row}: ${id} has ${field} ${String(actual)}, expected ${String(value)}`);
        }
      }
      if (entry.maxSteps !== stepsOf(row)) {
        problems.push(
          `${row}: ${id} has maxSteps ${String(entry.maxSteps)}, expected ${stepsOf(row)}`,
        );
      }
      if (id === row && typeof entry.maxSteps === "number") steps.set(row, entry.maxSteps);
    }
  }
  for (const id of byId.keys()) {
    if (!expectedIds.has(id)) problems.push(`${id}: a check the matrix does not name`);
  }
  return { problems, steps };
}

function rowFileProblems(dir: string, row: PulseRow): string[] {
  const text = read(dir, join(ROWS_DIR, `${row}.qnt`));
  if (text === null) return [`${row}: ${ROWS_DIR}/${row}.qnt is missing`];
  const needed = [
    `module ${row}Row {`,
    `module ${row}Machine {`,
    `module ${row}${MODEL_MODULE_SUFFIX} {`,
    `module ${row}${CONTROL_MODULE_SUFFIX} {`,
    `val ${row} = ${row}Holds(state)`,
    `val ${row}${WITNESS_NAME_SUFFIX} = not(${row}Reached(state))`,
  ];
  return needed
    .filter((s) => !text.includes(s))
    .map((s) => `${row}: ${ROWS_DIR}/${row}.qnt lacks ${s}`);
}

/** Every problem of the evidence in the protocol folder `dir`; empty when every row is complete. */
export function inventoryProblems(dir: string): string[] {
  const { problems, steps } = checkProblems(dir);
  const packet = read(dir, SOURCE_PACKET_FILE);
  const invariants = read(dir, INVARIANTS_FILE) ?? "";
  const decisions = read(dir, DECISIONS_FILE) ?? "";
  if (packet === null) problems.push(`${SOURCE_PACKET_FILE} is missing`);
  const packetText = flat(packet ?? "");
  for (const [id, title] of Object.entries(SOURCE_HEADINGS)) {
    if (!(packet ?? "").includes(`## ${id}. ${title}`)) {
      problems.push(`${SOURCE_PACKET_FILE}: the heading ${id}. ${title} is missing`);
    }
  }
  for (const clause of SOURCE_CLAUSES) {
    if (!packetText.includes(clause))
      problems.push(`${SOURCE_PACKET_FILE}: does not quote ${clause}`);
  }
  const decisionsText = flat(decisions);
  for (const statement of DECISION_STATEMENTS) {
    if (!decisionsText.includes(statement))
      problems.push(`${DECISIONS_FILE}: does not state ${statement}`);
  }
  const table = tableRows(invariants, /^`(\w+)`$/);
  const pairs = numberedItems(invariants, "## Pairs worked by hand");
  const bounds = tableRows(decisions, /^(\w+)$/);
  for (const row of PULSE_ROWS) {
    problems.push(...rowFileProblems(dir, row));
    const cells = table.get(row);
    if (cells === undefined) {
      problems.push(`${row}: no line in the table of ${INVARIANTS_FILE}`);
    } else {
      const [, sentence = "", sources = "", status = "", rule = "", witness = "", fault = ""] =
        cells[0]!;
      if (sentence === "") problems.push(`${row}: no sentence in ${INVARIANTS_FILE}`);
      const cited = sources.split(/,\s*/).filter((s) => s !== "");
      if (cited.length === 0) problems.push(`${row}: no source in ${INVARIANTS_FILE}`);
      for (const source of cited) {
        if (SOURCE_HEADINGS[source] === undefined)
          problems.push(`${row}: cites the unknown source ${source}`);
      }
      if (!(STATUSES as ReadonlyArray<string>).includes(status)) {
        problems.push(`${row}: the status ${status} is not one of rule 11`);
      }
      if (!/^`\w+`$/.test(rule)) problems.push(`${row}: no control rule in ${INVARIANTS_FILE}`);
      if (witness !== `\`${row}${WITNESS_NAME_SUFFIX}\``) {
        problems.push(`${row}: the witness ${witness} is not ${row}${WITNESS_NAME_SUFFIX}`);
      }
      const patch = `${FAULTS_DIR}/${row}.patch`;
      if (fault !== `\`${patch}\``) problems.push(`${row}: the fault ${fault} is not ${patch}`);
      if (CONFORMANCE_STATUSES.has(status)) {
        if (!existsSync(join(dir, patch)))
          problems.push(`${row}: ${status} without its seeded fault ${patch}`);
        for (const side of TRACE_SIDES) {
          const trace = `${TRACES_DIR}/${row}-${side}.json`;
          if (!existsSync(join(dir, trace)))
            problems.push(`${row}: ${status} without its trace ${trace}`);
        }
      }
    }
    const pair = pairs.get(row);
    if (pair === undefined) problems.push(`${row}: no pair worked by hand in ${INVARIANTS_FILE}`);
    else if (pair.length > 1) problems.push(`${row}: ${pair.length} pairs in ${INVARIANTS_FILE}`);
    else {
      const text = flat(pair[0]!);
      if (!text.includes("Left:")) problems.push(`${row}: the pair has no first example`);
      if (!text.includes("Right:")) problems.push(`${row}: the pair has no second example`);
    }
    const bound = bounds.get(row);
    if (bound === undefined) problems.push(`${row}: no bounds in ${DECISIONS_FILE}`);
    else if (bound.length > 1) problems.push(`${row}: ${bound.length} bounds in ${DECISIONS_FILE}`);
    else {
      const [
        ,
        readers = "",
        alphabet = "",
        variants = "",
        times = "",
        maxSteps = "",
        assumptions = "",
      ] = bound[0]!;
      for (const [field, value] of Object.entries({
        readers,
        alphabet,
        variants,
        times,
        assumptions,
      })) {
        if (value === "") problems.push(`${row}: no ${field} in the bounds of ${DECISIONS_FILE}`);
      }
      const listed = steps.get(row);
      if (listed !== undefined && Number(maxSteps) !== listed) {
        problems.push(
          `${row}: ${DECISIONS_FILE} bounds ${maxSteps} steps, ${CHECKS_FILE} ${listed}`,
        );
      }
    }
  }
  return problems;
}

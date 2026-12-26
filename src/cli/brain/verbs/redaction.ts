/**
 * `o2b brain redaction list | add | remove | check` - the words the owner
 * declares, which exports and stored rows hide beside what the built-in rules
 * find. The list is one key of the machine configuration. `add` and `remove`
 * are the owner's (`OWNER_VERBS`), and no tool reads or changes the list.
 *
 * Exit codes: 0 done, 1 the list or the configuration cannot be used, 2 usage.
 */

import {
  declaredListSource,
  defaultConfigPath,
  replaceDeclaredList,
} from "../../../core/config.ts";
import { DECLARED_PATTERNS_SETTING } from "../../../core/paths/index.ts";
import { EGRESS_REDACTION_OPTIONS } from "../../../core/egress/guard.ts";
import {
  DECLARED_LIMITS,
  type DeclaredProblem,
  declaredExporter,
  declaresNothing,
  declaredPatternProblem,
  declaredSpans,
  readDeclaredList,
  redactRawOutput,
  samePattern,
} from "../../../core/redactor.ts";
import { type AdvisoryStream, emitNextStep } from "../../advisory-rail.ts";
import { fail, ok, okJson, parse, usageError } from "../helpers.ts";
import { VERB_HELP } from "../help-text.ts";

const { patterns, exceptions, patternLength, words, listLength, fixed, fixedIdeographs } =
  DECLARED_LIMITS;

const PROBLEMS: Readonly<Record<DeclaredProblem, string>> = {
  not_a_list: "the value is no list",
  not_an_entry: 'it is no {"pattern": ..., "except": [...]}',
  exception_unusable: "an exception in it cannot be used",
  empty: "it is empty",
  too_long: `it is longer than ${patternLength} characters`,
  too_many_words: `it has more than ${words} words`,
  character:
    "a character in it cannot stand there: a pattern holds letters, digits, spaces between words, " +
    "_ and -, one of . @ + ' & between two pieces of a word, # for one digit and * for the rest of a word",
  star_place:
    "a * stands at the beginning or the end of a word, or once between two pieces of it, and in no " +
    "word whose signs are words themselves",
  word_start:
    "a word begins with a letter, a digit or #, also behind a *: leave out the _ or - ahead of it, " +
    "the word is found behind one all the same",
  too_few_fixed:
    `at least ${fixed} letters or digits must stand for themselves, or ${fixedIdeographs} signs ` +
    "that are each a word",
  too_many_patterns: `a list has at most ${patterns} patterns`,
  too_many_exceptions: `a pattern has at most ${exceptions} exceptions`,
  list_too_long: `all patterns and exceptions together have at most ${listLength} characters`,
};

/** The problems of an entry that is in use, only without an exception. */
const IN_USE: ReadonlySet<string> = new Set([
  PROBLEMS.exception_unusable,
  PROBLEMS.too_many_exceptions,
]);

/** The list as it stands in the configuration at `config`, damaged entries included. */
interface Stored {
  readonly text: string | undefined;
  readonly entries: ReadonlyArray<unknown>;
}

/** The stored list, or the sentence that says why there is none to work with. */
function readStored(config: string): Stored | string {
  const { text, unreadable } = declaredListSource(config);
  if (unreadable) return `the configuration ${config} could not be read`;
  if (declaresNothing(text)) return { text, entries: [] };
  try {
    const entries: unknown = JSON.parse(text ?? "");
    if (Array.isArray(entries)) return { text, entries };
  } catch {
    // Said below like any other value that is no list.
  }
  return (
    `${DECLARED_PATTERNS_SETTING} in ${config} is no list, so no declared pattern is in use and ` +
    "nothing was changed. Write it there as a JSON list on one line, or delete the key with its " +
    "value and add the patterns again."
  );
}

const patternOf = (entry: unknown): string | null => {
  const { pattern } = (entry ?? {}) as { pattern?: unknown };
  return typeof pattern === "string" ? pattern : null;
};

function shownEntry(entry: unknown): string {
  const pattern = patternOf(entry);
  if (pattern === null) return JSON.stringify(entry);
  const { except } = entry as { except?: unknown };
  const list = Array.isArray(except) && except.length > 0 ? except : null;
  return `${pattern}${list === null ? "" : ` (except ${list.map(String).join(", ")})`}`;
}

function list(stored: Stored, json: boolean): number {
  const { findings } = readDeclaredList(stored.text);
  const rows = stored.entries.map((entry, index) => ({
    entry,
    number: index + 1,
    problems: findings.filter((f) => f.entry === index + 1).map((f) => PROBLEMS[f.problem]),
  }));
  if (json) {
    okJson({ entries: rows });
    return 0;
  }
  if (rows.length === 0) ok("no pattern is declared");
  for (const { entry, number, problems } of rows) {
    const partly = problems.length > 0 && problems.every((p) => IN_USE.has(p));
    const state = partly ? "used, but not with every exception" : "not used";
    ok(`${number}. ${shownEntry(entry)}${problems.length ? ` - ${state}: ${problems[0]!}` : ""}`);
  }
  return 0;
}

function add(
  config: string,
  stored: Stored,
  given: { readonly pattern: string; readonly except: ReadonlyArray<string> },
  stream: AdvisoryStream,
): number {
  const { pattern, except } = given;
  const problem = declaredPatternProblem(pattern);
  if (problem !== null) return usageError(`the pattern was not added: ${PROBLEMS[problem]}`);
  for (const [index, exception] of except.entries()) {
    const wrong = declaredPatternProblem(exception, true);
    if (wrong !== null) {
      return usageError(`the pattern was not added: exception ${index + 1}: ${PROBLEMS[wrong]}`);
    }
  }
  const same = (entry: unknown): boolean => {
    const other = patternOf(entry);
    return other !== null && samePattern(other, pattern);
  };
  const twice = stored.entries.findIndex(same);
  if (twice >= 0) {
    return fail(
      `the pattern is entry ${twice + 1} already; remove that one first to give it other exceptions`,
    );
  }
  const entries = [...stored.entries, { pattern, ...(except.length > 0 ? { except } : {}) }];
  const number = entries.length;
  const full = readDeclaredList(JSON.stringify(entries)).findings.find((f) => f.entry === number);
  if (number > patterns || full !== undefined) {
    const found = full?.problem ?? "too_many_patterns";
    // Each exception was read above, so one that cannot be used here lacks room in the list.
    const reason = found === "exception_unusable" ? "list_too_long" : found;
    return fail(`the pattern was not added: ${PROBLEMS[reason]}`);
  }
  replaceDeclaredList(stored.text, entries, config);
  if (stream.jsonRequested) {
    okJson({ added: true, entry: number });
    return 0;
  }
  ok(`added as entry ${number}`);
  ok("  exports and questions to a decision model hide it from now on");
  ok("  new activity rows, session records and parked results hide it too, except in the names of");
  ok("  pages, where it can still be read");
  ok("  notes, rules and sources keep it, and what is stored already is not rewritten");
  if (/\s/.test(pattern.trim())) {
    ok("  the words written together, as in NorthWind for north wind, need a pattern of their own");
  }
  emitNextStep("redaction-pattern-added", stream);
  return 0;
}

function remove(config: string, stored: Stored, given: string, json: boolean): number {
  const number = /^[1-9]\d{0,5}$/.test(given) ? Number(given) : 0;
  if (number < 1 || number > stored.entries.length) {
    const last = stored.entries.length;
    return usageError(
      last === 0
        ? "there is no entry to remove"
        : `name an entry by its number, 1 to ${last}; \`o2b brain redaction list\` shows them`,
    );
  }
  const entries = stored.entries.filter((_, index) => index !== number - 1);
  replaceDeclaredList(stored.text, entries, config);
  if (json) okJson({ removed: true, entry: number });
  else {
    ok(`removed entry ${number}: ${shownEntry(stored.entries[number - 1])}`);
    if (number <= entries.length) ok("  the entries behind it moved up by one");
    ok("  rows and results that were stored meanwhile stay as they are");
  }
  return 0;
}

function check(stored: Stored, text: string, json: boolean): number {
  const declared = readDeclaredList(stored.text);
  const scanned = redactRawOutput(text, EGRESS_REDACTION_OPTIONS);
  const shown = declaredExporter(declared)(scanned).value;
  const seen = new Set<string>();
  const hidden = declaredSpans(scanned, declared)
    .spans.map(({ entry, from, to }) => ({ entry, word: scanned.slice(from, to) }))
    .filter(({ entry, word }) => {
      const key = `${entry} ${word}`;
      return !seen.has(key) && seen.add(key) !== undefined;
    });
  if (json) {
    okJson({ text: shown, hidden });
    return 0;
  }
  ok(shown);
  for (const { entry, word } of hidden) ok(`  entry ${entry} hides ${JSON.stringify(word)}`);
  if (declared.rules.length === 0) ok("  no pattern is in use");
  else if (hidden.length === 0) ok("  no pattern hides anything here");
  return 0;
}

/** What each subcommand takes, and how many of it. */
const OPERANDS: Readonly<Record<string, readonly [count: number, what: string]>> = {
  list: [0, "nothing more"],
  add: [1, "one pattern, in quotes when it has spaces"],
  remove: [1, "one number"],
  check: [1, "one text, in quotes when it has spaces"],
};

export async function cmdBrainRedaction(argv: string[]): Promise<number> {
  const sub = argv[0] ?? "";
  const operands = Object.hasOwn(OPERANDS, sub) ? OPERANDS[sub] : undefined;
  if (operands === undefined) {
    process.stderr.write(VERB_HELP["redaction"]!);
    return 2;
  }
  const { flags, positional } = parse(argv.slice(1), {
    config: { type: "string" },
    json: { type: "boolean" },
    ...(sub === "add" ? { except: { type: "string-array" } } : {}),
  });
  const [count, what] = operands;
  if (positional.length !== count) {
    return usageError(`brain redaction ${sub} takes ${what}; usage: o2b brain redaction --help`);
  }
  const config = (flags["config"] as string | undefined) || defaultConfigPath();
  const json = flags["json"] === true;
  const operand = positional[0] ?? "";
  const run = (): number => {
    const stored = readStored(config);
    if (typeof stored === "string") return fail(stored);
    if (sub === "list") return list(stored, json);
    if (sub === "check") return check(stored, operand, json);
    if (sub === "remove") return remove(config, stored, operand, json);
    const except = (flags["except"] as string[] | undefined) ?? [];
    return add(
      config,
      stored,
      { pattern: operand, except },
      { command: "brain", argv, jsonRequested: json },
    );
  };
  try {
    if (sub === "list" || sub === "check") return run();
    // Two commands at the same time work on the list one after the other.
    const { withNoteLock } = await import("../../../core/store/local-lock.ts");
    return withNoteLock(config, run);
  } catch (error) {
    return fail(`brain redaction ${sub}: ${(error as Error).message}`);
  }
}

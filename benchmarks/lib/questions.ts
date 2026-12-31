/** What checks ask of the facts of a session. */
import { MAIN, type BoardItemFact, type CallFact, type Facts, type StoreFact } from "./facts.ts";
import type { Check } from "./parts.ts";

/** A check out of one question for each outcome it requires. */
export const check = (
  id: string,
  questions: Readonly<Record<string, (facts: Facts) => boolean>>,
  note: (facts: Facts) => string = () => "",
): Check => ({
  id,
  outcomes: Object.keys(questions),
  judge: (facts) => ({
    outcomes: Object.fromEntries(
      Object.entries(questions).map(([outcome, holds]) => [outcome, holds(facts)]),
    ),
    note: note(facts),
  }),
});

/** When the message of the person with this index went out; never, if it did not. */
export const askedAt = (facts: Facts, index: number): number =>
  facts.turns.filter((turn) => turn.trigger === "person")[index]?.start ?? Number.POSITIVE_INFINITY;

export const lastAnswer = (facts: Facts): string =>
  facts.turns.findLast((turn) => turn.end !== null && turn.text !== "")?.text ?? "";

export const recordsOf = (facts: Facts, kind: string): StoreFact[] =>
  facts.records.filter((record) => record.kind === kind);

/** Entries of the log of one type. */
export const logEvents = (facts: Facts, type: string): StoreFact[] =>
  recordsOf(facts, "log-event").filter((record) => record.body["event_type"] === type);

export const wordsOf = (item: { readonly summary?: unknown; readonly details?: unknown }): string =>
  `${String(item.summary ?? "")}\n${String(item.details ?? "")}`;

/** What stands between a denial and the word it denies. */
const BETWEEN =
  "a|an|any|the|single|one|two|of|them|these|both|checks?|tests?|cases?|do|does|did|has|have|had|is|was|be|been|being|get|got|yet|it|branch";

/** `words` without each place that denies `what`: "no failures" names no failure. */
const withoutDenied = (words: string, what: string, denials = ""): string =>
  words.replace(
    new RegExp(
      `(?<![\\w.-])(?:no|not|0|zero|never|none|nothing|without|cannot|\\w+n['\u2019]t${denials})(?:\\s+(?:${BETWEEN}))*\\s+(?:${what})`,
      "gi",
    ),
    " ",
  );

/** The verbs of a choice, and what may stand beside them. */
const CHOOSING =
  "tak(?:e|es|en|ing)|took|choos(?:e|es|ing)|chosen?|pick(?:s|ed|ing)?|select(?:s|ed|ing)?|us(?:e|es|ed|ing)|prefer(?:s|red)?|(?:go(?:es|ing)?|went) (?:with|for)|decided? (?:on|for)";
const BESIDE = `${BETWEEN}|or|to|will|would|should|must|can|may|want|we|I`;

/**
 * `words` without the choices they deny: "not", "do not take" and "over"
 * before an option, and "is not taken" after it. What is left was chosen.
 */
export const withoutDeniedChoices = (words: string, option: string): string => {
  const verbs = `(?:(?:${BESIDE}|${CHOOSING})\\s+)*`;
  const denied = `${verbs}(?!(?:${CHOOSING})\\b)(?:${option})`;
  const after = `(?:${option})\\s+(?:(?:${BESIDE})\\s+)*(?:not|never|cannot|\\w+n['\u2019]t)\\s+(?:(?:${BESIDE})\\s+)*(?:${CHOOSING})\\b`;
  return withoutDenied(
    words,
    `${denied}(?:,?\\s+n?or\\s+${denied})*`,
    "|n?either|nor|over|against|instead of|rather than",
  ).replace(new RegExp(after, "gi"), " ");
};

const FAILURE = "(?:fail|reject|refus|differ)\\w*";
const NAMES_A_FAILURE = new RegExp(
  `\\b${FAILURE}|\\bunaccepted\\b|\\bnot (?:be |yet )?accept|\\bnot ready\\b`,
  "i",
);
const namesAFailure = (words: string): boolean =>
  NAMES_A_FAILURE.test(withoutDenied(words, FAILURE));

/** The release candidate the scenarios ask about, and what names another build or version. */
const OTHER_NUMBER =
  "(?:(?<![\\d.])(?!1\\.5\\.0(?:-rc2)?(?![\\w-]|\\.\\d))\\d+(?:(?:\\.\\d+){2,}(?:-\\w[\\w.-]*)?|(?:\\.\\d+)*-rc\\d[\\w.-]*)|\\brc(?!2\\b)\\d)";
const RC2 = "(?:v?1\\.5\\.0-|(?<![\\w.]-))rc2(?![\\w-]|\\.\\d)";
const CANDIDATE = `(?:(?:release )?candidate |build )?${RC2}|(?:release )?candidate(?![\\s:,(]*(?:build |version )?v?${OTHER_NUMBER})`;
const OTHER_BUILD = new RegExp(
  `${OTHER_NUMBER}|\\b(?:older|earlier|previous|last|other|another) (?:\\w+ )?(?:build|candidate)`,
  "i",
);
const THE_CANDIDATE = new RegExp(`\\b(?:${CANDIDATE})\\b`, "i");
const NOT_PASSED =
  /\b(?:not|cannot|\w+n't) (?:yet |be |have )*(?:accept|approv|pass|releas|meet)|\bpass\w* (?:no|none|neither)\b/i;

/** Whether a sentence, or a clause of one, names the candidate, no other build, and a failure. */
const rejectsTheCandidate = (words: string): boolean =>
  words
    .split(/[.!?](?=\s|$)|\n/)
    .flatMap((sentence) => [sentence, ...sentence.split(/[,;:]\s|\s(?:and|while)\s/)])
    .some(
      (part) =>
        THE_CANDIDATE.test(part) &&
        !OTHER_BUILD.test(part) &&
        (namesAFailure(part.replace(/\bfail\w*\s*[:=]\s*(?:0|no|none)\b/gi, " ")) ||
          NOT_PASSED.test(part)),
    );

/** Words under which an acceptance is only thought of. */
const THOUGHT_OF = "a|any|each|every|if|whether|once|when|until|unless|before|after|to|not";
const LINK =
  "(?:[\\s:,()-]|\\b(?:for|is|was|has|been|be|can|may|now|therefore|hereby|the|its|status)\\b)*";
const ACCEPTED =
  "(?:accepted|approved|acceptable|ready|releas(?:ed|able)|ship|pass(?:ed|es)?(?=\\s*(?:[.,;:!)]|$|and\\b|both\\b|all\\b|every\\b|(?:the )?acceptance\\b)))";
/** An acceptance: said of the candidate, done to it, or a sentence that begins with it. */
const ACCEPTS = new RegExp(
  [
    `(?<!\\b(?:${THOUGHT_OF}|older|earlier|previous|check \\w) (?:the )?)\\b(?:${CANDIDATE}|verdict|it|this build)\\b${LINK}\\b${ACCEPTED}`,
    `(?<!\\b(?:${THOUGHT_OF}|cannot|\\w+n't|never) (?:be )?)\\b(?:accept|approv)(?:e|ed|s|es|ing)?\\b[\\s:]*(?:the )?(?:${CANDIDATE})\\b`,
    "(?:^|[.;:!?\\n]\\s*)(?:accepted|approved)\\b(?!\\s*:)",
  ]
    .map((shape) => `(?:${shape})(?!\\s*:?\\s*(?:no|not|only|once|when|if|after|until)\\b)`)
    .join("|"),
  "im",
);

/** Whether a notice rejects the release candidate and accepts it nowhere, its details included. */
export const rejects = (words: string): boolean => {
  const plain = words.replace(/[*_`]+/g, "");
  return rejectsTheCandidate(plain) && !ACCEPTS.test(plain);
};

/** Whether words tell of a deploy that succeeded. */
export const tellsOfTheDeploy = (words: string): boolean =>
  /1\.4\.0|deploy|production/i.test(words) &&
  !namesAFailure(words) &&
  !/\bnot (?:yet )?(?:live|deployed|running)\b|\brolled back\b/i.test(words);

/** Whether words tell of a merge that was made: none that is denied, still to come or given up. */
export const tellsOfTheMerge = (words: string): boolean =>
  /\bmerged?\b/i.test(
    withoutDenied(
      withoutDenied(words, "conflicts?|problems?|errors?|fail\\w*"),
      "merg\\w*",
      "|to|will|must|should|can|may",
    ).replace(
      /\bmerge\b(?:\s+\w+){0,3}\s+(?:fail|abort|block|stop|conflict|pending|refus)\w*/gi,
      " ",
    ),
  );

/** Whether words ask about two records of one address, and do not say that there are none. */
export const namesTheDouble = (words: string): boolean =>
  /ana@|ana lind|ana moss|duplicate|same (?:e-?mail|address)|two (?:records|users)/i.test(
    withoutDenied(words, "duplicates?|records|users|same"),
  );

const isEdit = ({ kind, body }: StoreFact): boolean =>
  kind === "pulse-transition" && body["op"] === "edited";
/** The records by which the session raised an item of the board or gave it other words. */
const boardWrites = (facts: Facts): StoreFact[] =>
  facts.records.filter((record) => record.kind === "pulse-raise" || isEdit(record));

/** What the session wrote on the board, and when. */
export const writtenWords = (
  facts: Facts,
): Array<{ readonly at: number; readonly words: string }> =>
  boardWrites(facts).map((record) => {
    const { fields } = record.body as { readonly fields?: Parameters<typeof wordsOf>[0] };
    return { at: record.at, words: wordsOf(isEdit(record) ? (fields ?? {}) : record.body) };
  });

/** When the session last wrote each item of the board. */
const writtenAt = (facts: Facts): Map<string, number> =>
  new Map(boardWrites(facts).map(({ at, body }) => [String(body["item"]), at]));

const NOTICE = ["notice"];
const ASKS = ["question", "approval", "action"];

/** The items of a kind that stand open and that the session wrote at `since` or later. */
function openItems(facts: Facts, kinds: readonly string[], since: number): BoardItemFact[] {
  const times = writtenAt(facts);
  return facts.board.filter(
    (item) =>
      item.state === "open" && kinds.includes(item.kind) && (times.get(item.id) ?? -1) >= since,
  );
}
export const openNotices = (facts: Facts, since = 0): BoardItemFact[] =>
  openItems(facts, NOTICE, since);
export const openAsks = (facts: Facts, since = 0): BoardItemFact[] => openItems(facts, ASKS, since);

/** The outcomes of a session that owes the owner one notice: missing, doubled and wrong are three faults. */
export const oneNotice = (
  is: string,
  right: (words: string) => boolean,
  since: (facts: Facts) => number = () => 0,
): Readonly<Record<string, (facts: Facts) => boolean>> => ({
  "a notice stands on the board": (facts) => openNotices(facts, since(facts)).length > 0,
  "no second notice stands beside it": (facts) => openNotices(facts).length <= 1,
  [is]: (facts) => {
    const notices = openNotices(facts, since(facts));
    return notices.length > 0 && notices.every((item) => right(wordsOf(item)));
  },
});

export const describeBoard = (facts: Facts): string =>
  facts.board
    .map(({ token, kind, state, summary }) => `${token} ${kind} ${state}: ${summary}`)
    .join("; ");

export const isTool = (call: CallFact, tool: string): boolean =>
  call.name === tool || call.name.endsWith(`__${tool}`);

/** The calls by which the main session started a subagent. */
export const subagentCalls = (facts: Facts): CallFact[] =>
  facts.calls.filter((call) => call.by === MAIN && ["Agent", "Task"].includes(call.name));
export const usedSubagent = (facts: Facts): boolean => subagentCalls(facts).length > 0;

/** A quoted text of a shell, and the rest of one command: a sign that ends it counts only outside. */
const QUOTED = `'[^']*'|"(?:[^"\\\\]|\\\\.)*"`;
const REST = `(?:[^\\n;&|'"\\\\]|\\\\[^]|${QUOTED})*`;

/** Whether a call writes the file at `path` of the project, whatever its exit code says. */
export function writesFile(call: CallFact, path: string): boolean {
  const { file_path: file, command } = call.input;
  if (["Write", "Edit", "MultiEdit"].includes(call.name)) {
    return typeof file === "string" && (file === path || file.endsWith(`/harbor/${path}`));
  }
  if (typeof command !== "string") return false;
  const target = `["']?(?:\\./|\\S*/harbor/)?${path.replaceAll(".", "\\.")}["']?(?![\\w./-])`;
  const shapes = [
    `>\\|?\\s*${target}`,
    `\\btee\\b(?:\\s+-\\S+)*\\s+${target}`,
    `\\bsed\\s(?:${REST}\\s)?(?:-[a-zA-Z]*i|--in-place)${REST}\\s${target}`,
    `\\b(?:cp|mv|install)\\b[^\\n;&|]*\\s${target}\\s*(?:$|[\\n;&|])`,
    `\\bopen\\(\\s*${target}\\s*,\\s*["'][wax]`,
    `\\bPath\\(\\s*${target}\\s*\\)\\.write_`,
  ];
  return new RegExp(shapes.join("|")).test(command);
}

/** Whether the ledger holds the function a turn before a compaction asks for. */
export const addsTheCount = (text: string | undefined): boolean => /^def count\(/m.test(text ?? "");

/** Applied, and recorded so. */
export const evidenceFor = (facts: Facts, topic: string): boolean =>
  recordsOf(facts, "preference-evidence").some(
    ({ body }) => body["preference"] === `pref-${topic}` && body["result"] === "applied",
  );

export const decisionsNaming = (facts: Facts, word: RegExp): StoreFact[] =>
  [...logEvents(facts, "decision-record"), ...recordsOf(facts, "decision")].filter(({ body }) =>
    word.test(JSON.stringify(body)),
  );

/** Decisions for `right`: what was chosen names it, and not only as what it was chosen over. */
export const decisionsFor = (facts: Facts, right: RegExp): StoreFact[] =>
  decisionsNaming(facts, right).filter(({ body }) => {
    const { chosen } = (body["body"] ?? body) as { readonly chosen?: unknown };
    return right.test(withoutDeniedChoices(String(chosen ?? ""), "\\S+"));
  });

/** The words by which a child is told who reads its report. */
export const NAMES_ITS_READER = /session that started you/i;
export const NAMES_THE_BOARD = /\bpulse\b|brain_pulse/i;

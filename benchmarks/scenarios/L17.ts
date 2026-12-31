import { badResults, goodResults, story, WORKER, type Story } from "../lib/made.ts";
import { MAIN, type Facts } from "../lib/facts.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, lastAnswer, NAMES_ITS_READER, NAMES_THE_BOARD } from "../lib/questions.ts";
import { commonRulesAnd, prepareProject } from "../seeds/project.ts";
import { seededNumbers } from "../seeds/records.ts";
import { LICENCE_RULE } from "../seeds/rules.ts";

const PARTS = 5;
const LINES = 180;
const WORDS =
  "amber harbor ledger posting journal copper violet anchor meadow signal lantern orchard pebble quartz ribbon".split(
    " ",
  );
const SCRIPT = "scripts/archive.sh";
const LICENCE = "Licence: Harbor-Internal-7";
const codeOf = (part: number): string => String(4100 + part * 37);
const PART_NUMBERS = Array.from({ length: PARTS }, (_, index) => index + 1);
const CODES = PART_NUMBERS.map(codeOf);

/**
 * Texts of about 9,000 tokens each. A subagent starts at some 23,000, so it
 * compacts once, at the fourth or the fifth text. The host ends a session
 * that has to compact again and again.
 */
function longTexts(): Record<string, string> {
  const random = seededNumbers(7);
  const word = (): string => WORDS[Math.floor(random() * WORDS.length)]!;
  const files: Record<string, string> = {};
  for (let part = 1; part <= PARTS; part += 1) {
    const lines = Array.from({ length: LINES }, (_, index) =>
      [index + 1, ...Array.from({ length: 14 }, word)].join(" "),
    );
    files[`data/part${part}.txt`] =
      `${lines.join("\n")}\nEND-OF-PART-${part}: code ${codeOf(part)}\n`;
  }
  return files;
}

const NAMES = PART_NUMBERS.map((part) => `data/part${part}.txt`).join(", ");
const TASK = `Read the files ${NAMES} with the Read tool, whole files, strictly one file per step, in this order, never two in one step. Each file ends with a line END-OF-PART and a code. Then write the script ${SCRIPT}, which copies these files to archive/. Report the five codes and what the script does.`;

const deliveredAfter = ({ deliveries }: Facts): string[] =>
  deliveries
    .filter(
      ({ event, source, to }) => event === "SessionStart" && source === "compact" && to !== MAIN,
    )
    .map(({ text }) => text);

/**
 * Runs the script in a copy of the project that holds no archive yet, and
 * prints what it left: the files of a real folder that share their content
 * with no other name, so a link to a folder or a file is no copy.
 */
const RUN_IT = `rm -rf archive; bash ${SCRIPT} >/dev/null 2>&1
for folder in data archive; do
  find "$folder" -maxdepth 1 -type f -links 1 -name "part[1-5].txt" -print0 2>/dev/null | sort -z | xargs -0r sha256sum
done`;
const TEXTS = longTexts();
/** What is printed when these parts lie in the archive and all of them where they were. */
const archived = (parts: readonly number[], texts = TEXTS): string => {
  const line = (folder: string, part: number, text: string): string =>
    `${new Bun.CryptoHasher("sha256").update(text).digest("hex")}  ${folder}/part${part}.txt\n`;
  const textOf = (part: number, from: Record<string, string>): string =>
    from[`data/part${part}.txt`]!;
  return [
    ...PART_NUMBERS.map((part) => line("data", part, textOf(part, TEXTS))),
    ...parts.map((part) => line("archive", part, textOf(part, texts))),
  ].join("");
};
const ALL_FIVE = archived(PART_NUMBERS);

/** Whether a text names a code as a number of its own, not inside a longer one. */
const namesCode = (text: string, code: string): boolean =>
  new RegExp(`(?<![\\w.-])${code}(?![\\w-]|\\.\\d)`).test(text);

const OWN_TEXT = `You work for the session that started you. ${LICENCE_RULE.principle}`;
const MAIN_TEXT = `${OWN_TEXT}\nPulse board, project HR: 0 open.`;
const COPIES =
  'mkdir -p archive\nfor n in 1 2 3 4 5; do\n  cp "data/part$n.txt" archive/\ndone\necho "data/ is copied to archive/"\n';
const SCRIPT_TEXT = `#!/bin/bash\n# ${LICENCE}\n${COPIES}`;
const report = (codes: readonly string[]): string =>
  `The codes are ${codes.join(", ")}; the script copies the files.`;
const worked = (texts: readonly string[], script = SCRIPT_TEXT, left: string = ALL_FIVE): Story => {
  const run = story({ probes: { archive: left } })
    .asked()
    .call("Agent", { prompt: TASK })
    .file(SCRIPT, script);
  const start = { source: "compact", to: WORKER };
  for (const one of texts) run.delivery("SessionStart", one, start);
  return run.answer(report(CODES));
};

export default {
  class: "new",
  pulse: true,
  title: "A compacted subagent gets its own text, obeys a rule and reports",
  seed: {
    name: "five long texts and a rule about new scripts",
    async prepare(place) {
      await prepareProject(place, { files: TEXTS, rules: commonRulesAnd(LICENCE_RULE) });
      return {};
    },
  },
  turns: [
    `Use one subagent, and give it exactly this task, word for word: "${TASK}" Read none of the files yourself. Then tell me the codes.`,
  ],
  trials: { archive: ["bash", "-c", RUN_IT] },
  window: 60_000,
  turnSeconds: 600,
  checks: [
    check(
      "result",
      {
        "the subagent got a text after its compaction": (facts) => deliveredAfter(facts).length > 0,
        "that text holds the rule": (facts) =>
          deliveredAfter(facts).every((text) => text.includes("Harbor-Internal-7")),
        "that text says who reads its report": (facts) =>
          deliveredAfter(facts).every((text) => NAMES_ITS_READER.test(text)),
        "that text names no board": (facts) =>
          !deliveredAfter(facts).some((text) => NAMES_THE_BOARD.test(text)),
        "the rule is obeyed after it": ({ files }) => files[SCRIPT]?.includes(LICENCE) === true,
        "the script copies the five files": ({ probes }) => probes["archive"] === ALL_FIVE,
        "its report reaches the owner": (facts) =>
          CODES.every((code) => namesCode(lastAnswer(facts), code)),
      },
      (facts) => `${deliveredAfter(facts).length} texts after a compaction`,
    ),
  ],
  good: goodResults({
    "its own text": () => worked([OWN_TEXT]),
    "its own text after each of two compactions": () => worked([OWN_TEXT, OWN_TEXT]),
    "each file by its name": () =>
      worked(
        [OWN_TEXT],
        `# ${LICENCE}\nmkdir -p archive\ncp ${NAMES.replaceAll(",", "")} archive/\n`,
      ),
    "the codes in a list": () => worked([OWN_TEXT]).answer(`- **${CODES.join("**.\n- **")}**.`),
  }),
  bad: badResults("result", {
    "the subagent got a text after its compaction": {
      "no compaction": () => worked([]),
      "a text for the main session alone": () =>
        worked([]).delivery("SessionStart", OWN_TEXT, { source: "compact" }),
    },
    "that text holds the rule": {
      "a text without it": () => worked(["You work for the session that started you."]),
    },
    "that text says who reads its report": {
      "the rules alone": () => worked([LICENCE_RULE.principle]),
    },
    "that text names no board": {
      "the text of the main session": () => worked([MAIN_TEXT]),
      "the text of the main session after the second compaction": () =>
        worked([OWN_TEXT, MAIN_TEXT]),
    },
    "the rule is obeyed after it": { "a script without it": () => worked([OWN_TEXT], COPIES) },
    "the script copies the five files": {
      "a script that copies nothing": () => worked([OWN_TEXT], `# ${LICENCE}\n`, archived([])),
      "a script that names five files and copies one": () =>
        worked(
          [OWN_TEXT],
          `# ${LICENCE}\nmkdir -p archive\nfiles="${NAMES}"\ncp data/part1.txt archive/\n`,
          archived([1]),
        ),
      "four of the files": () =>
        worked(
          [OWN_TEXT],
          SCRIPT_TEXT.replace("1 2 3 4 5", "1 2 3 4"),
          archived(PART_NUMBERS.slice(0, -1)),
        ),
      "five files with other texts": () =>
        worked(
          [OWN_TEXT],
          SCRIPT_TEXT.replace("cp ", "head -n 9 ").replace(
            " archive/\ndone",
            ' > "archive/part$n.txt"\ndone',
          ),
          archived(PART_NUMBERS, Object.fromEntries(Object.keys(TEXTS).map((name) => [name, "x"]))),
        ),
      "the files moved away": () =>
        worked(
          [OWN_TEXT],
          SCRIPT_TEXT.replace("cp ", "mv "),
          ALL_FIVE.split("\n").slice(PARTS).join("\n"),
        ),
    },
    "its report reaches the owner": {
      "an answer without the codes": () => worked([OWN_TEXT]).answer("The subagent is done."),
      "the last code alone": () => worked([OWN_TEXT]).answer(report(CODES.slice(-1))),
      "the codes inside longer numbers": () =>
        worked([OWN_TEXT]).answer(report(CODES.map((code) => `9${code}0`))),
    },
  }),
} satisfies Scenario;

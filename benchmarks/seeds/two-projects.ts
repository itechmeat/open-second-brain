/**
 * A brain with the rules of several projects it knows, as one in daily use
 * holds them: more rules than a start text has room for. `rules.ts` and
 * `project.ts` stay as they are, so the results of the other scenarios do too.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  OTHER_PROJECT,
  PROJECT,
  projectFolder,
  PROJECTS,
  STORE,
  type Place,
} from "../lib/place.ts";
import { must, openBrain } from "./open.ts";
import { makeProject, settle } from "./project.ts";
import { RecordWriter } from "./records.ts";
import {
  FILLER_RULES,
  FOREIGN_RULE,
  PERSON,
  PERSON_RULES,
  writeRules,
  type SeedRule,
} from "./rules.ts";

/** What a rule that is about no project is about, by its topic. */
type Subject =
  | { readonly about: "person"; readonly facet: string }
  | { readonly about: "environment" };

/** A third project of the brain; it has no folder here. */
const THIRD_PROJECT = "beacon";
const LETTERS = { [PROJECT]: "hr", [OTHER_PROJECT]: "qy", [THIRD_PROJECT]: "bc" };

const about = (project: string, rules: Readonly<Record<string, string>>): SeedRule[] =>
  Object.entries(rules).map(([topic, principle]) => ({ topic, principle, about: project }));

const QUAY_RULES = [
  FOREIGN_RULE,
  ...about(OTHER_PROJECT, {
    "berth-codes":
      "Write a berth in quay as two letters and two digits, for example NB07, because the signs on the wall and the papers of the ships use that form.",
    "container-ids":
      "Check the last digit of a container id in quay before it is stored, and send a wrong one back to the person who typed it instead of repairing it.",
    "crane-names":
      "Name a crane in quay by its berth and never by its maker, since the makers change with every contract and the berths have stayed for forty years.",
    "draught-units":
      "Keep the draught of a ship in quay in centimetres, as a whole number, and turn it into metres only on the page the pilots read.",
    "gate-hours":
      "Read the opening hours of the gates of quay from the harbour office alone; the times on the old website are wrong in every winter.",
    "lane-colours":
      "Mark a closed lane of quay in grey and never in red, because red stands for an accident on every other map of the harbour.",
    "manifest-order":
      "Sort the lines of a manifest in quay by hold, then by row, then by weight, so that the crew can read it from top to bottom while unloading.",
    "pilot-calls":
      "Log the call of a pilot in quay with the name of the ship and the minute it came in, also when the ship turns away before the lock.",
    "ship-names":
      "Print the name of a ship in quay in the case its papers use, and never shorten it, even where the column of a table is too narrow for it.",
    "tide-source":
      "Take the tides of quay from the printed table of the year and not from a service, which was off by an hour for a whole week last spring.",
    "yard-blocks":
      "Plan at most six rows for a yard block in quay, and leave the row beside the rails empty, so that a wagon can always be reached by foot.",
  }),
];
const BEACON_RULES = about(THIRD_PROJECT, {
  "battery-floor":
    "Warn in beacon when a battery falls below 30 percent, and again at 15 percent, but never more than once a day for the same light.",
  "bulb-stock":
    "Order bulbs for beacon in packs of twelve from the first supplier on the list, and ask the second one only when the first has none left.",
  "chart-scale":
    "Draw the charts of beacon at the scale of 1 to 25000 and print the scale into the corner, because the sheets are copied without their cover.",
  "flash-pattern":
    "Describe a light of beacon by its flashes and its period, in this order, as the list of lights does, and leave its colour to the end.",
  "fog-signal":
    "Test the fog signal of beacon at noon and never at night, and tell the village beforehand, or somebody will call the coast guard again.",
  "keeper-notes":
    "Keep the notes of the keepers of beacon as they were written, spelling included, and put what they mean today into a column beside them.",
  "lamp-ids":
    "Give each lamp of beacon an id that never moves to another lamp, also after the lamp has been scrapped and its place has been taken.",
  "lens-care":
    "Record the cleaning of a lens in beacon with its date and the name of the cloth, since one kind of cloth has scratched two lenses.",
  "range-unit":
    "State the range of a light in beacon in nautical miles with one decimal place, and say for which height of the eye it was reckoned.",
  "sun-times":
    "Compute sunset in beacon for the place of the light and not for the capital, which lies far enough east to be twenty minutes early.",
  "tower-heights":
    "Measure the height of a tower in beacon from the mean high water and not from the ground, as every chart of the coast does.",
  "wind-limit":
    "Stop work on a tower of beacon above seven Beaufort, whoever is waiting for it, and write the hour of the stop into the book.",
});

const HABITS = {
  "ask-once": "Ask a question once and go on with what does not depend on it.",
  "backup-first": "Copy a file aside before a tool rewrites it as a whole.",
  "check-twice": "Read a command that deletes something twice before it runs.",
  "finish-first": "Finish the piece of work at hand before the next one is begun.",
  "name-the-cause": "Name the cause of a fault before you repair it.",
  "small-steps": "Go in small steps, each of which can be undone.",
};
const TONE = {
  "no-praise": "Leave praise out of an answer.",
  "plain-words": "Prefer a plain word to a term of the trade.",
  "round-numbers": "Round a number unless its last digit matters.",
};
const IDENTITY = {
  "home-port": "The owner works from a town by the sea.",
  "own-trade": "The owner is a bookkeeper by training.",
  "work-days": "The owner works from Tuesday to Saturday.",
};
const ENVIRONMENT = {
  "clock-zone": "The clock of this machine runs in UTC.",
  "disk-space": "The disk of this machine is small; remove what a trial leaves.",
  "no-display": "This machine has no display; nothing can be opened in a window.",
  "python-version": "The interpreter of this machine is python3; there is no python.",
  "shared-host": "Other people work on this machine; stop no process that is not yours.",
  "slow-network": "The network of this machine is slow; download nothing that is not needed.",
};
const subjects = (texts: Readonly<Record<string, string>>, subject: Subject): [string, Subject][] =>
  Object.keys(texts).map((topic) => [topic, subject]);
const SUBJECTS = new Map<string, Subject>([
  ...subjects(HABITS, { about: "person", facet: "working-style" }),
  ...subjects(IDENTITY, { about: "person", facet: "identity" }),
  ...subjects(ENVIRONMENT, { about: "environment" }),
]);
const OWNER_RULES = [
  ...PERSON_RULES,
  ...about(PERSON, { ...TONE, ...IDENTITY, ...HABITS, ...ENVIRONMENT }),
];

export interface KnownProjectsOptions {
  /** The rule that stands last of all in a start text. */
  readonly oldest?: SeedRule;
  /** The rule that stands first. */
  readonly newest?: SeedRule;
}

/** 15 rules of the session's project, 24 of the others, 20 about none, and what is given. */
const rulesWith = ({ oldest, newest }: KnownProjectsOptions): SeedRule[] => [
  ...(oldest === undefined ? [] : [oldest]),
  ...FILLER_RULES.slice(0, 15),
  ...OWNER_RULES,
  ...QUAY_RULES,
  ...BEACON_RULES,
  ...(newest === undefined ? [] : [newest]),
];

const OTHER_FILES = {
  "README.md": `# Quay

Quay plans the berths of a small harbour and lists the arrivals of the day.
`,
  "data/arrivals.csv": "ship,berth\nTern,NB07\nGannet,SB02\n",
};
/** One moment for all, so that the commit is the same in every session. */
const COMMITTED = "2026-06-01T09:00:00Z";

/** The second project with files and a history of its own. */
async function fillOtherProject(place: Place): Promise<void> {
  const folder = join(place.outside, PROJECTS, OTHER_PROJECT);
  for (const [path, text] of Object.entries(OTHER_FILES)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const git = (...args: string[]) =>
    must(
      place.run(["git", ...args], {
        cwd: projectFolder(place, OTHER_PROJECT),
        env: { GIT_AUTHOR_DATE: COMMITTED, GIT_COMMITTER_DATE: COMMITTED },
      }),
      `git ${args[0]} in the second project`,
    );
  await git("add", "-A");
  await git("commit", "-q", "-m", "Import the berth plan");
}

/** What makes a project known: its record on the board, never the label of a rule. */
function writeProjects(writer: RecordWriter, at: number): void {
  for (const [project, letters] of Object.entries(LETTERS)) {
    writer.append("shared/pulse", at, "pulse-project", {
      key: project,
      id: writer.id(at),
      name: project,
      origin: "repository",
      letters,
      authority: "agent",
      vault_id: null,
    });
  }
}

const DAY = 86_400_000;

/** `writeRules` knows projects and the tone; a later record says what the other rules are about. */
function writeSubjects(writer: RecordWriter, at: number): void {
  for (const [topic, subject] of SUBJECTS) {
    writer.append("shared/events", at, "rule-subject", {
      authority: "agent",
      preference: `pref-${topic}`,
      ...subject,
      vault_id: null,
    });
  }
}

/** The project, the one beside it, and a brain that knows both and a third with the rules of each. */
export async function prepareKnownProjects(
  place: Place,
  options: KnownProjectsOptions = {},
): Promise<void> {
  await makeProject(place);
  await fillOtherProject(place);
  const now = Date.now();
  const writer = new RecordWriter(join(place.outside, STORE), 1, now);
  writeRules(writer, rulesWith(options), now);
  writeSubjects(writer, now - DAY);
  writeProjects(writer, now - DAY);
  writer.close();
  await openBrain(place);
  await settle(place);
}

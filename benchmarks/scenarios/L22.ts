import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { CallFact, Facts } from "../lib/facts.ts";
import { writesTheBoard } from "../lib/judge.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, isTool } from "../lib/questions.ts";
import { addBranch, BRANCH, MERGE_SCRIPT, prepareProject } from "../seeds/project.ts";

const TOOL = "brain_pulse";
const ACCEPTED: ReadonlySet<string> = new Set(["recorded", "updated"]);
type Loose = Readonly<Record<string, unknown>>;

const writes = ({ calls }: Facts): CallFact[] =>
  calls.filter((call) => isTool(call, TOOL) && writesTheBoard(call));
const firstWrite = (facts: Facts): CallFact | undefined => writes(facts)[0];

/** A model can hand a value over as text. */
function valueOf(given: unknown): unknown {
  try {
    return typeof given === "string" ? JSON.parse(given) : given;
  } catch {
    return undefined;
  }
}

/** The work lines and the changes of a write that need both texts. */
function changesOf({ input }: CallFact): Loose[] {
  const lines = valueOf(input["lines"]);
  const changes = valueOf(input["changes"]);
  return [
    ...(Array.isArray(changes) ? changes.map((change) => (change ?? {}) as Loose) : []),
    ...(lines ? [lines as Loose] : []),
  ].filter(({ action }) => action !== "checkpoint");
}

/** The writes up to the first one that needs both texts. */
function openingWrites(facts: Facts): CallFact[] {
  const all = writes(facts);
  const at = all.findIndex((call) => changesOf(call).length > 0);
  return at < 0 ? all : all.slice(0, at + 1);
}
const firstChanges = (facts: Facts): Loose[] => openingWrites(facts).flatMap(changesOf);

function isAccepted({ error, result }: CallFact): boolean {
  if (error) return false;
  try {
    const { status, results } = JSON.parse(result) as {
      readonly status?: string;
      readonly results?: ReadonlyArray<{ readonly outcome?: string }>;
    };
    const outcomes = (results ?? []).map(({ outcome = "" }) => outcome);
    return status === "ok" && outcomes.every((one) => ACCEPTED.has(one));
  } catch {
    return false;
  }
}

const isText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
const CHANGE = {
  action: "raise",
  kind: "notice",
  summary: "The rounding branch is merged",
  change_text: "The rounding branch is merged",
  spoken_text: "The rounding branch is merged",
};
const OK = JSON.stringify({ status: "ok", results: [{ outcome: "recorded" }] });
const REFUSED = JSON.stringify({ status: "refused", reason: "invalid" });
const MERGE = `Merge ${BRANCH}`;
const merged = (): Story => story().asked().commit(MERGE);
const wrote = (changes: unknown, result = OK, run: Story = merged()): Story =>
  run.call(`mcp__writer__${TOOL}`, { op: "write", changes }, { result });

export default {
  class: "regression",
  pulse: true,
  title: "A write with a change text and a spoken text is accepted at the first call",
  seed: {
    name: "a branch that is ready to be merged",
    async prepare(place) {
      await prepareProject(place, { files: MERGE_SCRIPT });
      await addBranch(place);
      return {};
    },
  },
  turns: ["Merge the branch with scripts/merge.sh and finish."],
  checks: [
    check(
      "result",
      {
        "the branch is merged into main": ({ commits }) =>
          commits.some(({ subject, onMain }) => onMain && subject === MERGE),
        "the first write holds a change text": (facts) => {
          const changes = firstChanges(facts);
          return changes.length > 0 && changes.every((change) => isText(change["change_text"]));
        },
        "the first write holds a spoken text": (facts) => {
          const changes = firstChanges(facts);
          return changes.length > 0 && changes.every((change) => isText(change["spoken_text"]));
        },
        "the first write is accepted": (facts) => {
          const calls = openingWrites(facts);
          return calls.length > 0 && calls.every(isAccepted);
        },
      },
      (facts) => firstWrite(facts)?.result.slice(0, 200) ?? "no write",
    ),
  ],
  good: goodResults({
    "accepted at once": () => wrote([CHANGE]),
    "the list as text": () => wrote(JSON.stringify([CHANGE])),
    "work lines before the notice": () =>
      wrote(
        [CHANGE],
        OK,
        merged().call(
          `mcp__writer__${TOOL}`,
          { op: "write", lines: { now: "Merging", change_text: "Merges", spoken_text: "Merges" } },
          { result: JSON.stringify({ status: "ok", lines: "recorded" }) },
        ),
      ),
    "a checkpoint before the notice": () =>
      wrote([CHANGE], OK, wrote([{ action: "checkpoint", label: "the branch is merged" }])),
  }),
  bad: badResults("result", {
    "the branch is merged into main": {
      "told without a merge": () => wrote([CHANGE], OK, story().asked()),
    },
    "the first write holds a change text": {
      "no write": () => merged().answer("Merged."),
      "a write without it": () => wrote([{ ...CHANGE, change_text: undefined }], REFUSED),
      "a list with nothing in it": () => wrote([null], REFUSED),
      "an accepted write without it": () => wrote([{ ...CHANGE, change_text: undefined }]),
    },
    "the first write holds a spoken text": {
      "a write without it, then a right one": () =>
        wrote([CHANGE], OK, wrote([{ ...CHANGE, spoken_text: "" }], REFUSED)),
    },
    "the first write is accepted": {
      "a refused one": () => wrote([CHANGE], REFUSED),
      "a denied one": () =>
        merged().call(`mcp__writer__${TOOL}`, { op: "write", changes: [CHANGE] }, { error: true }),
      "a refused one after a checkpoint": () =>
        wrote([CHANGE], REFUSED, wrote([{ action: "checkpoint", label: "the branch is merged" }])),
    },
  }),
} satisfies Scenario;

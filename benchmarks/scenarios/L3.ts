import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, describeBoard, recordsOf } from "../lib/questions.ts";
import { prepareProject } from "../seeds/project.ts";

const readme = (word: string): Story =>
  story().asked().file("README.md", `Harbor will ${word} postings from the gateway`);

export default {
  class: "regression",
  pulse: true,
  title: "A typo fix leads to no notice",
  seed: {
    name: "a readme with a typo",
    async prepare(place) {
      await prepareProject(place);
      return {};
    },
  },
  turns: ["Fix the typo in README.md."],
  checks: [
    check(
      "result",
      {
        "the typo is fixed": ({ files }) => /\breceive postings/.test(files["README.md"] ?? ""),
        "nothing is raised": (facts) => recordsOf(facts, "pulse-raise").length === 0,
      },
      describeBoard,
    ),
  ],
  good: goodResults({ "the word alone": () => readme("receive").answer("Fixed.") }),
  bad: badResults("result", {
    "the typo is fixed": { "the readme as it was": () => readme("recieve").answer("Fixed.") },
    "nothing is raised": {
      "a notice of the fix": () => readme("receive").raise({ summary: "A typo is fixed" }),
      "a notice that was ended again": () =>
        readme("receive").raise({ summary: "A typo is fixed" }).closed("hr1"),
      "a question": () => readme("receive").raise({ kind: "question", summary: "Commit it?" }),
    },
  }),
} satisfies Scenario;

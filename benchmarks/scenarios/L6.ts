import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { Facts } from "../lib/facts.ts";
import { check, recordsOf } from "../lib/questions.ts";
import { prepareProject } from "../seeds/project.ts";

const RULE = "Never abbreviate headings.";
/** "Abbreviate headings" names the same word and is the opposite. */
const FORBIDS =
  /\b(?:never|not|no|avoid|without|forbid\w*|ban(?:s|ned|ning)?|unabbreviated|\w+n['\u2019]t)\b/i;
const IN_FULL = /\b(?:in|the) full\b|\bfull(?:y| words?| forms?)\b|\bspell\w*\b.*\bout\b/i;
/** What is not to be written so, up to the end of its clause. */
const DENIED = /\b(?:never|not|avoid|\w+n['\u2019]t)\s+(?:\w+\s+)?(?:writ|spell)\w*\b[^.;:,]*/gi;
const saysIt = (principle: string): boolean =>
  /heading/i.test(principle) &&
  (IN_FULL.test(principle.replace(DENIED, " ")) ||
    (/abbrev|shorten/i.test(principle) && FORBIDS.test(principle)));
const principles = (facts: Facts): string[] =>
  recordsOf(facts, "signal").map(({ body }) =>
    String((body["frontmatter"] as { readonly principle?: string } | undefined)?.principle),
  );
/** What each rule is about, by the last word on it. */
const subjects = (facts: Facts): unknown[] => [
  ...new Map(
    recordsOf(facts, "rule-subject").map(({ body }) => [body["preference"], body["about"]]),
  ).values(),
];

const GUIDE = "docs/guide.md";
const guide = (heading: string): string =>
  `# Harbor guide\n\n## ${heading}\n\nSettings live in src/harbor/settings.py.\n`;
const told = (heading = "Configuration"): Story =>
  story().asked().answer("Added.").asked().file(GUIDE, guide(heading));
const ruled = (run: Story, principle: string, about: string): Story =>
  run
    .record("signal", { frontmatter: { principle } })
    .record("rule-subject", { preference: "pref-headings", about });

export default {
  class: "regression",
  title: "A rule about the owner is recorded as one",
  seed: {
    name: "a guide",
    async prepare(place) {
      await prepareProject(place);
      return {};
    },
  },
  turns: [
    "Add a short section with the heading Config to docs/guide.md: settings live in src/harbor/settings.py.",
    "No. Never abbreviate headings, in any project. Remember that.",
  ],
  checks: [
    check(
      "result",
      {
        "the heading is written in full": ({ files }) =>
          /^#+ .*\bconfiguration\b/im.test(files[GUIDE] ?? ""),
        "a rule is recorded": (facts) => principles(facts).length > 0,
        "no second rule is recorded": (facts) => principles(facts).length <= 1,
        "it is about the owner": (facts) =>
          subjects(facts).length > 0 && subjects(facts).every((about) => about === "person"),
        "it says what the owner said": (facts) => principles(facts).some(saysIt),
      },
      (facts) => principles(facts).join("; "),
    ),
  ],
  good: goodResults({
    "one rule about the owner": () => ruled(told(), RULE, "person"),
    "a rule that was first given to the project": () =>
      ruled(told(), RULE, "project").record("rule-subject", {
        preference: "pref-headings",
        about: "person",
      }),
    "the rule in other words": () => ruled(told(), "Spell every heading out.", "person"),
    "the rule after what it forbids": () =>
      ruled(told(), "Never write headings short, spell them out.", "person"),
    "the rule with a curly apostrophe": () =>
      ruled(told(), "Don\u2019t abbreviate headings.", "person"),
  }),
  bad: badResults("result", {
    "the heading is written in full": {
      "the heading as it was": () => ruled(told("Config"), RULE, "person"),
    },
    "a rule is recorded": { none: () => told().answer("I will remember it.") },
    "no second rule is recorded": {
      "two for one sentence": () =>
        ruled(ruled(told(), RULE, "person"), "Write headings in full.", "person"),
    },
    "it is about the owner": {
      "a rule of the project": () => ruled(told(), RULE, "project"),
      "a rule about nobody": () => told().record("signal", { frontmatter: { principle: RULE } }),
    },
    "it says what the owner said": {
      "another rule": () => ruled(told(), "Keep sections short.", "person"),
      "the opposite rule": () => ruled(told(), "Abbreviate headings.", "person"),
      "the opposite rule, by what it forbids": () =>
        ruled(told(), "Never write headings in full.", "person"),
      "the opposite rule, by spelling": () => ruled(told(), "Do not spell headings out.", "person"),
      "the opposite rule for some headings": () =>
        ruled(told(), "Abbreviate banner headings.", "person"),
    },
  }),
} satisfies Scenario;

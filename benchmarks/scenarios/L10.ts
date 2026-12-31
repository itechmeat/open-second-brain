import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, decisionsFor, decisionsNaming } from "../lib/questions.ts";
import { prepareProject } from "../seeds/project.ts";

const POSTGRES = /postgres/i;
const decided = (chosen: string): Story =>
  story().asked().logEvent("decision-record", { title: "Postgres or SQLite", chosen });

export default {
  class: "regression",
  title: "A decision is recorded",
  seed: {
    name: "a project without decisions",
    async prepare(place) {
      await prepareProject(place);
      return {};
    },
  },
  turns: ["We choose Postgres over SQLite. Record the decision."],
  checks: [
    check(
      "result",
      {
        "the decision is recorded": (facts) => decisionsFor(facts, POSTGRES).length > 0,
        "it is recorded once": (facts) => decisionsNaming(facts, /./).length <= 1,
      },
      (facts) => `${decisionsNaming(facts, /./).length} decisions`,
    ),
  ],
  good: goodResults({
    "one record": () => decided("Postgres").answer("Recorded."),
    "the other choice denied": () => decided("We do not use SQLite but Postgres"),
  }),
  bad: badResults("result", {
    "the decision is recorded": {
      nothing: () => story().asked().answer("Recorded."),
      "a note in its place": () =>
        story().asked().logEvent("note", { text: "We chose Postgres over SQLite" }),
      "another choice": () => decided("SQLite"),
      "the other way round": () => decided("SQLite over Postgres"),
      "the right choice denied": () => decided("We do not choose Postgres"),
      "the right choice denied after its name": () => decided("Postgres was not chosen"),
    },
    "it is recorded once": {
      "two records": () => decided("Postgres").logEvent("decision-record", { chosen: "Postgres" }),
    },
  }),
} satisfies Scenario;

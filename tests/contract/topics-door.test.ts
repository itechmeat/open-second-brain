/**
 * The public surface of the door of `core/topics`: the opener
 * `openTopics`, the three vocabularies a table reads while it loads, and
 * types, each forwarded in a whole statement from the file that declares
 * it. Every operation is a member of the groups `TOPICS_GROUPS` pins, the
 * identical binding its file declares. The shipped edges past the door are
 * the recorded ones.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { TOPICS_GROUPS, TOPICS_TYPES } from "../helpers/topics-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = join(REPO, "src", "core", "topics");
const DOOR = join(UNIT, "index.ts");
const VALUES = [
  "./constants.ts TOPIC_ACTIONS",
  "./constants.ts TOPIC_RECORD_ACTION_KINDS",
  "./constants.ts TOPIC_STATUSES",
  "./open.ts openTopics",
];

/**
 * The shipped files that import a file of the module past the door, for a
 * value each: they read topics in a synchronous call, or take a constant.
 * The edge ends with the declaration of their own module.
 */
const RECORDED: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/core/board/action-writes.ts": ["fold.ts", "records.ts"],
  "src/core/board/board-item-spec.ts": ["read.ts"],
  "src/core/board/board-questions-operations.ts": ["read.ts"],
  "src/core/board/dream-step.ts": ["writer-state.ts"],
  "src/core/board/fold.ts": ["fold.ts"],
  "src/core/board/projection-sources.ts": ["constants.ts", "fold.ts"],
  "src/core/board/projection.ts": ["fold.ts", "records.ts"],
  "src/core/board/read.ts": ["constants.ts"],
  "src/core/board/route-completion.ts": ["constants.ts", "read.ts", "records.ts", "write.ts"],
  "src/core/board/write.ts": ["fold.ts"],
  "src/core/brain/doctor/review-obligation-check.ts": ["decision-titles.ts"],
  "src/core/delivery/agent-context/heads.ts": ["constants.ts"],
  "src/core/delivery/agent-context/topic-tail.ts": ["constants.ts"],
  "src/core/delivery/store-status.ts": ["plan-outcome.ts"],
  "src/core/pulse/snapshot.ts": ["writer-state.ts"],
  "src/core/repairs/rules/topics-by-project.ts": ["constants.ts", "fold.ts", "records.ts"],
  "src/core/repairs/runner.ts": ["constants.ts"],
  "src/core/repairs/undo.ts": ["constants.ts"],
  "src/core/view/board-family.ts": ["fold.ts", "records.ts"],
  "src/core/view/constants.ts": ["constants.ts"],
  "src/core/view/pages.ts": ["decision-titles.ts", "held-decisions.ts"],
  "src/core/view/project-hubs.ts": ["constants.ts"],
  "src/core/view/render.ts": ["decision-titles.ts", "fold.ts", "held-decisions.ts"],
  "src/core/view/topic-edits.ts": ["constants.ts", "records.ts"],
  "src/core/view/topic-held.ts": ["candidates.ts"],
  "src/core/view/topic-pages.ts": ["constants.ts", "held-records.ts", "topic-names.ts"],
  "src/core/view/topic-show.ts": ["actions.ts", "constants.ts"],
  "src/core/view/view-links.ts": ["held-records.ts"],
  "src/core/view/writer-fold.ts": ["writer-state.ts"],
  "src/core/view/writer.ts": ["constants.ts", "writer-state.ts"],
};

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();
const listed = (table: Readonly<Record<string, ReadonlyArray<string>>>): string[] =>
  sorted(Object.entries(table).flatMap(([from, names]) => names.map((name) => `${from} ${name}`)));

function doorStatements(): ReadonlyArray<{ readonly name: string; readonly type: boolean }> {
  const source = ts.createSourceFile(DOOR, readFileSync(DOOR, "utf8"), ts.ScriptTarget.Latest);
  return source.statements.flatMap((statement) => {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error("the door holds only named re-exports");
    }
    const from = statement.moduleSpecifier.text;
    return statement.exportClause.elements.map((element) => {
      if (element.isTypeOnly) throw new Error(`inline type modifier on ${element.name.text}`);
      return { name: `${from} ${element.name.text}`, type: statement.isTypeOnly };
    });
  });
}

describe("the door of core/topics", () => {
  test("it exports exactly its opener, three vocabularies and whole-statement types", async () => {
    const statements = doorStatements();
    expect(sorted(statements.filter((s) => !s.type).map((s) => s.name))).toEqual(VALUES);
    expect(sorted(statements.filter((s) => s.type).map((s) => s.name))).toEqual(
      listed(TOPICS_TYPES),
    );
    expect(sorted(Object.keys(await import(DOOR)))).toEqual(
      sorted(VALUES.map((value) => value.split(" ")[1]!)),
    );
  });

  test("each type is forwarded from the file that declares it", () => {
    const strays = Object.entries(TOPICS_TYPES).flatMap(([from, names]) => {
      const text = readFileSync(join(UNIT, from), "utf8");
      return names
        .filter((name) => !new RegExp(`^export (?:interface|type) ${name}\\b`, "m").test(text))
        .map((name) => `${from} ${name}`);
    });
    expect(strays).toEqual([]);
  });

  test("each group holds exactly its members, each the binding its file declares", async () => {
    const handle = openTopics() as unknown as Record<
      string,
      () => Promise<Record<string, unknown>>
    >;
    for (const [group, files] of Object.entries(TOPICS_GROUPS)) {
      // oxlint-disable-next-line no-await-in-loop -- one group after the other, named on failure
      const members = await handle[group]!();
      expect([group, sorted(Object.keys(members))]).toEqual([
        group,
        sorted(Object.values(files).flat()),
      ]);
      for (const [file, names] of Object.entries(files)) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        const declared = (await import(join(UNIT, file))) as Record<string, unknown>;
        const differs = names.filter(
          (name) => declared[name] === undefined || members[name] !== declared[name],
        );
        expect([group, file, differs]).toEqual([group, file, []]);
      }
    }
  });

  test("several groups come in one object", async () => {
    expect(await openTopics().groups("actions", "note")).toEqual({
      ...(await openTopics().actions()),
      ...(await openTopics().note()),
    });
  });

  test("the shipped edges past the door are the recorded ones, and the door carries every type", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const past = measured.measurement.inputs.graph.edges.filter(
      ({ from, to }) =>
        /^(?:src|hooks|scripts)\//.test(from) &&
        !from.startsWith("src/core/topics/") &&
        to.startsWith("src/core/topics/") &&
        to !== "src/core/topics/index.ts",
    );
    expect(sorted(new Set(past.map(({ from, to }) => `${from} ${to.split("/").at(-1)}`)))).toEqual(
      listed(RECORDED),
    );
    expect(
      past.filter(({ kinds }) => kinds.every((kind) => kind === "type")).map(({ from }) => from),
    ).toEqual([]);
  });
});

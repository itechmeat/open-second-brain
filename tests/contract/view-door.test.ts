/**
 * The door of `core/view`: its export inventory, name by name, the members
 * of each group with the file that declares each, the load shape of the
 * opener, and the edges shipped files outside the module still hold to its
 * inner files, each with what ends it.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openView } from "../../src/core/view/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/view/index.ts";
const OPEN = "src/core/view/open.ts";

/** Each group, with the file of the module that declares each of its members. */
const GROUPS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  pass: { runViewPass: "./render.ts" },
  auto: {
    autoViewAudit: "./auto-render.ts",
    describeAutoView: "./auto-render.ts",
    runAutoViewPass: "./auto-render.ts",
  },
  dreamStep: { viewDreamPassStep: "./dream-view-step.ts" },
  writer: {
    claimViewWriter: "./writer.ts",
    requestViewWriter: "./writer.ts",
  },
  writerFacts: {
    VIEW_PASS_KIND: "./constants.ts",
    VIEW_RENDER_KIND: "./constants.ts",
    VIEW_WRITER_HERE_COMMAND: "./constants.ts",
    VIEW_WRITER_SILENCE_DAYS: "./constants.ts",
    VIEW_WRITER_SILENCE_MS: "./constants.ts",
  },
  recover: { VIEW_RECOVER_DAYS: "./constants.ts", listReplacedVersions: "./recover.ts" },
  accept: {
    applyLargeEdit: "./accept.ts",
    isLargeEdit: "./accept.ts",
    keptLargeEdit: "./accept.ts",
  },
  pulsePage: {
    pulsePageFile: "./pulse-page.ts",
    pulsePageLocation: "./pulse-page.ts",
    refreshPulsePage: "./pulse-page.ts",
    renderPulsePage: "./pulse-page.ts",
  },
  topicPage: { runTopicShowWithPage: "./topic-show.ts" },
};

/** The types of the door, by the file each is forwarded from. */
const TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./open.ts": [
    "ViewAcceptGroup",
    "ViewAutoGroup",
    "ViewDreamStepGroup",
    "ViewGroupName",
    "ViewGroups",
    "ViewGroupsOf",
    "ViewHandle",
    "ViewPassGroup",
    "ViewPulsePageGroup",
    "ViewRecoverGroup",
    "ViewTopicPageGroup",
    "ViewWriterFactsGroup",
    "ViewWriterGroup",
  ],
  "./auto-render.ts": ["AutoViewResult"],
  "./ports.ts": [
    "ViewBoardOperations",
    "ViewDreamPorts",
    "ViewPassHost",
    "ViewPassSteps",
    "ViewPulseOperations",
    "ViewPulsePageOperations",
    "ViewRuleOperations",
    "ViewTopicOperations",
    "ViewTopicPageOperations",
    "ViewWriterRole",
  ],
  "./render.ts": ["ViewPassReport"],
  "./writer.ts": ["RequestResult"],
};

/**
 * The edges from shipped files to inner files of the module, each with what
 * ends it. A new one fails here and at the gate.
 */
const RECORDED_EDGES: Readonly<Record<string, string>> = {
  "src/cli/store-migration-host.ts -> src/core/view/writer.ts":
    "the store migration module is declared and its host takes operations asynchronously",
  "src/cli/store.ts -> src/core/view/writer.ts":
    "open since 2026-12: `o2b store init` has room for one file and the door needs two",
  "src/core/brain/doctor/view-writer-check.ts -> src/core/view/constants.ts":
    "the doctor module is declared",
  "src/mcp/resources-topic-readers.ts -> src/core/view/topic-show.ts":
    "open since 2026-12: a reader of resources is synchronous",
};

function measurement() {
  const measured = measureTree(REPO);
  if ("errors" in measured) throw new Error(measured.errors.join("\n"));
  return measured.measurement;
}

describe("the door of core/view", () => {
  test("it exports the opener and whole-statement types, each from the file that declares it", async () => {
    const source = ts.createSourceFile(
      DOOR,
      readFileSync(join(REPO, DOOR), "utf8"),
      ts.ScriptTarget.Latest,
    );
    const values: string[] = [];
    const types: Record<string, string[]> = {};
    for (const statement of source.statements) {
      if (
        !ts.isExportDeclaration(statement) ||
        statement.exportClause === undefined ||
        !ts.isNamedExports(statement.exportClause) ||
        statement.moduleSpecifier === undefined ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        throw new Error("a door holds only named re-exports");
      }
      const from = statement.moduleSpecifier.text;
      for (const { name } of statement.exportClause.elements) {
        if (statement.isTypeOnly) (types[from] ??= []).push(name.text);
        else values.push(`${name.text} ${from}`);
      }
    }
    expect(values).toEqual(["openView ./open.ts"]);
    expect(Object.keys(types).toSorted()).toEqual(Object.keys(TYPES).toSorted());
    for (const [from, names] of Object.entries(TYPES)) {
      expect([from, types[from]!.toSorted()]).toEqual([from, [...names]]);
    }
    expect(Object.keys(await import(join(REPO, DOOR)))).toEqual(["openView"]);
  });

  test("each group holds exactly its members, each the binding its file declares", async () => {
    const handle = openView() as unknown as Record<string, () => Promise<Record<string, unknown>>>;
    expect(Object.keys(handle).toSorted()).toEqual([...Object.keys(GROUPS), "groups"].toSorted());
    const loaded = await Promise.all(
      Object.entries(GROUPS).map(async ([group, members]) => ({
        group,
        members,
        held: await handle[group]!(),
        declared: await Promise.all(
          Object.entries(members).map(async ([name, file]) => {
            const from = (await import(join(REPO, "src/core/view", file))) as Record<
              string,
              unknown
            >;
            return [name, from[name]] as const;
          }),
        ),
      })),
    );
    for (const { group, members, held, declared } of loaded) {
      expect([group, Object.keys(held).toSorted()]).toEqual([
        group,
        Object.keys(members).toSorted(),
      ]);
      for (const [name, value] of declared) {
        expect([group, name, held[name] === value]).toEqual([group, name, true]);
      }
    }
  });

  test("several groups are loaded together", async () => {
    const [joint, writer, recover] = await Promise.all([
      openView().groups("writer", "recover"),
      openView().writer(),
      openView().recover(),
    ]);
    expect(joint).toEqual({ ...writer, ...recover });
  });

  test("the static closure of the door is the door and the opener", () => {
    const files = measurement().loads.get(DOOR)?.files;
    expect([...(files ?? [])].toSorted()).toEqual([DOOR, OPEN]);
  });

  test("each group method imports exactly its files, literally, and opening the handle none", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(join(REPO, OPEN));
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(methods.toSorted()).toEqual([...Object.keys(GROUPS), "groups"].toSorted());
    const imports = Object.fromEntries(
      [...importsByMethod].map(([method, files]) => [method, [...files].toSorted()]),
    );
    expect(imports).toEqual(
      Object.fromEntries(
        Object.entries(GROUPS).map(([group, members]) => [
          group,
          [...new Set(Object.values(members))].toSorted(),
        ]),
      ),
    );
  });

  test("the inner edges of shipped files are the recorded ones", () => {
    const run = Bun.spawnSync(
      [process.execPath, "scripts/module-boundaries.ts", "--measure", "--module", "core/view"],
      { cwd: REPO, stdout: "pipe", stderr: "pipe" },
    );
    const lines = run.stdout.toString().split("\n");
    const inner = lines
      .map((line) => line.split(" "))
      .filter(([kind, , to, , use]) => kind === "incoming" && to !== DOOR && use !== "development")
      .map(([, from, to]) => `${from} -> ${to}`);
    expect(inner.toSorted()).toEqual(Object.keys(RECORDED_EDGES).toSorted());
    // Nothing a declaration cannot carry: no host file, no inner file, no shim.
    expect(lines.filter((line) => /^(?:host|inner|shim|later) /u.test(line))).toEqual([]);
    expect(lines).toContain("level declared");
  });
});

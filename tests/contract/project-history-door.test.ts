/**
 * The door of `core/project-history`: it exports the opener
 * `openProjectHistory` and type names only. `MEMBERS` holds the files each
 * group loads and the values it takes of each, every member the identical
 * binding its file declares. Loading the door loads the door and the
 * opener, so a tool that opens one group loads that group alone.
 * `HOLDERS` are the load points that hold the door by their static imports.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openProjectHistory } from "../../src/core/project-history/index.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = "src/core/project-history";
const DOOR = `${UNIT}/index.ts`;
const OPEN = `${UNIT}/open.ts`;

/** The values each group takes, by the file that declares them. */
const MEMBERS: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  repository: {
    "./git/reader.ts": [
      "GIT_PROBE_TIMEOUT_MS",
      "GitUnansweredError",
      "checkoutStateOf",
      "commitsSince",
      "derivedStoreGitState",
      "holdsCommit",
      "readCheckoutState",
      "readGitRepositoryLayout",
      "readGitWorkspaceIdentity",
      "readLocalBranches",
      "readNewestCommitSubjects",
      "readWorkCheckout",
      "uncommittedPaths",
    ],
  },
  history: {
    "./git/decisions.ts": ["mineCommitDecisions"],
    "./git/ingest.ts": ["GitIngestError", "ingestGitHistory"],
    "./git/store.ts": ["listGitCommits", "listGitRepos", "listGitTags"],
  },
  architecture: {
    "./architect/generate.ts": ["generateArchDocs"],
    "./architect/manifests.ts": ["MANIFEST_STATUS"],
  },
  noteHistory: {
    "./note-history.ts": ["decomposeNoteHistory", "decomposeNoteHistoryAwaited"],
  },
  codegraph: {
    "./partner/codegraph.ts": ["CODEGRAPH_CLI", "checkCodegraph", "findCodeProjects"],
    "./partner/codegraph-health.ts": ["GRAPH_HEALTH_CODES", "summarizeGraphHealth"],
    "./partner/codegraph-report.ts": ["buildCodegraphReport"],
    "./partner/codegraph-awaited.ts": ["buildCodegraphReportAwaited", "checkCodegraphAwaited"],
  },
  resume: {
    "./resume/block.ts": ["resumeBlock"],
    "./resume/records.ts": ["digestRecord", "handoffRecord"],
  },
};

/** The type names of the door, by the file each is forwarded from. */
const TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./open.ts": [
    "ProjectHistoryArchitectureGroup",
    "ProjectHistoryCodegraphGroup",
    "ProjectHistoryGroupName",
    "ProjectHistoryGroups",
    "ProjectHistoryGroupsOf",
    "ProjectHistoryHandle",
    "ProjectHistoryHistoryGroup",
    "ProjectHistoryNoteHistoryGroup",
    "ProjectHistoryRepositoryGroup",
    "ProjectHistoryResumeGroup",
  ],
  "./architect/manifests.ts": ["ManifestReading"],
  "./git/reader.ts": [
    "CheckoutState",
    "GitRepositoryLayout",
    "GitUnansweredCode",
    "WorkCheckout",
    "WorkCommit",
  ],
  "./git/store.ts": ["GitCommitFilter", "GitCommitRecord"],
  "./partner/codegraph-report.ts": ["CodegraphReport"],
  "./resume/facts.ts": ["ResumeCheckout", "ResumeEvent", "ResumeFacts", "ResumeRecord"],
};

/** The tool files that reach the project history through the door alone. */
const HANDLERS = ["src/mcp/brain/knowledge-truth-tools.ts", "src/mcp/brain/synthesis-tools.ts"];

/**
 * The load points that hold the door: the host of the task board reads the
 * place of a repository synchronously and opens the group while it loads.
 */
const HOLDERS = [
  "src/cli/brain/verbs/board.ts",
  "src/cli/brain/verbs/dream.ts",
  "src/cli/dream/owner.ts",
  "src/core/install/board-host.ts",
  "src/core/project-history/index.ts",
  "src/core/serving/diagnostic-host.ts",
  "src/mcp/dream-executor.ts",
];

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();

function parsed(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(join(REPO, path), "utf8"), ts.ScriptTarget.Latest);
}

describe("the door of core/project-history", () => {
  test("it exports its opener and the listed types, each from the file that declares it", async () => {
    const values: string[] = [];
    const types: Record<string, string[]> = {};
    for (const statement of parsed(DOOR).statements) {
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
      for (const element of statement.exportClause.elements) {
        if (statement.isTypeOnly) (types[from] ??= []).push(element.name.text);
        else values.push(`${from} ${element.name.text}`);
      }
    }
    expect(values).toEqual(["./open.ts openProjectHistory"]);
    expect(sorted(Object.keys(types))).toEqual(sorted(Object.keys(TYPES)));
    for (const [from, names] of Object.entries(TYPES)) {
      expect([from, sorted(types[from]!)]).toEqual([from, sorted(names)]);
    }
    expect(Object.keys(await import("../../src/core/project-history/index.ts"))).toEqual([
      "openProjectHistory",
    ]);
  });

  test("each group holds exactly its members, each the value its file declares", async () => {
    const handle = openProjectHistory() as unknown as Record<string, () => Promise<object>>;
    expect(sorted(Object.keys(handle))).toEqual(sorted([...Object.keys(MEMBERS), "groups"]));
    const seen: string[] = [];
    for (const [group, files] of Object.entries(MEMBERS)) {
      const members = (await handle[group]!()) as Record<string, unknown>;
      const names = Object.values(files).flat();
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(names)]);
      for (const [file, declared] of Object.entries(files)) {
        const module = (await import(join(REPO, UNIT, file))) as Record<string, unknown>;
        for (const name of declared) {
          expect([name, name in module, members[name] === module[name]]).toEqual([
            name,
            true,
            true,
          ]);
        }
      }
      seen.push(...names);
    }
    // Every member is in one group, so several groups merge without a clash.
    expect(new Set(seen).size).toBe(seen.length);
    const several = await openProjectHistory().groups("noteHistory", "repository");
    expect(sorted(Object.keys(several))).toEqual(
      sorted(
        [MEMBERS["noteHistory"]!, MEMBERS["repository"]!].flatMap((files) =>
          Object.values(files).flat(),
        ),
      ),
    );
  });

  test("loading the door loads the door and the opener, and the listed load points hold it", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const { loads } = measured.measurement;
    const door = loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(sorted(door.files)).toEqual([DOOR, OPEN]);
    const holders = [...loads].filter(([, load]) => [...load.files].includes(DOOR));
    expect(sorted(holders.map(([point]) => point))).toEqual(HOLDERS);
  });

  test("each group method imports exactly its files, literally, and the opener nothing else", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(join(REPO, OPEN));
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(sorted(methods)).toEqual(sorted([...Object.keys(MEMBERS), "groups"]));
    expect(sorted(importsByMethod.keys())).toEqual(sorted(Object.keys(MEMBERS)));
    for (const [method, specifiers] of importsByMethod) {
      expect([method, sorted(specifiers)]).toEqual([method, sorted(Object.keys(MEMBERS[method]!))]);
    }
  });

  test.each(HANDLERS)("%s reaches the project history only through the door", (handler) => {
    const reached = new Set<string>();
    const visit = (node: ts.Node): void => {
      const specifier = ts.isImportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
      if (
        specifier !== undefined &&
        ts.isStringLiteral(specifier) &&
        specifier.text.includes("core/project-history/")
      ) {
        reached.add(specifier.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed(handler));
    expect([...reached]).toEqual(["../../core/project-history/index.ts"]);
  });
});

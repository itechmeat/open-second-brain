/**
 * The public surface and the load shape of the door of `core/dream`: the
 * door exports the opener `openDream` and type names only, each type
 * forwarded in a whole type statement from the file that declares it. Every
 * operation is a member of the groups `DREAM_GROUPS` pins, the identical
 * binding its file declares. The static closure of the door is the door and
 * its opener; the opener imports nothing at load, and each group method
 * imports exactly its own files. No other file of the module loads code on
 * demand, but for the composers and the two executors, which do it before
 * the work they load it for.
 */
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openDream } from "../../src/core/dream/index.ts";
import { measureTree, type Measurement } from "../../scripts/boundaries/measure-save.ts";
import { DREAM_GROUPS, DREAM_TYPES } from "../helpers/dream-groups.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = join(REPO, "src", "core", "dream");
const DOOR = join(UNIT, "index.ts");
const OPEN = join(UNIT, "open.ts");

/** The files that may import on demand, each before the work it loads the code for. */
const LOADS_ON_DEMAND = [
  "open.ts",
  "pass-operations.ts",
  "queue/agent-executor.ts",
  "queue/decision-executor.ts",
];

/**
 * Members two groups or more hold: the server of an agent session, the queue
 * and the executors of a pass take theirs without the files of another group.
 */
const SHARED: Record<string, string[]> = {
  assertDreamOwner: ["owner", "executors"],
  dreamQueueOn: ["queue", "executor"],
  openDreamOwnerStore: ["owner", "executor"],
  readDreamOwner: ["owner", "queue", "executor"],
  readDreamWork: ["queue", "executor"],
};

/**
 * The shipped edges past the door, by the reason each stays: a later change of the
 * importing unit ends it. Tests of the inside read the inside.
 */
const RECORDED: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  "waits for store migration": {
    "src/cli/store-migration-host.ts": ["owner/owner.ts"],
  },
  "undeclared unit": {
    "src/core/board/board-candidates-operation.ts": [
      "owner/owner.ts",
      "queue/queue.ts",
      "queue/records.ts",
    ],
    "src/core/board/board-item-spec.ts": ["owner/owner.ts", "queue/queue.ts", "queue/records.ts"],
    "src/core/board/board-questions-operations.ts": ["queue/queue.ts", "queue/records.ts"],
    "src/core/board/dream-operations.ts": ["queue/operations.ts"],
    "src/core/board/dream-reads.ts": ["queue/queue.ts"],
    "src/core/board/dream-step.ts": ["owner/owner.ts"],
    "src/core/topics/decide-auto.ts": [
      "owner/gate.ts",
      "queue/agent-executor.ts",
      "queue/decision-executor.ts",
      "queue/queue.ts",
    ],
    "src/core/topics/decide-operations.ts": [
      "queue/constants.ts",
      "queue/operations.ts",
      "queue/queue.ts",
      "queue/records.ts",
      "queue/rollup-work.ts",
    ],
    "src/core/topics/decide-produce.ts": [
      "queue/constants.ts",
      "queue/decision-executor.ts",
      "queue/queue.ts",
    ],
    "src/core/topics/planning.ts": ["owner/owner.ts", "queue/queue.ts"],
    "src/core/topics/wording-operation.ts": ["queue/queue.ts", "queue/records.ts"],
  },
  "synchronous check": {
    "src/core/brain/doctor/dream-owner-check.ts": ["owner/constants.ts", "owner/status.ts"],
    "src/core/brain/doctor/dream-queue-check.ts": [
      "queue/agent-config.ts",
      "queue/agent-verified.ts",
      "queue/constants.ts",
      "queue/status-view.ts",
    ],
    "src/core/brain/doctor/dream-replay-check.ts": [
      "replay/behind.ts",
      "replay/pass.ts",
      "replay/plan.ts",
      "replay/transfer.ts",
    ],
    "src/core/brain/doctor/dream-trigger-check.ts": ["trigger/constants.ts", "trigger/status.ts"],
    "src/core/brain/doctor/inbox-archive-check.ts": [
      "dream-scan.ts",
      "replay/behind.ts",
      "replay/records.ts",
    ],
    "src/core/brain/doctor/preference-hygiene.ts": ["dream-plan.ts"],
    "src/core/brain/doctor/repair.ts": ["dream-workrun.ts"],
    "src/core/brain/doctor/run.ts": ["dream-scan.ts", "queue/status-view.ts"],
    "src/core/brain/doctor/store-integrity.ts": ["dream-workrun.ts"],
    "src/core/brain/doctor/store-side-pass.ts": ["queue/status-view.ts"],
  },
  "read at load": {
    "src/core/brain/index.ts": ["dream-gates.ts", "dream-step.ts"],
    "src/core/delivery/digest-brief.ts": ["dream-workrun.ts"],
    "src/core/delivery/inject-governor.ts": ["decay.ts"],
    "src/core/delivery/pin.ts": ["pin.ts"],
  },
  "start path": {
    "hooks/active-inject.ts": ["trigger/check.ts", "trigger/constants.ts"],
    "src/core/maintenance/ensure-current.ts": ["owner/gate.ts"],
    "src/core/upkeep/init-store.ts": ["owner/create.ts"],
  },
  "error table": {
    "src/mcp/tool-error-codes.ts": ["owner/gate.ts", "replay/behind.ts"],
  },
};

/** The recorded D1 lines of shipped files into the module, from the committed baseline. */
function recordedEdges(): string[] {
  const root = join(REPO, "boundaries", "baseline");
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(root, name), "utf8").split("\n"))
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { rule: string; file: string; target?: string })
    .filter(({ rule, file }) => rule === "D1" && !/^(?:tests|scripts)\//.test(file))
    .filter(({ target }) => target?.startsWith("src/core/dream/") === true)
    .map(({ file, target }) => `${file} ${target!.slice("src/core/dream/".length)}`)
    .toSorted();
}

const sorted = (names: Iterable<string>): string[] => [...names].toSorted();
const cap = (name: string): string => name[0]!.toUpperCase() + name.slice(1);
const membersOf = (group: string): string[] => Object.values(DREAM_GROUPS[group]!).flat();

const OPENER_TYPES = [
  "DreamGroupName",
  "DreamGroups",
  "DreamGroupsOf",
  "DreamHandle",
  ...Object.keys(DREAM_GROUPS).map((group) => `Dream${cap(group)}Group`),
];

const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);

interface Forwarded {
  readonly name: string;
  readonly from: string;
  readonly type: boolean;
}

function doorStatements(): Forwarded[] {
  return parse(DOOR).statements.flatMap((statement) => {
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
      return { name: element.name.text, from, type: statement.isTypeOnly };
    });
  });
}

describe("the door of core/dream", () => {
  test("it exports exactly its opener and whole-statement types", async () => {
    const statements = doorStatements();
    expect(statements.filter((s) => !s.type)).toEqual([
      { name: "openDream", from: "./open.ts", type: false },
    ]);
    const types = [
      ...OPENER_TYPES.map((name) => `./open.ts ${name}`),
      ...Object.entries(DREAM_TYPES).flatMap(([from, names]) => names.map((n) => `${from} ${n}`)),
    ];
    expect(sorted(statements.filter((s) => s.type).map((s) => `${s.from} ${s.name}`))).toEqual(
      sorted(types),
    );
    expect(Object.keys(await import(DOOR))).toEqual(["openDream"]);
  });

  test("each type is forwarded from the file that declares it", () => {
    const strays = Object.entries(DREAM_TYPES).flatMap(([from, names]) => {
      const declared = new Set(
        parse(join(UNIT, from)).statements.flatMap((statement) =>
          ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isClassDeclaration(statement)
            ? [statement.name?.text]
            : [],
        ),
      );
      return names.filter((name) => !declared.has(name)).map((name) => `${from} ${name}`);
    });
    expect(strays).toEqual([]);
  });

  test("each group holds exactly its members, each the binding its file declares", async () => {
    const handle = openDream() as unknown as Record<string, () => Promise<Record<string, unknown>>>;
    for (const [group, files] of Object.entries(DREAM_GROUPS)) {
      // oxlint-disable-next-line no-await-in-loop -- one group after the other, named on failure
      const members = await handle[group]!();
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(membersOf(group))]);
      for (const [file, names] of Object.entries(files)) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        const declared = (await import(join(UNIT, file))) as Record<string, unknown>;
        const differs = names.filter(
          (n) => declared[n] === undefined || members[n] !== declared[n],
        );
        expect([group, file, differs]).toEqual([group, file, []]);
      }
    }
  });

  test("a member is in one group, but for those listed as shared", () => {
    const seen = new Map<string, string[]>();
    for (const group of Object.keys(DREAM_GROUPS)) {
      for (const name of membersOf(group)) seen.set(name, [...(seen.get(name) ?? []), group]);
    }
    expect(Object.fromEntries([...seen].filter(([, groups]) => groups.length > 1))).toEqual(SHARED);
  });

  test("several groups come in one object", async () => {
    const both = await openDream().groups("dayStatus", "replayStatus");
    expect(both).toEqual({
      ...(await openDream().dayStatus()),
      ...(await openDream().replayStatus()),
    });
  });
});

describe("the load shape of the dream door", () => {
  let measurement: Measurement;
  beforeAll(() => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    ({ measurement } = measured);
  });

  test("the static closure of the door is the door and its opener", () => {
    const loads = measurement.loads;
    expect(loads.get("src/core/dream/index.ts")?.files.toSorted()).toEqual([
      "src/core/dream/index.ts",
      "src/core/dream/open.ts",
    ]);
  });

  test("the shipped edges past the door are the recorded ones, and the door carries every type", () => {
    const listed = Object.values(RECORDED).flatMap((files) =>
      Object.entries(files).flatMap(([file, targets]) => targets.map((t) => `${file} ${t}`)),
    );
    expect(recordedEdges()).toEqual(sorted(listed));
    // A type loads nothing, so every edge past the door is there for a value.
    const typeOnly = measurement.inputs.graph.edges.filter(
      ({ from, to, kinds }) =>
        to.startsWith("src/core/dream/") &&
        !from.startsWith("src/core/dream/") &&
        to !== "src/core/dream/index.ts" &&
        kinds.every((kind) => kind === "type"),
    );
    expect(typeOnly.map(({ from, to }) => `${from} ${to}`)).toEqual([]);
  });

  test("the opener imports nothing at load, and each group exactly its files", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(OPEN);
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(sorted(methods)).toEqual(sorted([...Object.keys(DREAM_GROUPS), "groups"]));
    expect(
      Object.fromEntries([...importsByMethod].map(([group, files]) => [group, sorted(files)])),
    ).toEqual(
      Object.fromEntries(
        Object.entries(DREAM_GROUPS).map(([group, files]) => [group, sorted(Object.keys(files))]),
      ),
    );
  });

  test("no file loads code on demand but the opener, the composers and the executors", () => {
    const onDemand = new Set<string>();
    const required: string[] = [];
    const files = readdirSync(UNIT, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".ts"));
    for (const file of files) {
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          if (node.expression.kind === ts.SyntaxKind.ImportKeyword) onDemand.add(file);
          if (/^(?:require|createRequire)$/.test(node.expression.getText())) required.push(file);
        }
        ts.forEachChild(node, visit);
      };
      visit(parse(join(UNIT, file)));
    }
    expect(sorted(onDemand)).toEqual(LOADS_ON_DEMAND);
    expect(required).toEqual([]);
  });
});

/** The files of the module a fresh process has loaded once `group` resolved. */
function loadedBy(group: string): string[] {
  const code = [
    'import { plugin } from "bun";',
    "const seen = [];",
    'plugin({ name: "seen", setup(b) { b.onLoad({ filter: /core[\\\\/]dream[\\\\/].*\\.ts$/ }, async (a) => {',
    '  seen.push(a.path); return { loader: "ts", contents: await Bun.file(a.path).text() }; }); } });',
    `const { openDream } = await import(${JSON.stringify(DOOR)});`,
    `await openDream()[${JSON.stringify(group)}]();`,
    "console.log(JSON.stringify(seen));",
  ].join("\n");
  const child = Bun.spawnSync([process.execPath, "-e", code], { cwd: REPO, stdin: "ignore" });
  if (child.exitCode !== 0) throw new Error(child.stderr.toString());
  return (JSON.parse(child.stdout.toString()) as string[]).map((path) =>
    path.slice(UNIT.length + 1).replaceAll("\\", "/"),
  );
}

describe("what a group leaves unloaded in a fresh process", () => {
  test("the look of the day does not load the due step", () => {
    const loaded = loadedBy("dayLook");
    expect(loaded).toContain("trigger/check.ts");
    expect(loaded).not.toContain("trigger/due.ts");
  });

  test("the owner group loads neither the planning, the staging nor the agent executor", () => {
    const loaded = loadedBy("owner");
    expect(loaded).toContain("owner/gate.ts");
    const heavy = ["dream-plan.ts", "dream-stage.ts", "dream.ts", "queue/agent-executor.ts"];
    expect(heavy.filter((file) => loaded.includes(file))).toEqual([]);
  });

  test("the queue group loads neither the rollup work nor an executor nor the owner's status", () => {
    const loaded = loadedBy("queue");
    expect(loaded).toContain("queue/queue.ts");
    const heavy = [
      "owner/status.ts",
      "queue/agent-executor.ts",
      "queue/decision-executor.ts",
      "queue/rollup-work.ts",
    ];
    expect(heavy.filter((file) => loaded.includes(file))).toEqual([]);
  });
});

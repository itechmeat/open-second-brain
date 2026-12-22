/**
 * The door of `core/decision-model`: its one value, the opener, its exact
 * type names, the groups of the handle with the file and binding of each
 * member, the files the door loads and the private helpers it keeps out,
 * checked against a pinned inventory.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openerFacts } from "../helpers/opener-facts.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);
const mkTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
const TSCONFIG = join(REPO, "tsconfig.json");
const DOOR = join(REPO, "src", "core", "decision-model", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const OPERATION_VALUES: ReadonlyArray<string> = [
  "CLOSED_OPERATIONS",
  "THRESHOLD_NAME",
  "isClosedOperation",
  "operationOfUse",
  "useOfOperation",
];
const TOPIC_QUESTION_VALUES: ReadonlyArray<string> = [
  "EVENT_KIND_OPTIONS",
  "EVENT_KIND_QUESTIONS",
  "HEAD_SELECT_QUESTIONS",
  "HUMAN_READABLE_QUESTIONS",
  "MILESTONE_DONE_QUESTIONS",
  "NEIGHBOUR_RELEVANT_QUESTIONS",
  "QUESTION_RESOLVED_QUESTIONS",
  "TOPIC_DECISION_LIMITS",
  "TOPIC_NEW_QUESTIONS",
  "TOPIC_ROUTE_QUESTIONS",
  "TOPIC_SAME_QUESTIONS",
  "TOPIC_USE_QUESTION_VERSION",
];

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./advisory.ts": {
    values: ["advisoryDecisionConfig", "advisoryUseActive", "pageEgressFacts"],
    types: ["AdvisoryDecisionOptions", "PageEgressFacts"],
  },
  "./answerable.ts": {
    values: [
      "DECISION_ANSWERABLE_OFF_WARNING",
      "answerableModeFor",
      "assessDecisionAnswerable",
      "decisionModelSearchEnvelope",
    ],
    types: ["DecisionAnswerableVerdict"],
  },
  "./answers.ts": { values: ["CHOICE_MAX_OPTIONS"], types: [] },
  "./asker.ts": {
    values: ["openDecisionAsker"],
    types: ["DecisionAskReply", "DecisionAskRequest", "DecisionAsker", "DecisionModelContext"],
  },
  "./config-types.ts": {
    values: [],
    types: ["ResolveDecisionSecret", "ResolvedDecisionModelConfig"],
  },
  "./config.ts": {
    values: ["decisionModelModeFor", "decisionThresholdsPathFor", "resolveDecisionModelConfig"],
    types: [],
  },
  "./contract.ts": {
    values: ["DecisionProviderError", "decisionTokenImpactSource", "isDecisionModelUse"],
    types: [
      "DecisionAnswer",
      "DecisionAnswerableSignal",
      "DecisionChoiceQuestion",
      "DecisionDegradeReason",
      "DecisionModelMode",
      "DecisionModelUse",
      "DecisionNoulQuestion",
      "DecisionProvider",
      "DecisionQuestion",
      "DecisionResponse",
    ],
  },
  "./diagnostics.ts": {
    values: [
      "buildDecisionModelCheck",
      "buildDecisionModelReport",
      "decisionModelCheckExitCode",
      "measuredTuning",
      "measuredTuningSummary",
      "renderDecisionModelCheck",
      "renderDecisionModelReport",
      "renderEvalGradeLine",
      "vaultDecisionModelWarnings",
    ],
    types: ["DecisionEvalGradeLine", "DecisionModelUseSummary"],
  },
  "./egress-guard.ts": { values: ["mayShareRecord", "shareableHeadFields"], types: [] },
  "./eval-spec.ts": { values: ["decisionEvalSpecFor"], types: [] },
  "./eval/grade.ts": { values: ["runDecisionModelEval"], types: [] },
  "./pair-verdict.ts": {
    values: ["orderByVerdicts", "runPairVerdicts", "verdictFields", "verdictLine"],
    types: ["AnnotatedItem", "PairVerdict", "VerdictPairInput"],
  },
  "./provider.ts": { values: ["makeDecisionProvider"], types: [] },
  "./questions-skills.ts": {
    values: [
      "SKILLS_FINAL_MIN",
      "SKILLS_NEEDS_ANY_MIN",
      "SKILLS_QUESTIONS",
      "SKILLS_SHORTLIST_MAX",
      "SKILLS_STAGE1_CLIP_CHARS",
      "SKILLS_STAGE2_CLIP_CHARS",
      "SKILLS_STAGE2_MAX_FINALISTS",
      "SKILLS_STAGE2_MIN_REMAINING_MS",
      "SKILLS_TURN_CLIP_CHARS",
    ],
    types: [],
  },
  "./questions-topics.ts": {
    values: [...TOPIC_QUESTION_VALUES, ...OPERATION_VALUES],
    types: ["ClosedOperation", "ClosedUse", "TopicUse"],
  },
  "./questions.ts": {
    values: [
      "BUILTIN_USE_THRESHOLDS",
      "DEDUP_QUESTIONS",
      "EXTRACT_PREFILTER_DROP_BELOW",
      "EXTRACT_PREFILTER_QUESTIONS",
      "LABELS_QUESTIONS",
      "PAIR_VERDICT_LIMITS",
      "PRIMARY_THRESHOLD_NAME",
      "PULSE_ASK_LIMITS",
      "PULSE_ASK_QUESTIONS",
      "RECALL_INJECT_ANY_MIN",
      "RECALL_INJECT_NOTE_MIN",
      "RECALL_INJECT_QUESTIONS",
      "RERANK_QUESTIONS",
      "TENSION_QUESTIONS",
    ],
    types: [],
  },
  "./record.ts": {
    values: ["DECISION_MODEL_EXTRACT_COMMIT_KIND", "listDecisionModelEvalGrades"],
    types: [],
  },
  "./reports/index.ts": { values: [], types: ["ReportReads"] },
  "./reports/labels.ts": { values: ["readLabels"], types: [] },
  "./reports/recall-inject.ts": {
    values: ["RECALL_INJECT_FAULT", "RECALL_INJECT_FAULTS", "isRecallInjectFault"],
    types: ["RecallInjectFault"],
  },
  "./request-floor.ts": { values: ["mayStartRequest"], types: [] },
  "./run.ts": { values: ["runDecision"], types: ["BuiltDecisionState", "DecisionRunResult"] },
  "./state.ts": {
    values: ["buildCandidateState", "clip", "estimateTokens", "mayLeaveMachine"],
    types: ["CandidateStateResult", "StateCandidate"],
  },
  "./thresholds-fit.ts": { values: ["runThresholdFit"], types: [] },
  "./thresholds.ts": {
    values: ["decisionThresholdsPath", "parseThresholdsStore", "writeThresholdEntry"],
    types: [],
  },
  "./use-thresholds.ts": { values: ["appliedThreshold"], types: [] },
};

/** The files of each group, whose values are its members: every value is a member of one of them. */
const GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  config: ["./config.ts"],
  contract: ["./contract.ts"],
  run: ["./request-floor.ts", "./run.ts", "./state.ts"],
  provider: ["./provider.ts"],
  questions: ["./questions.ts"],
  topicQuestions: ["./questions-topics.ts"],
  operations: ["./questions-topics.ts"],
  skillQuestions: ["./questions-skills.ts"],
  advisory: ["./advisory.ts", "./answers.ts"],
  verdicts: ["./pair-verdict.ts"],
  answerable: ["./answerable.ts"],
  asker: ["./asker.ts"],
  egress: ["./egress-guard.ts"],
  records: ["./record.ts"],
  reports: ["./reports/labels.ts", "./reports/recall-inject.ts"],
  diagnostics: ["./diagnostics.ts"],
  evaluation: ["./eval-spec.ts", "./eval/grade.ts"],
  thresholds: ["./thresholds.ts", "./use-thresholds.ts"],
  thresholdFit: ["./thresholds-fit.ts"],
};
/** The two groups that share one file, each with its own part of the values. */
const SHARED_FILE_GROUPS: Readonly<Record<string, ReadonlyArray<string>>> = {
  operations: OPERATION_VALUES,
  topicQuestions: TOPIC_QUESTION_VALUES,
};
const groupValues = (group: string, file: string): ReadonlyArray<string> =>
  SHARED_FILE_GROUPS[group] ?? INVENTORY[file]!.values;
/** The read group that repeats the members the rerank of a search reads, by their file. */
const RERANK_GROUP: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./contract.ts": ["DecisionProviderError"],
  "./questions.ts": ["RERANK_QUESTIONS"],
  "./run.ts": ["runDecision"],
  "./state.ts": ["buildCandidateState", "clip", "mayLeaveMachine"],
};
/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "DecisionModelGroupName",
  "DecisionModelGroups",
  "DecisionModelGroupsOf",
  "DecisionModelHandle",
  ...[...Object.keys(GROUP_FILES), "rerank"].map(
    (group) => `DecisionModel${group[0]!.toUpperCase()}${group.slice(1)}Group`,
  ),
];

const VALUE_COUNT = 90;
const TYPE_COUNT = 33;
const PRIVATE_NAME = "resetThresholdsStoreCache";

const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const inventoryTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));
const expectedValues = ["openDecisionModel"];
const expectedTypes = sorted([...inventoryTypes, ...OPENER_TYPES]);

interface DoorStatements extends Forwarded {
  readonly origin: ReadonlyMap<string, string>;
}

function doorStatements(path: string): DoorStatements {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const types: string[] = [];
  const origin = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error(`${path}: a door holds only named re-exports`);
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly)
        throw new Error(`${path}: inline type modifier on ${element.name.text}`);
      (statement.isTypeOnly ? types : values).push(element.name.text);
      origin.set(element.name.text, statement.moduleSpecifier.text);
    }
  }
  return { values, types, origin };
}

function compilerOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile(TSCONFIG, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config.config, ts.sys, REPO, undefined, TSCONFIG).options;
}

const MISSING_EXPORT = [2305, 2724];
const doorSpecifier = JSON.stringify(DOOR);

function compileCase(source: string): number[] {
  const dir = mkTemp("o2b-dm-door-compile-");
  const file = join(dir, "case.ts");
  writeFileSync(file, `${source}\n`);
  const program = ts.createProgram([file], compilerOptions());
  const sourceFile = program.getSourceFile(file);
  if (sourceFile === undefined) throw new Error(`not compiled: ${file}`);
  return [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ].map((d) => d.code);
}

describe("the door of core/decision-model", () => {
  test("the inventory holds values and types", () => {
    expect([memberValues.length, inventoryTypes.length]).toEqual([VALUE_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its opener and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each type name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    expect(origin.get("openDecisionModel")).toBe("./open.ts");
    for (const name of OPENER_TYPES) {
      expect([name, origin.get(name)]).toEqual([name, "./open.ts"]);
    }
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of forwarded.types) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("the groups hold every value once, each the value its file declares", async () => {
    const handle = openDecisionModel() as unknown as Record<
      string,
      () => Promise<Record<string, unknown>>
    >;
    const declared = async (file: string): Promise<Record<string, unknown>> =>
      (await import(join(REPO, "src", "core", "decision-model", file))) as Record<string, unknown>;
    const wanted: ReadonlyArray<
      readonly [string, Readonly<Record<string, ReadonlyArray<string>>>]
    > = [
      ...Object.entries(GROUP_FILES).map(
        ([group, files]) =>
          [
            group,
            Object.fromEntries(files.map((file) => [file, groupValues(group, file)])),
          ] as const,
      ),
      ["rerank", RERANK_GROUP],
    ];
    expect(sorted(Object.keys(handle))).toEqual(
      sorted([...wanted.map(([group]) => group), "groups"]),
    );
    await Promise.all(
      wanted.map(async ([group, byFile]) => {
        const members = await handle[group]!();
        expect([group, sorted(Object.keys(members))]).toEqual([
          group,
          sorted(Object.values(byFile).flat()),
        ]);
        await Promise.all(
          Object.entries(byFile).map(async ([file, names]) => {
            const module = await declared(file);
            for (const name of names) {
              expect([group, name, members[name] === module[name]]).toEqual([group, name, true]);
            }
          }),
        );
      }),
    );
    expect(
      sorted(
        Object.entries(GROUP_FILES).flatMap(([group, fs]) =>
          fs.flatMap((f) => groupValues(group, f)),
        ),
      ),
    ).toEqual(memberValues);
    const [merged, config, run] = await Promise.all([
      openDecisionModel().groups("config", "run"),
      openDecisionModel().config(),
      openDecisionModel().run(),
    ]);
    expect(merged).toEqual({ ...config, ...run });
  });

  test("each group method imports exactly its files, literally, and the opener nothing else", () => {
    const { importsByMethod, staticValueImports } = openerFacts(
      join(REPO, "src", "core", "decision-model", "open.ts"),
    );
    expect(staticValueImports).toEqual([]);
    expect(
      Object.fromEntries([...importsByMethod].map(([group, files]) => [group, sorted([...files])])),
    ).toEqual({ ...GROUP_FILES, rerank: Object.keys(RERANK_GROUP) });
  });

  test("the static closure of the door is the door and its opener", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const door = measured.measurement.loads.get("src/core/decision-model/index.ts");
    expect(door?.files.toSorted()).toEqual([
      "src/core/decision-model/index.ts",
      "src/core/decision-model/open.ts",
    ]);
  });

  test("the surface rejects an extra export, an inline type modifier and a local statement", () => {
    const dir = mkTemp("o2b-dm-door-synthetic-");
    const door = (name: string, text: string): string => {
      const path = join(dir, `${name}.ts`);
      writeFileSync(path, text);
      return path;
    };
    expect(() =>
      doorStatements(door("inline", 'export { type X } from "./contract.ts";\n')),
    ).toThrow(/inline type modifier/);
    expect(() => doorStatements(door("local", "export const local = 1;\n"))).toThrow(
      /only named re-exports/,
    );
  });

  test("a consumer of a private name fails to type-check, its neighbour passes", () => {
    expect(
      compileCase(
        `import { openDecisionModel } from ${doorSpecifier}; export const use = openDecisionModel;`,
      ),
    ).toEqual([]);
    expect(
      compileCase(
        `import { ${PRIVATE_NAME} } from ${doorSpecifier}; export { ${PRIVATE_NAME} };`,
      ).some((code) => MISSING_EXPORT.includes(code)),
    ).toBe(true);
  });
});

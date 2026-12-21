/**
 * The door of `core/decision-model`: its exact value and type names, the
 * file each name is forwarded from, whole-statement type exports and the
 * private helpers it keeps out, checked against a pinned inventory.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openDecisionAsker } from "../../src/core/decision-model/index.ts";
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
    values: [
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
    ],
    types: ["TopicUse"],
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
  "./topic-operation-vocabulary.ts": {
    values: [
      "CLOSED_OPERATIONS",
      "THRESHOLD_NAME",
      "isClosedOperation",
      "operationOfUse",
      "useOfOperation",
    ],
    types: ["ClosedOperation", "ClosedUse"],
  },
  "./use-thresholds.ts": { values: ["appliedThreshold"], types: [] },
};

const VALUE_COUNT = 90;
const TYPE_COUNT = 33;
const PRIVATE_NAME = "resetThresholdsStoreCache";

const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
const expectedValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const expectedTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));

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
    expect([expectedValues.length, expectedTypes.length]).toEqual([VALUE_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its values and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
    expect(typeof openDecisionAsker).toBe("function");
  });

  test("each name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of [...forwarded.values, ...forwarded.types]) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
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
        `import { openDecisionAsker } from ${doorSpecifier}; export const use = openDecisionAsker;`,
      ),
    ).toEqual([]);
    expect(
      compileCase(
        `import { ${PRIVATE_NAME} } from ${doorSpecifier}; export { ${PRIVATE_NAME} };`,
      ).some((code) => MISSING_EXPORT.includes(code)),
    ).toBe(true);
  });
});

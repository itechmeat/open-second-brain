/**
 * `o2b brain repair`: the content repairs (`src/core/repairs/`).
 *
 *   o2b brain repair status [--json]
 *   o2b brain repair run [--dry-run] [--rule <id>] [--json]
 *   o2b brain repair undo (--run <id> | --rule <id>) [--target <target>] [--dry-run] [--json]
 *   o2b brain repair withdraw <rule> [--json]
 *
 * `status` lists the registered rules with what each declares, the kill
 * switch, the back-offs and the last runs of the journal. `run` runs every
 * rule now (in the foreground, under the worker's lock); `--dry-run`
 * writes no byte and names what a run would do. `undo` is the owner's:
 * it voids what the named repairs wrote and exempts their targets; the
 * pulse gate denies it to an agent's shell. `withdraw` is the owner's too:
 * it ends the store requirement of a rule (`requirements.ts`), which the
 * release then never publishes again; the pulse gate denies it to an
 * agent's shell. `status` also lists the requirements in force, the
 * withdrawn ones and any requirement record the fold ignored. A session
 * start runs the
 * worker by itself (`run --worker`); a person never needs to.
 */

import {
  VIEW_PASS_HOST,
  viewRenderBoard,
  viewRenderPulse,
} from "../../../core/maintenance/pulse-operations.ts";
import { defaultConfigPath, resolveVault } from "../../../core/config.ts";
import { repairsOff } from "../../../core/repairs/kill-switch.ts";
import { readBackoffs, readJournal } from "../../../core/repairs/local-state.ts";
import { REPAIR_RULES } from "../../../core/repairs/registry.ts";
import {
  foldRequirementState,
  readRequirementRecords,
  RequirementRuleError,
  withdrawRequirement,
} from "../../../core/repairs/requirements.ts";
import { runRepairs, type RunReport } from "../../../core/repairs/runner.ts";
import {
  configuredRepairStore,
  REPAIR_WORKER_FLAG,
  runRepairWorker,
} from "../../../core/repairs/start.ts";
import { undoRepairs, UndoSelectionError } from "../../../core/repairs/undo.ts";
import { fail, ok, okJson, parse, resolveBrainAgent, usageError } from "../helpers.ts";
import type { BoardPageStep } from "../../../core/pulse/index.ts";
import type {
  ViewAutoGroup,
  ViewBoardOperations,
  ViewPulseOperations,
  ViewRuleOperations,
  ViewTopicOperations,
} from "../../../core/view/index.ts";
import { collectBetweenSteps } from "../../../core/runtime/collect-garbage.ts";
import { runAutoTransition } from "../../../core/store-migration/auto-transition.ts";

/** What an automatic pass of the human view takes beside the operations of the other modules. */
const VIEW_PORTS = {
  host: VIEW_PASS_HOST,
  steps: { importLateWrites: runAutoTransition, collectGarbage: collectBetweenSteps },
};

const USAGE =
  "usage: o2b brain repair status [--json]\n" +
  "       o2b brain repair run [--dry-run] [--rule <id>] [--json]\n" +
  "       o2b brain repair undo (--run <id> | --rule <id>) [--target <target>] [--dry-run] [--json]\n" +
  "       o2b brain repair withdraw <rule> [--json]";

/**
 * The pages of a repair pass, best effort: an operation this command left
 * out of the pass is named on standard error, and the repairs go on.
 */
function renderPages(
  view: ViewAutoGroup,
  boards: { readonly pulse: ViewPulseOperations; readonly board: ViewBoardOperations },
  rules: ViewRuleOperations,
  topics: ViewTopicOperations,
  configPath: string | undefined,
  boardPage: BoardPageStep | null,
): void {
  try {
    view.runAutoViewPass({
      ...VIEW_PORTS,
      ...boards,
      rules,
      topics,
      trigger: "worker",
      configPath,
      boardPage,
    });
  } catch (err) {
    process.stderr.write(`the human view could not be rendered: ${(err as Error).message}\n`);
  }
}

function printReport(report: RunReport): void {
  ok(`${report.dry ? "dry run" : "run"} ${report.runId}`);
  for (const r of report.results) {
    const parts = [
      `${r.rule}: ${r.status}`,
      `${r.targets.length} target(s)`,
      ...(r.wrote > 0 ? [`${r.wrote} record(s) ${report.dry ? "to write" : "written"}`] : []),
      ...(r.moved > 0
        ? [`${r.moved} file(s) ${report.dry ? "to move aside" : "moved aside"}`]
        : []),
      ...(r.work.length > 0 ? [`${r.work.length} left for agents or the owner`] : []),
      ...(r.error !== undefined ? [`error: ${r.error}`] : []),
    ];
    ok(`  ${parts.join(", ")}`);
    for (const t of r.targets.slice(0, 20)) ok(`    ${t}`);
    if (r.targets.length > 20) ok(`    ... and ${r.targets.length - 20} more`);
  }
}

export async function cmdBrainRepair(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    "dry-run": { type: "boolean" },
    rule: { type: "string" },
    run: { type: "string" },
    target: { type: "string" },
    worker: { type: "boolean" },
    agent: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  const action = positional[0];
  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const json = flags["json"] === true;
  const rule = flags["rule"] as string | undefined;
  if (rule !== undefined && !REPAIR_RULES.some((r) => r.id === rule)) {
    return usageError(`no repair rule ${rule}; o2b brain repair status lists them`);
  }
  switch (action) {
    case "status": {
      const store = configuredRepairStore(config);
      const off = repairsOff(store?.root ?? null);
      const backoffs = store === null ? new Map() : readBackoffs(store.deviceStateDir);
      const journal = store === null ? [] : readJournal(store.deviceStateDir).slice(-20);
      const rules = REPAIR_RULES.map((r) => ({
        id: r.id,
        since: r.since,
        scope: r.scope,
        kind: r.kind,
        cost: r.cost,
        writes: r.writes,
        after: r.after,
        summary: r.summary,
        off: off.all || off.rules.has(r.id),
        ...(backoffs.has(r.id) ? { backoff: backoffs.get(r.id) } : {}),
      }));
      const requirements =
        store === null ? null : foldRequirementState(readRequirementRecords(store.root));
      if (json) {
        okJson({
          store: store !== null,
          off: { all: off.all, rules: [...off.rules] },
          rules,
          journal,
          requirements: requirements?.requirements ?? [],
          withdrawn: [...(requirements?.withdrawn ?? [])].toSorted(),
          ignored: requirements?.ignored ?? [],
        });
        return 0;
      }
      if (store === null) ok("no brain store on this machine: only the rule list is shown");
      for (const r of requirements?.requirements ?? []) {
        ok(`requirement of ${r.rule}: ${r.kinds.join(", ")} need ${r.minVersion} or newer`);
      }
      for (const w of [...(requirements?.withdrawn ?? [])].toSorted()) {
        ok(`requirement of ${w}: withdrawn by the owner`);
      }
      for (const i of requirements?.ignored ?? []) {
        ok(`requirement record ${i.record} ignored: ${i.reason}`);
      }
      for (const r of rules) {
        ok(
          `${r.id} (since ${r.since}, ${r.kind}, ${r.cost})${r.off ? " [off]" : ""}: ${r.summary}`,
        );
      }
      for (const line of journal) {
        ok(
          `  ${line.at} ${line.rule}: ${line.status}, ${line.targets} target(s), ${line.wrote} written`,
        );
      }
      return 0;
    }
    case "run": {
      const dry = flags["dry-run"] === true;
      if (flags["worker"] === true) {
        // The detached worker a session start runs; quiet, never fails.
        // The board page step is loaded before the worker, which renders
        // synchronously; the pass itself loads nothing.
        const boards = { pulse: await viewRenderPulse(), board: await viewRenderBoard() };
        const boardPage = await boards.pulse.boardPage.load(config);
        const rules = await (
          await import("../../../core/rules/index.ts")
        )
          .openRules()
          .personRules();
        const topics = await (
          await import("../../../core/topics/index.ts")
        )
          .openTopics()
          .groups("fold", "pages", "viewWriter");
        const view = await (await import("../../../core/view/index.ts")).openView().auto();
        runRepairWorker({
          configPath: config,
          vault: resolveVault(config),
          render: () => renderPages(view, boards, rules, topics, config, boardPage),
        });
        return 0;
      }
      const store = configuredRepairStore(config);
      if (store === null) return fail("no brain store on this machine");
      if (dry) {
        const report = runRepairs({
          store,
          dryRun: true,
          configPath: config,
          ...(rule !== undefined ? { only: rule } : {}),
        });
        if (json) okJson({ ...report });
        else printReport(report);
        return 0;
      }
      // The board page step is loaded before the worker, which renders
      // synchronously; the pass itself loads nothing.
      const boards = { pulse: await viewRenderPulse(), board: await viewRenderBoard() };
      const boardPage = await boards.pulse.boardPage.load(config);
      const rules = await (await import("../../../core/rules/index.ts")).openRules().personRules();
      const topics = await (
        await import("../../../core/topics/index.ts")
      )
        .openTopics()
        .groups("fold", "pages", "viewWriter");
      const view = await (await import("../../../core/view/index.ts")).openView().auto();
      const worker = runRepairWorker({
        configPath: config,
        vault: resolveVault(config),
        costs: ["instant", "background", "agent"],
        ...(rule !== undefined ? { only: rule } : {}),
        render: () => renderPages(view, boards, rules, topics, config, boardPage),
      });
      if (worker.status !== "ran" || worker.report === undefined) {
        return fail(
          worker.status === "busy"
            ? "a repair pass is running on this machine; try again when it ends"
            : worker.status === "gated"
              ? "a store migration holds this vault; repairs run after it"
              : "no brain store on this machine",
        );
      }
      if (json) okJson({ ...worker.report });
      else printReport(worker.report);
      return worker.report.results.some((r) => r.status === "failed") ? 1 : 0;
    }
    case "undo": {
      const store = configuredRepairStore(config);
      if (store === null) return fail("no brain store on this machine");
      const run = flags["run"] as string | undefined;
      const target = flags["target"] as string | undefined;
      try {
        const report = undoRepairs(
          store,
          {
            ...(run !== undefined ? { run } : {}),
            ...(rule !== undefined ? { rule } : {}),
            ...(target !== undefined ? { target } : {}),
          },
          {
            dryRun: flags["dry-run"] === true,
            agent: resolveBrainAgent(flags, config),
            configPath: config,
          },
        );
        if (json) {
          okJson({ ...report });
          return 0;
        }
        ok(
          `${report.dry ? "would undo" : "undid"} ${report.targets.length} repaired target(s)` +
            (report.targets.length === 0 ? ": nothing matched" : ""),
        );
        for (const t of report.targets)
          ok(`  ${t.rule}: ${t.target} (${t.voids.length} record(s))`);
        return 0;
      } catch (err) {
        if (err instanceof UndoSelectionError) return usageError(`${err.message}\n${USAGE}`);
        throw err;
      }
    }
    case "withdraw": {
      const store = configuredRepairStore(config);
      if (store === null) return fail("no brain store on this machine");
      const name = positional[1];
      if (name === undefined || positional.length > 2) return usageError(USAGE);
      try {
        const wrote = withdrawRequirement(store, name, {
          agent: resolveBrainAgent(flags, config),
          configPath: config,
        });
        if (json) okJson({ rule: name, wrote });
        else
          ok(
            wrote === 0
              ? `the requirement of ${name} was already withdrawn`
              : `withdrew the store requirement of ${name}: every version may write its kinds again`,
          );
        return 0;
      } catch (err) {
        if (err instanceof RequirementRuleError) return usageError(`${err.message}\n${USAGE}`);
        throw err;
      }
    }
    default:
      return usageError(USAGE);
  }
}

export { REPAIR_WORKER_FLAG };

/**
 * Test selection for CI: one plan per run, its envelope, its checks and
 * the execution of one slice.
 *
 *   select    --base <sha> --head <sha> [--force <reason>]... --out <plan.json>
 *   full      --head <sha> --reason <code> [--base <sha>] --out <plan.json>
 *   envelope  --plan <p> --repository <r> --event <e> --run-id <n> --attempt <n> --head <sha> --out <env.json>
 *   verify    --plan <p> --envelope <e> --repository <r> --event <e> --run-id <n> --attempt <n> --head <sha> [--github-output <file>]
 *   files     --plan <p> --platform <linux|windows> --slice <k>
 *   mcp-files --plan <p>
 *   run       --plan <p> --platform <linux|windows> --slice <k> --junit-dir <d> --timings-out <o> [--timings-in <t>] [--budget <n>] -- <bun test args>
 *
 * `select` exits nonzero when no safe plan exists; CI then runs the
 * complete suite. `verify` exits nonzero when the plan or its binding is
 * not exactly what this attempt published.
 */

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

import { buildPlan, fullPlan } from "./test-selection/build.ts";
import {
  checkInventory,
  discoverRunnerFiles,
  gitIn,
  InputError,
  readCheckout,
  trackedInventory,
} from "./test-selection/inputs.ts";
import {
  canonicalEnvelope,
  canonicalPlan,
  envelopeErrors,
  type Envelope,
  parsePlan,
  type Plan,
  type Platform,
  PLAN_SCHEMA,
  PLATFORMS,
  sha256,
} from "./test-selection/plan.ts";
import { commandBudget, runSlice } from "./test-selection/runner.ts";

interface Args {
  readonly command: string;
  readonly values: Map<string, string[]>;
  readonly rest: string[];
}

function parseArgs(argv: ReadonlyArray<string>): Args {
  const [command = "", ...tail] = argv;
  const values = new Map<string, string[]>();
  const split = tail.indexOf("--");
  const own = split >= 0 ? tail.slice(0, split) : tail;
  const rest = split >= 0 ? tail.slice(split + 1) : [];
  for (let i = 0; i < own.length; i += 1) {
    const flag = own[i]!;
    if (!flag.startsWith("--")) throw new Error(`unexpected argument ${flag}`);
    const value = own[i + 1];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    values.set(flag.slice(2), [...(values.get(flag.slice(2)) ?? []), value]);
    i += 1;
  }
  return { command, values, rest };
}

function one(args: Args, name: string): string {
  const list = args.values.get(name);
  if (list === undefined || list.length !== 1)
    throw new Error(`--${name} is required exactly once`);
  return list[0]!;
}

function optional(args: Args, name: string): string | null {
  const list = args.values.get(name);
  if (list === undefined) return null;
  if (list.length !== 1) throw new Error(`--${name} is given twice`);
  return list[0]!;
}

function platformOf(value: string): Platform {
  if (!(PLATFORMS as ReadonlyArray<string>).includes(value))
    throw new Error(`unknown platform ${value}`);
  return value as Platform;
}

function readPlan(path: string): Plan {
  return parsePlan(readFileSync(path, "utf8"));
}

function sliceFiles(plan: Plan, platform: Platform, slice: string): string[] {
  if (plan.mode !== "affected" || plan.slices === null)
    throw new Error(`a ${plan.mode} plan has no slices`);
  const k = Number(slice);
  const slices = plan.slices[platform];
  if (!Number.isInteger(k) || k < 1 || k > slices.length)
    throw new Error(`slice ${slice} is not one of 1..${slices.length}`);
  return slices[k - 1]!;
}

function report(plan: Plan): void {
  const pct = ((plan.selected.length * 100) / plan.inventory.count).toFixed(2);
  process.stderr.write(
    `mode ${plan.mode}; selected ${plan.selected.length} of ${plan.inventory.count} (${pct} %); ` +
      `shared MCP ${plan.mcpShared.files === null ? "all" : plan.mcpShared.files.length}; Python ${plan.python.run}; ` +
      `reasons ${plan.reasons.map((r) => [r.code, r.path].filter(Boolean).join(" ")).join(", ") || "none"}\n`,
  );
}

function main(argv: ReadonlyArray<string>): number {
  const args = parseArgs(argv);
  const root = optional(args, "root") ?? process.cwd();
  switch (args.command) {
    case "select": {
      const { plan } = buildPlan({
        root,
        head: one(args, "head"),
        base: one(args, "base"),
        forced: args.values.get("force") ?? [],
      });
      writeFileSync(one(args, "out"), canonicalPlan(plan));
      report(plan);
      return 0;
    }
    case "full": {
      const head = one(args, "head");
      const base = optional(args, "base");
      const checkout = readCheckout(gitIn(root), head);
      const inventory = trackedInventory(checkout.tree);
      checkInventory(inventory, discoverRunnerFiles(root), checkout.tree);
      const reason = one(args, "reason");
      const plan = fullPlan(
        base === null ? { head, unavailable: reason } : { base, head },
        inventory,
        [reason],
        [{ code: reason }],
      );
      writeFileSync(one(args, "out"), canonicalPlan(plan));
      report(plan);
      return 0;
    }
    case "envelope": {
      const bytes = readFileSync(one(args, "plan"), "utf8");
      parsePlan(bytes);
      const envelope: Envelope = {
        schema: PLAN_SCHEMA,
        plan: sha256(bytes),
        repository: one(args, "repository"),
        event: one(args, "event"),
        runId: one(args, "run-id"),
        attempt: one(args, "attempt"),
        head: one(args, "head"),
      };
      writeFileSync(one(args, "out"), canonicalEnvelope(envelope));
      return 0;
    }
    case "verify": {
      const bytes = readFileSync(one(args, "plan"), "utf8");
      const plan = parsePlan(bytes);
      const expected = {
        repository: one(args, "repository"),
        event: one(args, "event"),
        runId: one(args, "run-id"),
        attempt: one(args, "attempt"),
        head: one(args, "head"),
      };
      const errors = envelopeErrors(
        JSON.parse(readFileSync(one(args, "envelope"), "utf8")),
        bytes,
        expected,
      );
      if (plan.range.head !== expected.head)
        errors.push(`the plan is for ${plan.range.head}, not ${expected.head}`);
      if (errors.length > 0) throw new Error(`the plan binding is invalid: ${errors.join("; ")}`);
      const lines = [
        "verified=true",
        `mode=${plan.mode}`,
        `linux_slices=${plan.slices?.linux.length ?? 0}`,
        `windows_slices=${plan.slices?.windows.length ?? 0}`,
        `python=${plan.python.run}`,
        `mcp_shared=${plan.mcpShared.run}`,
        `macos=${plan.macos.run}`,
        `plan_digest=${sha256(bytes)}`,
      ];
      const output = optional(args, "github-output");
      if (output !== null) appendFileSync(output, `${lines.join("\n")}\n`);
      process.stdout.write(`${lines.join("\n")}\n`);
      report(plan);
      return 0;
    }
    case "files": {
      const plan = readPlan(one(args, "plan"));
      for (const file of sliceFiles(plan, platformOf(one(args, "platform")), one(args, "slice")))
        process.stdout.write(`${file}\n`);
      return 0;
    }
    case "mcp-files": {
      const plan = readPlan(one(args, "plan"));
      if (plan.mode !== "affected" || plan.mcpShared.files === null)
        throw new Error(`a ${plan.mode} plan has no explicit shared MCP files`);
      for (const file of plan.mcpShared.files) process.stdout.write(`${file}\n`);
      return 0;
    }
    case "run": {
      const plan = readPlan(one(args, "plan"));
      const platform = platformOf(one(args, "platform"));
      const files = sliceFiles(plan, platform, one(args, "slice"));
      const budget = optional(args, "budget");
      const result = runSlice({
        files,
        junitDir: one(args, "junit-dir"),
        timingsIn: optional(args, "timings-in"),
        timingsOut: one(args, "timings-out"),
        extra: args.rest,
        budget: budget === null ? commandBudget(process.platform) : Number(budget),
        platform: process.platform,
        bun: process.execPath,
        cwd: root,
      });
      process.stderr.write(
        `ran ${files.length} files in ${result.batches} batch(es); failed batches: ${result.failedBatches.join(", ") || "none"}\n`,
      );
      return result.exitCode;
    }
    default:
      process.stderr.write(
        "usage: test-selection.ts <select|full|envelope|verify|files|mcp-files|run> ...\n",
      );
      return 2;
  }
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    const code = error instanceof InputError ? ` (${error.code})` : "";
    process.stderr.write(`test-selection: ${(error as Error).message}${code}\n`);
    process.exitCode = 1;
  }
}

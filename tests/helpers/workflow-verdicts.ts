/**
 * The verdict table of the required checks (design section 4 of the
 * affected-tests change), written out independently of
 * `.github/scripts/ci-verdict.sh`, and a runner that evaluates the
 * script itself over many input sets in one shell.
 *
 * The cases start from a passing set for each decision and change one
 * input at a time to every value it can take, so every input of the
 * table is shown to matter, as the `expectVerdicts` pattern of
 * `tests/scripts/ci-validate-shards.test.ts` does for every combination.
 */

import { join } from "node:path";

import { runShellCase } from "./shell-case.ts";
import { ROOT } from "./workflow-fixtures.ts";

export type Check = "validate" | "windows" | "full-suite";
export type Inputs = Record<string, string>;

export const RESULTS = ["success", "failure", "cancelled", "skipped"] as const;

const RECOVERY = ["R_LINUX", "R_WINDOWS", "R_PYTHON", "R_MCP", "R_MACOS"];

/** Every variable a check reads, with the values it can hold. */
export function variables(check: Check): Record<string, ReadonlyArray<string>> {
  const results = [...RESULTS];
  const vars: Record<string, ReadonlyArray<string>> = {
    CHANGES: results,
    PLAN: results,
    VERIFIED: ["true", "false", ""],
    MODE: ["none", "affected", "full", ""],
    PY: ["true", "false", ""],
    MCP: ["true", "false", ""],
    MACOS: ["true", "false", ""],
    EXECUTION: results,
    DECISION: ["none", "affected", "full", "fallback", ""],
    FAULT: ["none", "transfer", "test", "skip", "unexpected-run", "cancelled", ""],
    RECOVER: ["true", "false", ""],
    PRIMARY_OK: ["true", "false", ""],
    FORWARDER: results,
    MCP_JOB: results,
    MACOS_JOB: results,
    ...Object.fromEntries(RECOVERY.map((r) => [r, results])),
  };
  if (check !== "windows")
    Object.assign(vars, { STATIC: results, PYTHON_JOB: results, LINUX: results });
  if (check !== "validate") Object.assign(vars, { WINDOWS: results });
  if (check === "full-suite")
    Object.assign(vars, { HERMES: results, VALIDATE: results, WINDOWS_CHECK: results });
  return vars;
}

/** A passing input set for one decision. */
export function passing(
  check: Check,
  decision: "none" | "affected" | "full" | "fallback" | "recovery",
  flags = { py: false, mcp: true, macos: false },
): Inputs {
  const job = (on: boolean) => (on ? "success" : "skipped");
  const verified = decision !== "fallback";
  const mode = decision === "recovery" ? "affected" : decision === "fallback" ? "full" : decision;
  const ran = decision === "full" || decision === "fallback";
  const inputs: Inputs = {
    CHANGES: verified ? "success" : "failure",
    PLAN: "success",
    VERIFIED: String(verified),
    MODE: mode,
    PY: String(ran || (mode === "affected" && flags.py)),
    MCP: String(ran || (mode === "affected" && flags.mcp)),
    MACOS: String(ran || (mode === "affected" && flags.macos)),
    EXECUTION: "success",
    DECISION: decision === "recovery" ? "affected" : decision,
    FAULT: decision === "recovery" ? "transfer" : "none",
    RECOVER: String(decision === "recovery"),
    PRIMARY_OK: String(decision !== "recovery"),
    FORWARDER: "success",
    MCP_JOB: job(ran || (mode === "affected" && flags.mcp)),
    MACOS_JOB: job(ran || (mode === "affected" && flags.macos)),
    STATIC: "success",
    PYTHON_JOB: job(ran || (mode === "affected" && flags.py)),
    LINUX: decision === "recovery" ? "failure" : job(decision !== "none"),
    WINDOWS: job(decision !== "none"),
    HERMES: "success",
    VALIDATE: "success",
    WINDOWS_CHECK: "success",
  };
  for (const r of RECOVERY) inputs[r] = decision === "recovery" ? "success" : "skipped";
  if (!verified) {
    inputs["VERIFIED"] = "false";
    inputs["MODE"] = "full";
  }
  const vars = variables(check);
  return Object.fromEntries(Object.entries(inputs).filter(([k]) => k in vars));
}

/** The table, from the design: whether `check` passes on `inputs`. */
export function expected(check: Check, i: Inputs): boolean {
  const is = (k: string, v: string) => i[k] === v;
  if (!is("FORWARDER", "success")) return false;
  if (check !== "windows" && !is("STATIC", "success")) return false;
  if (
    check === "full-suite" &&
    !["HERMES", "VALIDATE", "WINDOWS_CHECK"].every((k) => is(k, "success"))
  )
    return false;
  if (is("RECOVER", "true")) {
    // Late recovery: a transfer fault and five green recovery jobs.
    return (
      is("EXECUTION", "success") &&
      is("FAULT", "transfer") &&
      RECOVERY.every((r) => is(r, "success"))
    );
  }
  if (!is("EXECUTION", "success") || !is("RECOVER", "false") || !is("PRIMARY_OK", "true"))
    return false;
  if (!RECOVERY.every((r) => is(r, "skipped"))) return false;
  const verified = is("CHANGES", "success") && is("PLAN", "success") && is("VERIFIED", "true");
  const mode = verified
    ? ["none", "affected", "full"].includes(i["MODE"]!)
      ? i["MODE"]!
      : "invalid"
    : "fallback";
  if (i["DECISION"] !== mode) return false;
  const own =
    check === "validate"
      ? ["LINUX", "PYTHON_JOB", "MCP_JOB", "MACOS_JOB"]
      : check === "windows"
        ? ["WINDOWS", "MCP_JOB", "MACOS_JOB"]
        : ["LINUX", "WINDOWS", "PYTHON_JOB", "MCP_JOB", "MACOS_JOB"];
  if (mode === "none") return check !== "full-suite" && own.every((k) => is(k, "skipped"));
  if (mode === "affected") {
    if (check === "full-suite") return false;
    const flagOf: Record<string, string> = { PYTHON_JOB: "PY", MCP_JOB: "MCP", MACOS_JOB: "MACOS" };
    return own.every((k) => {
      if (k === "LINUX" || k === "WINDOWS") return is(k, "success");
      return is(k, is(flagOf[k]!, "true") ? "success" : "skipped");
    });
  }
  if (mode === "full" || mode === "fallback") return own.every((k) => is(k, "success"));
  return false;
}

/** The base sets and every single-input change of them. */
export function cases(check: Check): Inputs[] {
  const vars = variables(check);
  const bases: Inputs[] = [
    passing(check, "none"),
    passing(check, "affected", { py: false, mcp: true, macos: false }),
    passing(check, "affected", { py: true, mcp: false, macos: true }),
    passing(check, "full"),
    passing(check, "fallback"),
    passing(check, "recovery"),
  ];
  const all: Inputs[] = [];
  for (const base of bases) {
    all.push(base);
    for (const [name, values] of Object.entries(vars)) {
      for (const value of values) if (value !== base[name]) all.push({ ...base, [name]: value });
    }
  }
  return all;
}

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The exit of `ci-verdict.sh <check>` on each input set, in one shell. */
export async function verdicts(check: Check, sets: ReadonlyArray<Inputs>): Promise<number[]> {
  const script = join(ROOT, ".github/scripts/ci-verdict.sh");
  const names = Object.keys(variables(check));
  const script_ = [
    `source ${quote(script)}`,
    `while IFS=$'\\x1f' read -r ${names.join(" ")}; do`,
    `  ( export ${names.join(" ")}; verdict ${check} > /dev/null; echo "v=$?" )`,
    "done",
  ].join("\n");
  const input = sets.map((set) => `${names.map((n) => set[n] ?? "").join("\x1f")}\n`).join("");
  const run = await runShellCase(script_, { shell: "bash", timeoutMs: 120_000, input });
  if (run.status !== 0 || run.timedOut) throw new Error(`the verdict shell failed: ${run.stderr}`);
  return run.stdout
    .split("\n")
    .filter((l) => l.startsWith("v="))
    .map((l) => Number(l.slice(2)));
}

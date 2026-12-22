/**
 * The canonical test selection plan: its shape, its bytes and its checks.
 *
 * A plan says which test files one CI run executes. Its bytes depend
 * only on the selection inputs, so Linux and Windows produce identical
 * plans for identical inputs. The run that publishes a plan binds it by
 * digest in a separate envelope (repository, event, run, attempt and
 * checkout), so the plan itself carries no run identity.
 */

import { createHash } from "node:crypto";

/** The version of the plan's shape. */
export const PLAN_SCHEMA = 1;

/**
 * The version of the selection rules. Increment on every rule change, so
 * a recorded plan names the rules that produced it.
 */
export const SELECTOR_VERSION = 2;

/** The largest number of Linux and Windows slices of an affected run. */
export const PLATFORM_SLICES = { linux: 4, windows: 10 } as const;

export type Platform = keyof typeof PLATFORM_SLICES;
export const PLATFORMS: ReadonlyArray<Platform> = ["linux", "windows"];

export type Mode = "none" | "affected" | "full";

/** Why a plan has its mode or an auxiliary population its extent. */
export interface Reason {
  readonly code: string;
  readonly path?: string;
  readonly detail?: string;
}

export type Range =
  | { readonly base: string; readonly head: string }
  | { readonly head: string; readonly unavailable: string };

export interface Plan {
  readonly schema: number;
  readonly selector: number;
  readonly range: Range;
  readonly mode: Mode;
  readonly reasons: ReadonlyArray<Reason>;
  readonly forced: ReadonlyArray<string>;
  readonly inventory: { readonly count: number; readonly digest: string };
  readonly selected: ReadonlyArray<string>;
  readonly slices: { readonly linux: string[][]; readonly windows: string[][] } | null;
  readonly mcpShared: {
    readonly run: boolean;
    readonly files: ReadonlyArray<string> | null;
    readonly reasons: ReadonlyArray<Reason>;
  };
  readonly macos: { readonly run: boolean };
  readonly python: { readonly run: boolean; readonly reasons: ReadonlyArray<Reason> };
}

/** What binds a plan's bytes to one attempt of one run. */
export interface Envelope {
  readonly schema: number;
  readonly plan: string;
  readonly repository: string;
  readonly event: string;
  readonly runId: string;
  readonly attempt: string;
  readonly head: string;
}

const HEX40 = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** Code unit order, the order of every list in a plan. */
export function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function compareReasons(a: Reason, b: Reason): number {
  return (
    compareCodeUnits(a.code, b.code) ||
    compareCodeUnits(a.path ?? "", b.path ?? "") ||
    compareCodeUnits(a.detail ?? "", b.detail ?? "")
  );
}

/** One reason with its keys in canonical order and no absent field. */
function canonicalReason(reason: Reason): Reason {
  return {
    code: reason.code,
    ...(reason.path === undefined ? {} : { path: reason.path }),
    ...(reason.detail === undefined ? {} : { detail: reason.detail }),
  };
}

/** Sorted, deduplicated reasons. */
export function normalizeReasons(reasons: Iterable<Reason>): Reason[] {
  const seen = new Map<string, Reason>();
  for (const reason of reasons) {
    const one = canonicalReason(reason);
    seen.set(JSON.stringify(one), one);
  }
  return [...seen.values()].toSorted(compareReasons);
}

export function sha256(bytes: string | Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** The digest of an inventory: its sorted paths, each ended by a newline. */
export function inventoryDigest(paths: ReadonlyArray<string>): string {
  return sha256(paths.map((path) => `${path}\n`).join(""));
}

/** A plan with every key in canonical order. */
function ordered(plan: Plan): Plan {
  const range: Range =
    "base" in plan.range
      ? { base: plan.range.base, head: plan.range.head }
      : { head: plan.range.head, unavailable: plan.range.unavailable };
  return {
    schema: plan.schema,
    selector: plan.selector,
    range,
    mode: plan.mode,
    reasons: plan.reasons.map(canonicalReason),
    forced: [...plan.forced],
    inventory: { count: plan.inventory.count, digest: plan.inventory.digest },
    selected: [...plan.selected],
    slices:
      plan.slices === null
        ? null
        : {
            linux: plan.slices.linux.map((s) => [...s]),
            windows: plan.slices.windows.map((s) => [...s]),
          },
    mcpShared: {
      run: plan.mcpShared.run,
      files: plan.mcpShared.files === null ? null : [...plan.mcpShared.files],
      reasons: plan.mcpShared.reasons.map(canonicalReason),
    },
    macos: { run: plan.macos.run },
    python: { run: plan.python.run, reasons: plan.python.reasons.map(canonicalReason) },
  };
}

/** The canonical bytes of a plan: compact JSON in canonical key order and one newline. */
export function canonicalPlan(plan: Plan): string {
  return `${JSON.stringify(ordered(plan))}\n`;
}

export function canonicalEnvelope(envelope: Envelope): string {
  const one: Envelope = {
    schema: envelope.schema,
    plan: envelope.plan,
    repository: envelope.repository,
    event: envelope.event,
    runId: envelope.runId,
    attempt: envelope.attempt,
    head: envelope.head,
  };
  return `${JSON.stringify(one)}\n`;
}

function isSortedUnique(list: ReadonlyArray<string>): boolean {
  for (let i = 1; i < list.length; i += 1) {
    if (compareCodeUnits(list[i - 1]!, list[i]!) >= 0) return false;
  }
  return true;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isReasonArray(value: unknown): value is Reason[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Reason).code === "string" &&
        ((item as Reason).path === undefined || typeof (item as Reason).path === "string") &&
        ((item as Reason).detail === undefined || typeof (item as Reason).detail === "string"),
    )
  );
}

/** Every way the slices of one platform can fail to partition `selected` exactly. */
function sliceErrors(
  platform: Platform,
  slices: unknown,
  selected: ReadonlyArray<string>,
): string[] {
  if (!Array.isArray(slices)) return [`${platform} slices are not a list`];
  const errors: string[] = [];
  if (slices.length < 1 || slices.length > PLATFORM_SLICES[platform]) {
    errors.push(`${platform} has ${slices.length} slices, outside 1..${PLATFORM_SLICES[platform]}`);
  }
  const seen = new Set<string>();
  for (const [index, slice] of slices.entries()) {
    if (!isStringArray(slice) || slice.length === 0) {
      errors.push(`${platform} slice ${index + 1} is empty or malformed`);
      continue;
    }
    if (!isSortedUnique(slice))
      errors.push(`${platform} slice ${index + 1} is not sorted and unique`);
    for (const path of slice) {
      if (seen.has(path)) errors.push(`${platform} assigns ${path} twice`);
      seen.add(path);
    }
  }
  const wanted = new Set(selected);
  for (const path of seen)
    if (!wanted.has(path)) errors.push(`${platform} assigns unselected ${path}`);
  for (const path of wanted) if (!seen.has(path)) errors.push(`${platform} leaves out ${path}`);
  return errors;
}

/**
 * Every way `value` fails to be a well-formed plan. An empty list means
 * the plan is well formed; whether it fits a run is checked by the caller
 * against the envelope and the checkout.
 */
export function planErrors(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return ["the plan is not an object"];
  const plan = value as Record<string, unknown>;
  const errors: string[] = [];
  if (plan["schema"] !== PLAN_SCHEMA) errors.push(`unknown schema ${String(plan["schema"])}`);
  if (typeof plan["selector"] !== "number" || !Number.isInteger(plan["selector"])) {
    errors.push("the selector version is missing");
  }
  const range = plan["range"] as Record<string, unknown> | undefined;
  if (
    typeof range !== "object" ||
    range === null ||
    typeof range["head"] !== "string" ||
    !HEX40.test(range["head"])
  ) {
    errors.push("the range has no valid head");
  } else if (
    !(typeof range["base"] === "string" && HEX40.test(range["base"])) &&
    typeof range["unavailable"] !== "string"
  ) {
    errors.push("the range has neither a valid base nor a reason it is unavailable");
  }
  const mode = plan["mode"];
  if (mode !== "none" && mode !== "affected" && mode !== "full")
    errors.push(`unknown mode ${String(mode)}`);
  if (!isReasonArray(plan["reasons"])) errors.push("the reasons are malformed");
  if (!isStringArray(plan["forced"])) errors.push("the forced reasons are malformed");
  const inventory = plan["inventory"] as Record<string, unknown> | undefined;
  if (
    typeof inventory !== "object" ||
    inventory === null ||
    typeof inventory["count"] !== "number" ||
    !Number.isInteger(inventory["count"]) ||
    (inventory["count"] as number) < 1 ||
    typeof inventory["digest"] !== "string" ||
    !DIGEST.test(inventory["digest"])
  ) {
    errors.push("the inventory identity is malformed");
  }
  const selected = plan["selected"];
  if (!isStringArray(selected) || !isSortedUnique(selected)) {
    errors.push("the selected paths are not a sorted unique list");
    return errors;
  }
  const count = typeof inventory?.["count"] === "number" ? (inventory["count"] as number) : -1;
  const forced = isStringArray(plan["forced"]) ? plan["forced"] : [];
  if (mode === "none") {
    if (selected.length !== 0) errors.push("a none plan selects files");
    if (forced.length > 0) errors.push("a forced plan is none");
    if (plan["slices"] !== null) errors.push("a none plan carries slices");
  } else if (mode === "full") {
    if (selected.length !== count) errors.push("a full plan does not select the whole inventory");
    if (plan["slices"] !== null) errors.push("a full plan carries slices");
  } else if (mode === "affected") {
    if (selected.length === 0) errors.push("an affected plan selects nothing");
    if (selected.length >= count) errors.push("an affected plan selects the whole inventory");
    if (forced.length > 0) errors.push("a forced plan is affected");
    const slices = plan["slices"] as Record<string, unknown> | null;
    if (typeof slices !== "object" || slices === null) {
      errors.push("an affected plan has no slices");
    } else {
      for (const platform of PLATFORMS)
        errors.push(...sliceErrors(platform, slices[platform], selected));
    }
  }
  const mcp = plan["mcpShared"] as Record<string, unknown> | undefined;
  if (
    typeof mcp !== "object" ||
    mcp === null ||
    typeof mcp["run"] !== "boolean" ||
    !isReasonArray(mcp["reasons"])
  ) {
    errors.push("the shared MCP assignment is malformed");
  } else if (
    mcp["files"] !== null &&
    (!isStringArray(mcp["files"]) || !isSortedUnique(mcp["files"]))
  ) {
    errors.push("the shared MCP files are not a sorted unique list");
  } else if (mode === "none" && mcp["run"] !== false) {
    errors.push("a none plan runs shared MCP tests");
  } else if (mode === "full" && (mcp["run"] !== true || mcp["files"] !== null)) {
    errors.push("a full plan does not run the whole shared MCP area");
  } else if (mode === "affected") {
    const files = mcp["files"];
    if (!isStringArray(files)) errors.push("an affected plan names no shared MCP files");
    else if (mcp["run"] !== files.length > 0)
      errors.push("the shared MCP run flag disagrees with its files");
    else if (files.some((path) => !path.startsWith("tests/mcp/")))
      errors.push("a shared MCP file lies outside tests/mcp/");
  }
  const macos = plan["macos"] as Record<string, unknown> | undefined;
  if (typeof macos !== "object" || macos === null || typeof macos["run"] !== "boolean") {
    errors.push("the macOS assignment is malformed");
  } else if (mode === "none" && macos["run"] !== false) {
    errors.push("a none plan runs the macOS package test");
  } else if (mode === "full" && macos["run"] !== true) {
    errors.push("a full plan skips the macOS package test");
  } else if (mode === "affected" && macos["run"] !== selected.includes(MACOS_PACKAGE_TEST)) {
    errors.push("the macOS flag disagrees with the selection");
  }
  const python = plan["python"] as Record<string, unknown> | undefined;
  if (
    typeof python !== "object" ||
    python === null ||
    typeof python["run"] !== "boolean" ||
    !isReasonArray(python["reasons"])
  ) {
    errors.push("the Python decision is malformed");
  } else if (mode === "none" && python["run"] !== false) {
    errors.push("a none plan runs the Python suites");
  } else if (mode === "full" && python["run"] !== true) {
    errors.push("a full plan skips the Python suites");
  }
  return errors;
}

/** The package test the macOS job runs for membership. */
export const MACOS_PACKAGE_TEST = "tests/scripts/registry-install.test.ts";

/** Parse plan bytes, or throw naming every defect. */
export function parsePlan(bytes: string): Plan {
  let value: unknown;
  try {
    value = JSON.parse(bytes);
  } catch (error) {
    throw new Error(`the plan is not JSON: ${(error as Error).message}`, { cause: error });
  }
  const errors = planErrors(value);
  if (errors.length > 0) throw new Error(`invalid plan: ${errors.join("; ")}`);
  const plan = value as Plan;
  if (canonicalPlan(plan) !== bytes) throw new Error("the plan bytes are not canonical");
  return plan;
}

/** Every way `value` fails to be an envelope that binds `planBytes` to `expected`. */
export function envelopeErrors(
  value: unknown,
  planBytes: string,
  expected: Omit<Envelope, "schema" | "plan">,
): string[] {
  if (typeof value !== "object" || value === null) return ["the envelope is not an object"];
  const envelope = value as Record<string, unknown>;
  const errors: string[] = [];
  if (envelope["schema"] !== PLAN_SCHEMA) errors.push("unknown envelope schema");
  if (envelope["plan"] !== sha256(planBytes)) errors.push("the plan digest does not match");
  for (const key of ["repository", "event", "runId", "attempt", "head"] as const) {
    if (envelope[key] !== expected[key]) {
      errors.push(`the envelope ${key} ${String(envelope[key])} is not ${expected[key]}`);
    }
  }
  return errors;
}

/**
 * The plan of a paid run: which arms, scenarios and rounds, on which
 * model, within which ceilings. A plan file and the options of the
 * command hold the same fields.
 */
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Host, Model, Named, Parts } from "./parts.ts";
import { select, selectChecks, type Selection } from "./registry.ts";
import { SAMPLES, type Sample } from "./result.ts";
import { defaultWork, insideRepository } from "./work.ts";

export interface Arm {
  readonly name: string;
  /** The folder of the build this arm runs. */
  readonly build: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface Plan {
  /** The folder of raw results, outside version control. */
  readonly work: string;
  readonly model: string;
  /** Ids of scenarios; `<scenario>/<check>` runs one and judges that check alone. Without them, all. */
  readonly scenarios?: readonly string[];
  readonly arms: readonly Arm[];
  readonly rounds: number;
  readonly sample: Sample;
  /** How many sessions run side by side. */
  readonly workers: number;
  /** US dollars for everything the work folder ever counted. */
  readonly runCeiling: number | undefined;
  /** US dollars for one session; the host itself holds it. */
  readonly sessionCeiling: number | undefined;
}

export const MOST_WORKERS = 4;
/** The base build without its memory text: what passes here is no guard of that text. */
const WITHOUT_TEXT = { OPEN_SECOND_BRAIN_PROMPT_MEMORY: "deferred" };

export class Refused extends Error {
  override readonly name = "Refused";
}

type Fields = Readonly<Record<string, unknown>>;

const isText = (value: unknown): boolean => typeof value === "string" && value !== "";
const isAmount = (value: unknown): boolean =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const isCount = (value: unknown, most = Number.MAX_SAFE_INTEGER): boolean =>
  Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= most;

const FIELDS: Readonly<Record<string, (value: unknown) => boolean>> = {
  base: isText,
  candidate: (value) => value === undefined || isText(value),
  control: (value) => value === undefined || typeof value === "boolean",
  model: isText,
  scenarios: (value) =>
    value === undefined || (Array.isArray(value) && value.length > 0 && value.every(isText)),
  rounds: (value) => isCount(value),
  sample: (value) => value === undefined || (SAMPLES as readonly unknown[]).includes(value),
  workers: (value) => value === undefined || isCount(value, MOST_WORKERS),
  work: (value) => value === undefined || isText(value),
  runCeiling: (value) => value === undefined || isAmount(value),
  sessionCeiling: (value) => value === undefined || isAmount(value),
};

/** Reads the fields of a plan, or refuses it with the name of the wrong one. */
export function readPlan(fields: Fields): Plan {
  for (const name of Object.keys(fields)) {
    if (!Object.hasOwn(FIELDS, name)) throw new Refused(`the plan has an unknown field ${name}`);
  }
  for (const [name, holds] of Object.entries(FIELDS)) {
    if (holds(fields[name])) continue;
    throw new Refused(`the plan has ${fields[name] === undefined ? "no" : "a wrong"} ${name}`);
  }
  const plan = fields as {
    readonly base: string;
    readonly candidate?: string;
    readonly control?: boolean;
    readonly model: string;
    readonly scenarios?: readonly string[];
    readonly rounds: number;
    readonly sample?: Sample;
    readonly workers?: number;
    readonly work?: string;
    readonly runCeiling?: number;
    readonly sessionCeiling?: number;
  };
  const base = resolve(plan.base);
  return {
    work: resolve(plan.work ?? defaultWork()),
    model: plan.model,
    ...(plan.scenarios === undefined ? {} : { scenarios: plan.scenarios }),
    arms: [
      { name: "base", build: base, env: {} },
      ...(plan.candidate === undefined
        ? []
        : [{ name: "candidate", build: resolve(plan.candidate), env: {} }]),
      ...(plan.control === true ? [{ name: "control", build: base, env: WITHOUT_TEXT }] : []),
    ],
    rounds: plan.rounds,
    sample: plan.sample ?? "first",
    workers: plan.workers ?? 1,
    runCeiling: plan.runCeiling,
    sessionCeiling: plan.sessionCeiling,
  };
}

const option = (value: number | undefined): value is number => value !== undefined && value > 0;

/** Throws unless a session of `plan` may start here, and returns its ceilings. */
export function permit(
  plan: Plan,
  host: Host,
  env: Readonly<Record<string, string | undefined>>,
  /** The longest a session of the plan may take. */
  seconds: number,
): { readonly run: number; readonly session: number } {
  const { runCeiling: run, sessionCeiling: session } = plan;
  if ((env["CI"] ?? "") !== "") throw new Refused("CI is set: the paid level is started by hand");
  if (!option(run)) throw new Refused("no ceiling for the run: --run-ceiling <usd> is missing");
  if (!option(session)) {
    throw new Refused("no ceiling for one session: --session-ceiling <usd> is missing");
  }
  if (session > run) throw new Refused("--session-ceiling is above --run-ceiling");
  if (insideRepository(plan.work)) {
    throw new Refused("--work lies in the repository; raw results stay outside it");
  }
  for (const { name, build } of plan.arms) {
    if (!existsSync(build) || !statSync(build).isDirectory()) {
      throw new Refused(`the build of the arm ${name} is no folder`);
    }
    const fault = host.refuses?.(build) ?? null;
    if (fault !== null) throw new Refused(`the build of the arm ${name} cannot run: ${fault}`);
  }
  const reason = host.isolation.unavailable() ?? host.unavailable(seconds);
  if (reason !== null) throw new Refused(`no session can be started here: ${reason}`);
  return { run, session };
}

/** Why `build` cannot be run by a host, or `null`. */
export function buildFault(build: string): string | null {
  for (const need of ["hooks/hooks.json", "scripts/o2b", "node_modules"]) {
    if (!existsSync(join(build, need))) return `it has no ${need}`;
  }
  return null;
}

/** One session of a plan, with the checks it is judged by. */
export interface PlannedSession extends Selection {
  readonly arm: Arm;
  readonly round: number;
}

/** Every session of a plan; the arms alternate from one to the next. */
export function sessionsOf(parts: Parts, plan: Plan): PlannedSession[] {
  const selected = selectChecks(parts, plan.scenarios ?? [...parts.scenarios.keys()]);
  return Array.from({ length: plan.rounds }, (_, index) => index + 1).flatMap((round) =>
    selected.flatMap((selection) => plan.arms.map((arm) => ({ ...selection, arm, round }))),
  );
}

export function hostOf(
  parts: Parts,
  plan: Plan,
): { readonly host: Host; readonly model: Named<Model> } {
  const model = select(parts.models, "model", plan.model);
  return { host: select(parts.hosts, "host", model.part.host).part, model };
}

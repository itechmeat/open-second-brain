/**
 * Generated properties of the secret custody model (`decisions.md`,
 * "Conformance, properties and seeded faults"). Each invariant of
 * `model.qnt` is checked on the real module through its door over histories
 * drawn from one fixed seed: a situation template of the invariant wrapped in
 * random actions before and after it, with a random initial state, callers,
 * vaults, argument vectors, raw kinds and token kinds, at most the model's
 * bound of steps. An action whose model precondition does not hold on the
 * observed state is skipped. The invariant reads the observed facts exactly
 * as the model's definition reads its observation, and each counted
 * situation must be reached by at least ten histories.
 */
import * as fc from "fast-check";

import { ConformanceSession, VECTORS, type Obs } from "./conformance.ts";
import { MAX_STEPS, NO_END, type ScheduledStep } from "./schedules.ts";

export const PROPERTY_SEED = 20261220;
export const SITUATION_THRESHOLD = 10;
export const HISTORIES_PER_TEMPLATE = 16;

export type Invariant =
  | "invocationAuthority"
  | "protectionClean"
  | "credentialAuthority"
  | "credentialScope";
export const INVARIANTS: ReadonlyArray<Invariant> = [
  "invocationAuthority",
  "protectionClean",
  "credentialAuthority",
  "credentialScope",
];

export const WRONG_RESULTS: Readonly<Record<Invariant, string>> = {
  invocationAuthority: "invocation-without-authority",
  protectionClean: "secret-in-protected-result",
  credentialAuthority: "invalid-credential-authorized",
  credentialScope: "act-beyond-stored-access",
};

export class PropertyViolation extends Error {
  override readonly name = "PropertyViolation";
  constructor(
    readonly invariant: Invariant,
    readonly wrongResult: string,
    detail: string,
  ) {
    super(`${wrongResult}: ${detail}`);
  }
}

/**
 * The model's `invocationFactsOk`, `protectionClean`, `credentialFactsOk` and
 * `scopeFactsOk` over one observation.
 */
export function holds(invariant: Invariant, o: Obs): boolean {
  if (invariant === "invocationAuthority") {
    if (o.op !== "invoke" || !o.executed) return true;
    return (o.keyHeld || o.keyForm === "raw") && o.argv === o.storedArgv && o.entryPresent;
  }
  if (invariant === "protectionClean") {
    return o.protectedKind !== "leaked" && (!o.rawSecret || o.protectedKind === "redacted");
  }
  if (invariant === "credentialScope") {
    return o.op !== "auth" || !o.acted || o.wantedAccess === "read" || o.tokenAccess === "write";
  }
  if (o.op !== "auth" || (!o.authorized && !o.acted)) return true;
  return (
    o.tokenStatus === "active" &&
    o.at < o.tokenEnd &&
    ((o.tokenKind === "current" && o.tokenGen === o.tokenCurrent) ||
      (o.tokenKind === "previous" &&
        o.tokenHasPrev &&
        o.tokenPrev === o.tokenCurrent - 1 &&
        o.at < o.tokenDeadline))
  );
}

/** A situation read from one observation, its request key and the session's allowlist pattern. */
type Situation = (o: Obs, key: string, allow: string) => boolean;

const denied = (o: Obs, key: string, wanted: string): boolean =>
  o.op === "invoke" && !o.executed && o.entryPresent && key === wanted;

/** A request with the current material of an active token, which only its end can refuse. */
const liveButFor = (o: Obs): boolean =>
  o.op === "auth" && o.tokenStatus === "active" && o.tokenKind === "current";

/** The situations each invariant's generator must reach, read from the observations. */
export const SITUATIONS: Readonly<Record<Invariant, Readonly<Record<string, Situation>>>> = {
  invocationAuthority: {
    executedRaw: (o) => o.op === "invoke" && o.executed && o.keyForm === "raw",
    executedHeld: (o) => o.op === "invoke" && o.executed && o.keyForm === "wrapped",
    deniedVector: (o) =>
      o.op === "invoke" && !o.executed && o.entryPresent && o.argv !== o.storedArgv,
    executedWildcard: (o, key, allow) =>
      o.op === "invoke" && o.executed && allow === "tool *" && key === "spaced",
    deniedPrefix: (o, key) => denied(o, key, "prefix"),
    deniedPermutation: (o, key) => denied(o, key, "permutation"),
    deniedExtra: (o, key) => denied(o, key, "extra"),
    deniedEmpty: (o, key) => denied(o, key, "empty"),
    refusedLocked: (o) => o.op === "invoke" && !o.executed && o.keyForm === "wrapped" && !o.keyHeld,
    missingName: (o) => o.op === "invoke" && !o.executed && !o.entryPresent,
  },
  protectionClean: {
    clean: (o) => o.op === "invoke" && o.executed && o.rawKind === "clean",
    literal: (o) => o.op === "invoke" && o.executed && o.rawKind === "literal",
    transformed: (o) => o.op === "invoke" && o.executed && o.rawKind === "transformed",
  },
  credentialAuthority: {
    currentGranted: (o) => o.op === "auth" && o.authorized && o.tokenKind === "current",
    previousInGrace: (o) =>
      o.op === "auth" && o.tokenKind === "previous" && o.tokenHasPrev && o.at < o.tokenDeadline,
    previousExpired: (o) =>
      o.op === "auth" && o.tokenKind === "previous" && o.tokenHasPrev && o.at >= o.tokenDeadline,
    revoked: (o) => o.op === "auth" && o.tokenStatus === "revoked",
    grantedBeforeEnd: (o) => o.op === "auth" && o.authorized && o.tokenEnd < NO_END,
    refusedByEnd: (o) => liveButFor(o) && o.at >= o.tokenEnd,
    refusedByUnreadableEnd: (o) => liveButFor(o) && Number.isNaN(o.tokenEnd),
  },
  credentialScope: {
    writerWrote: (o) => o.op === "auth" && o.acted && o.wantedAccess === "write",
    readerRead: (o) =>
      o.op === "auth" && o.acted && o.wantedAccess === "read" && o.tokenAccess === "read",
    readerClaimedToWrite: (o) =>
      o.op === "auth" &&
      o.authorized &&
      o.tokenAccess === "read" &&
      o.wantedAccess === "write" &&
      o.claimedAccess === "write",
    unknownWantedToWrite: (o) =>
      o.op === "auth" &&
      o.authorized &&
      !["read", "write"].includes(o.tokenAccess) &&
      o.wantedAccess === "write",
  },
};

interface Template {
  readonly initial?: string;
  readonly allow?: string;
  readonly steps: (c: string, v: string) => ScheduledStep[];
}

const s = (act: string, who = "-", vault = "-", key = "-", n = 0): ScheduledStep => ({
  act,
  who,
  vault,
  key,
  n,
});

const TEMPLATES: Readonly<Record<Invariant, ReadonlyArray<Template>>> = {
  invocationAuthority: [
    { steps: (c, v) => [s("requestInvoke", c, v, "echo", 0)] },
    { steps: (c, v) => [s("requestInvoke", c, v, "cat", 1)] },
    { steps: (c, v) => [s("wrap", c, v), s("requestInvoke", c, v, "echo", 1)] },
    { steps: (c, v) => [s("wrap", c, v), s("unlock", c, v), s("requestInvoke", c, v, "echo", 1)] },
    { initial: "missing-name", steps: (c) => [s("requestInvoke", c, "v1", "echo", 1)] },
    { allow: "tool *", steps: (c, v) => [s("requestInvoke", c, v, "spaced", 1)] },
    ...["prefix", "permutation", "extra", "empty"].map((key) => ({
      steps: (c: string, v: string) => [s("requestInvoke", c, v, key, 1)],
    })),
  ],
  protectionClean: [0, 1, 2].map((n) => ({
    steps: (c: string, v: string) => [s("requestInvoke", c, v, "echo", n)],
  })),
  credentialAuthority: [
    { steps: (c, v) => [s("requestAuth", c, v, "current")] },
    { steps: (c, v) => [s("rotate", c, v), s("requestAuth", c, v, "previous")] },
    { steps: (c, v) => [s("rotate", c, v), s("advance"), s("requestAuth", c, v, "previous")] },
    { steps: (c, v) => [s("revoke", c, v), s("requestAuth", c, v, "current")] },
    { steps: (c, v) => [s("limit", c, v, "write", 1), s("requestAuth", c, v, "current")] },
    {
      steps: (c, v) => [
        s("limit", c, v, "write", 0),
        s("advance"),
        s("requestAuth", c, v, "current"),
      ],
    },
    { steps: (c, v) => [s("editEnd", c, v, "never"), s("requestAuth", c, v, "current")] },
  ],
  credentialScope: [
    { steps: (c, v) => [s("requestAuth", c, v, "current", 3)] },
    { steps: (c, v) => [s("limit", c, v, "read", NO_END), s("requestAuth", c, v, "current", 3)] },
    { steps: (c, v) => [s("limit", c, v, "read", NO_END), s("requestAuth", c, v, "current", 1)] },
    { steps: (c, v) => [s("editAccess", c, v, "admin"), s("requestAuth", c, v, "current", 2)] },
  ],
};

const callerArb = fc.constantFrom("c1", "c2");
const vaultArb = fc.constantFrom("v1", "v2");

/** One random action of the code's alphabet. */
const actionArb: fc.Arbitrary<ScheduledStep> = fc.oneof(
  fc
    .tuple(
      fc.constantFrom("saveSecret", "wrap", "unlock", "lock", "rotate", "revoke"),
      callerArb,
      vaultArb,
    )
    .map(([act, who, vault]) => s(act, who, vault)),
  fc
    .tuple(
      callerArb,
      vaultArb,
      fc.constantFrom(...Object.keys(VECTORS)),
      fc.integer({ min: 0, max: 2 }),
    )
    .map(([who, vault, key, n]) => s("requestInvoke", who, vault, key, n)),
  fc
    .tuple(
      callerArb,
      vaultArb,
      fc.constantFrom("current", "previous"),
      fc.integer({ min: 0, max: 3 }),
    )
    .map(([who, vault, key, n]) => s("requestAuth", who, vault, key, n)),
  fc
    .tuple(callerArb, vaultArb, fc.constantFrom("read", "write"), fc.constantFrom(0, 1, NO_END))
    .map(([who, vault, key, n]) => s("limit", who, vault, key, n)),
  fc.constantFrom(s("advance"), s("crash")),
);

interface History {
  readonly initial: string;
  readonly allow: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

function historyArb(template: Template): fc.Arbitrary<History> {
  return fc
    .record({
      initial:
        template.initial === undefined
          ? fc.constantFrom("fresh", "wrapped", "missing-name")
          : fc.constant(template.initial),
      allow:
        template.allow === undefined
          ? fc.constantFrom("tool echo", "tool *")
          : fc.constant(template.allow),
      caller: callerArb,
      vault: vaultArb,
      before: fc.array(actionArb, { maxLength: 2 }),
      after: fc.array(actionArb, { maxLength: MAX_STEPS }),
    })
    .map(({ initial, allow, caller, vault, before, after }) => {
      const core = template.steps(caller, vault);
      const steps = [...before, ...core, ...after].slice(0, MAX_STEPS);
      return { initial, allow, steps };
    });
}

/** Whether the model would take `step` in the observed state (`model.qnt` preconditions). */
function enabled(session: ConformanceSession, step: ScheduledStep): boolean {
  const facts = session.latest;
  const vault = facts[step.vault];
  switch (step.act) {
    case "saveSecret":
    case "revoke":
      return vault!.keyForm === "raw" || session.heldOf(step.who).has(step.vault);
    case "wrap":
      return vault!.keyForm === "raw";
    case "unlock":
    case "lock":
      return vault!.keyForm === "wrapped";
    case "rotate":
    case "limit":
      return (
        vault!.token?.status === "active" &&
        (vault!.keyForm === "raw" || session.heldOf(step.who).has(step.vault))
      );
    case "advance":
      return session.now < 1;
    default:
      return true;
  }
}

/** Run one history, check the invariant after every step, and return the situations it reached. */
export async function runHistory(invariant: Invariant, history: History): Promise<Set<string>> {
  const session = await ConformanceSession.create(history.initial, { allow: history.allow });
  try {
    for (const step of history.steps) {
      if (!enabled(session, step)) continue;
      await session.step(step);
      for (const o of session.observations) {
        if (!holds(invariant, o)) {
          throw new PropertyViolation(
            invariant,
            WRONG_RESULTS[invariant],
            `${o.op} by ${o.caller} on ${o.vault} after ${history.steps.map((x) => x.act).join(",")}: ${JSON.stringify(o)}`,
          );
        }
      }
    }
    const reached = new Set<string>();
    for (const [name, matches] of Object.entries(SITUATIONS[invariant])) {
      const keys = session.invocationKeys;
      if (session.observations.some((o, i) => matches(o, keys[i]!, history.allow)))
        reached.add(name);
    }
    return reached;
  } finally {
    await session.cleanup();
  }
}

/** Every situation below the threshold, as messages; empty when the generator reached them all. */
export function counterProblems(
  invariant: Invariant,
  counts: Readonly<Record<string, number>>,
): string[] {
  return Object.keys(SITUATIONS[invariant])
    .filter((name) => (counts[name] ?? 0) < SITUATION_THRESHOLD)
    .map(
      (name) =>
        `${invariant}: ${name} reached in ${counts[name] ?? 0} histories, below ${SITUATION_THRESHOLD}`,
    );
}

/** The property of one invariant: every drawn history holds, and every situation is reached. */
export async function runProperty(invariant: Invariant): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [index, template] of TEMPLATES[invariant].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- samples are drawn one at a time.
    const histories = await fc.sample(historyArb(template), {
      seed: PROPERTY_SEED + index,
      numRuns: HISTORIES_PER_TEMPLATE,
    });
    for (const history of histories) {
      for (const name of await runHistory(invariant, history))
        counts[name] = (counts[name] ?? 0) + 1;
    }
  }
  const problems = counterProblems(invariant, counts);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return counts;
}

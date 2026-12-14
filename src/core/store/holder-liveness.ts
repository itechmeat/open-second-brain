/**
 * The liveness rule the migration gate, the automatic migration's worker
 * lock and the process locks share, on top of a process's start identity: a
 * recorded holder (pid, start identity) runs when its pid is alive and its
 * start identity, when both sides can be read, is the recorded one. An
 * identity of which a part could not be read (the boot id some containers
 * hide) cannot be compared with one that is whole, and a holder recorded or
 * read that way is unknown, never dead.
 *
 * This file is storage: it judges what a lock or a gate recorded and never
 * looks at a running process itself. The two looks it needs are explicit
 * inputs, {@link HolderProbes}: the signal probe of `core/runtime/process-alive.ts`
 * and the start identity of `core/runtime/process-identity.ts`, both host
 * code, which each caller supplies.
 *
 * Reading an identity can cost an external query (PowerShell on Windows,
 * `ps` on macOS and the BSDs). Paths that must stay cheap (a session start,
 * the runtime notices) judge a holder with the signal probe alone and leave
 * the exact check to the worker and the manual verb.
 */

/**
 * The two looks at a running process a liveness judgement may take. `alive`
 * is the signal probe of a pid; `identity` reads a start identity within the
 * bound it is given (null when it cannot be read) and is asked only for a
 * live pid whose start identity was recorded.
 */
export interface HolderProbes {
  readonly alive: (pid: number) => boolean;
  readonly identity: (pid: number, timeoutMs: number) => string | null;
}

/**
 * Whether two start identities that are not equal name two processes.
 * They do, unless one of them is incomplete: a Linux identity whose boot
 * id could not be read (`linux::<ticks>`, as `core/runtime/process-identity.ts`
 * writes it) beside one that carries it with the same start ticks. One
 * process reads each form on one machine (a holder in a container that
 * hides the boot id, a waiter outside it), and there the missing part
 * alone may explain the difference. The start ticks still tell two
 * processes apart, so two that differ name two processes in any boot; only
 * equal ticks beside a boot id one side lacks cannot be compared.
 */
export function identitiesNameTwoProcesses(recorded: string, current: string): boolean {
  const before = /^linux:([^:]*):(\d+)$/.exec(recorded);
  const now = /^linux:([^:]*):(\d+)$/.exec(current);
  if (before === null || now === null) return true;
  return before[2] !== now[2] || (before[1] !== "" && now[1] !== "");
}

/** What a liveness check of a recorded holder found. */
export type HolderLiveness =
  /** The pid is gone, or now belongs to another process (its start identity differs). */
  | "dead"
  /** The pid is alive and its start identity is the recorded one. */
  | "alive"
  /**
   * The pid is alive, but the two cannot be told apart: no identity was
   * recorded, none can be read now, or one of the two is incomplete
   * (`identitiesNameTwoProcesses`).
   */
  | "unknown";

/** How long the identity query of a liveness check may take. */
const QUERY_TIMEOUT_MS = 15_000;

/**
 * The liveness rule from the two identities of a live pid, for a caller
 * that reads the current one itself within a deadline of its own (the
 * pulse's count of outdated servers): the holder is `alive` when the
 * identity read now is the recorded one, `dead` when the two name two
 * processes, and `unknown` when one is missing or the two cannot be
 * compared. Never dead on an identity a part of which could not be read.
 */
export function holderLivenessOf(
  started: string | null | undefined,
  current: string | null,
): HolderLiveness {
  if (started === undefined || started === null || current === null) return "unknown";
  if (current === started) return "alive";
  return identitiesNameTwoProcesses(started, current) ? "dead" : "unknown";
}

/**
 * The liveness rule the migration gate and the automatic migration's
 * worker lock share: a recorded holder (pid, start identity) runs when
 * its pid is alive and its start identity, when both sides can be read,
 * is the recorded one; one that differs is another process only where the
 * two identities can be compared ({@link holderLivenessOf}). The identity
 * is read only for a live pid, so a dead holder costs one signal probe.
 * `probes.identity` reads a start identity within the bound it is given,
 * for a caller with a deadline of its own.
 */
export function holderLiveness(
  pid: number,
  started: string | null | undefined,
  probes: HolderProbes,
): HolderLiveness {
  if (!probes.alive(pid)) return "dead";
  if (started === undefined || started === null) return "unknown";
  return holderLivenessOf(started, probes.identity(pid, QUERY_TIMEOUT_MS));
}

/** How a gate's holder is judged: the pid alone (a start), or its start identity too. */
export type HolderJudge = "cheap" | "exact";

/**
 * The one judgement of a gate's holder (the migration gate, by every reader
 * of it: the runs, the start, the write refusal). `exact` is
 * {@link holderLiveness}; `cheap` is the signal probe alone, for the paths
 * that must not run an identity query, where a live pid can only be
 * `unknown`.
 */
export function gateHolderLiveness(
  gate: { readonly pid: number; readonly started?: string | null },
  judge: HolderJudge,
  probes: HolderProbes,
): HolderLiveness {
  if (judge === "cheap") return probes.alive(gate.pid) ? "unknown" : "dead";
  return holderLiveness(gate.pid, gate.started, probes);
}

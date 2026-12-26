/**
 * What the change command's dispatcher takes from the process it runs in:
 * types alone. The command line fills them (`o2b brain pulse trigger`).
 */

import type { MachineCommand } from "../paths/index.ts";

/** One run of the command. */
export interface PulseCommandRun {
  /** The exit status, `null` when it was stopped or did not start. */
  readonly status: number | null;
  readonly signal: string | null;
  /** Stopped at its time limit. */
  readonly timedOut: boolean;
  /** Why it could not start, `null` otherwise. */
  readonly error: string | null;
  /** Captured output past the limit of a stream was dropped. */
  readonly truncated: boolean;
  /** Captured output (`trigger test` only; "" otherwise). */
  readonly stdout: string;
  readonly stderr: string;
  /** The log line of a stop at the time limit that failed or timed out; `null` otherwise. */
  readonly stopFailure: string | null;
}

/** What one run of the command is asked for. */
export interface PulseCommandRequest {
  readonly command: MachineCommand;
  /** The document handed over on standard input. */
  readonly input: string;
  readonly timeoutMs: number;
  /** How long after a stop at the limit the run settles at the latest. */
  readonly settleMs: number;
  /** The bytes kept of each output stream; `null` drops the output. */
  readonly captureLimit: number | null;
  /** Hears the command's pid once it runs. */
  readonly onSpawn?: (pid: number) => void;
  /** Hears that the run is over. */
  readonly onEnd?: () => void;
}

/** The host operations of a dispatcher and of `trigger test`. */
export interface PulseDispatcherHost {
  /** The pid of this process. */
  readonly pid: number;
  /** Whether a process exists, by the signal probe. */
  readonly alive: (pid: number) => boolean;
  /** The start identity of a process, `null` when it cannot be read. */
  readonly startIdentity: (pid: number) => string | null;
  /** Whether the process recorded with this start identity runs. */
  readonly liveness: (pid: number, started: string | null) => "dead" | "alive" | "unknown";
  /** Hear the stop signals of this process; the answer stops listening. */
  readonly onStop: (handler: (signal: "SIGTERM" | "SIGINT") => void) => () => void;
  /** Run the command once through the platform shell. */
  readonly runCommand: (request: PulseCommandRequest) => Promise<PulseCommandRun>;
  /** Stop a command with what it started; the log line of a stop that failed, else `null`. */
  readonly stopCommandTree: (pid: number) => string | null;
}

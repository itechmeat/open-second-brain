/**
 * `o2b store clock restore`: set this device's saved clock again when its
 * file is damaged. Writes are refused until then, and the refusal and the
 * doctor name this command. The work lives in
 * `core/store/clock-restore.ts`; this file parses flags and renders. The
 * store is only inspected and the device id is read without minting.
 *
 * Exit codes: 0 for an answer (`restored`, or `valid` when the clock reads
 * and was left as it is), 1 for a refusal (`no-store`, `partition-lost`,
 * `store-open-error`, `store-unreadable`, `store-root-in-vault`, `config`,
 * `no-device`, `incomplete-store`, `clock-unreadable`, `clock-busy`,
 * `clock-out-of-range`), 2 for a broken
 * argv. Under `--json` every refusal and usage error is a
 * `{ ok: false, reason, error }` answer on stdout.
 */

import { ConfigReadError } from "../core/paths/index.ts";
import { readDeviceId } from "../core/config.ts";
import {
  ClockRestoreIncompleteError,
  restoreClock,
  type ClockRestoreResult,
} from "../core/store/clock-restore.ts";
import { clockFilePath } from "../core/store/clock-store.ts";
import {
  HeldPartitionLostError,
  inspectStore,
  NoStoreError,
  StoreOpenError,
} from "../core/store/store-open.ts";
import {
  deviceStateDirFor,
  resolveConfiguredStoreRoot,
  StoreRootInsideVaultError,
} from "../core/store/store-paths.ts";
import { formatHlc } from "../core/store-engine/index.ts";
import { CliError, parseFlags } from "./argparse.ts";
import { sortedReplacer } from "./helpers.ts";

const EXIT = Object.freeze({ ok: 0, refused: 1, usage: 2 } as const);

/** What the records on this machine cannot tell, said with every restored clock. */
const LIMITS =
  "Not covered: a record of this device that is on no shard here (a partition this machine does " +
  "not hold, a lost shard, a quarantined line), and a stamp taken over from another device whose " +
  "record is no longer here or was left out. If such a record comes back, a new one may order before it.";

/** A refusal of this verb itself, with its JSON reason. */
class ClockVerbRefusal extends Error {
  constructor(
    readonly reason:
      | "no-device"
      | "store-unreadable"
      | "clock-unreadable"
      | "clock-busy"
      | "clock-out-of-range",
    message: string,
  ) {
    super(message);
    this.name = "ClockVerbRefusal";
  }
}

/** `usageText` is the verb's usage line, which `o2b store` prints too. */
export function cmdStoreClock(argv: ReadonlyArray<string>, usageText: string): number {
  const verb = argv[0];
  if (verb === "-h" || verb === "--help") {
    process.stdout.write(`${usageText}\n`);
    return EXIT.ok;
  }
  if (verb === "restore") return cmdRestore(argv.slice(1), usageText);
  return usage(
    argv,
    verb === undefined ? "missing store clock verb" : `unknown store clock verb: ${verb}`,
    usageText,
  );
}

function cmdRestore(argv: ReadonlyArray<string>, usageText: string): number {
  let flags: Record<string, unknown>;
  try {
    const parsed = parseFlags(argv, {
      force: { type: "boolean" },
      config: { type: "string" },
      json: { type: "boolean" },
    });
    if (parsed.positional.length > 0) {
      return usage(argv, `unexpected argument: ${parsed.positional[0]}`, usageText);
    }
    flags = parsed.flags;
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    return usage(argv, err.message, usageText);
  }
  const json = flags["json"] === true;
  try {
    const { path, result } = restoreHere(
      flags["config"] as string | undefined,
      flags["force"] === true,
    );
    process.stdout.write(json ? renderJson(path, result) : renderText(path, result));
    return EXIT.ok;
  } catch (err) {
    if (!isRefusal(err)) throw err;
    return refuse(err, json);
  }
}

/** The code of a system call's error; Node's own `ERR_` codes are programming errors and answer none. */
function filesystemCode(err: unknown): string | null {
  const code = (err as NodeJS.ErrnoException).code;
  return typeof code === "string" && !code.startsWith("ERR_") ? code : null;
}

/** The store at `root`, or `null`; a file of it that cannot be read is a refusal. */
function inspectedStore(root: string): ReturnType<typeof inspectStore> {
  try {
    return inspectStore(root);
  } catch (err) {
    if (err instanceof StoreOpenError || filesystemCode(err) === null) throw err;
    throw new ClockVerbRefusal(
      "store-unreadable",
      `the brain store at ${root} cannot be read (${(err as Error).message}). Make it readable ` +
        "for this account, then run the command again",
    );
  }
}

function restoreHere(
  configPath: string | undefined,
  force: boolean,
): { path: string; result: ClockRestoreResult } {
  const { root } = resolveConfiguredStoreRoot(configPath);
  const store = inspectedStore(root);
  if (store === null) throw new NoStoreError(root);
  const device = readDeviceId(configPath ?? null);
  if (device === null) {
    throw new ClockVerbRefusal(
      "no-device",
      "this machine has no device id, so it has no saved clock; nothing was changed",
    );
  }
  const deviceStateDir = deviceStateDirFor(store.storeId);
  const path = clockFilePath(deviceStateDir, device);
  const { partitions } = store;
  try {
    const result = restoreClock({ root: store.root, deviceStateDir, device, partitions, force });
    return { path, result };
  } catch (err) {
    if (err instanceof RangeError && !("code" in err)) {
      throw new ClockVerbRefusal(
        "clock-out-of-range",
        `${err.message}. Correct this machine's date, then run the command again`,
      );
    }
    const code = filesystemCode(err);
    if (code === null) throw err;
    if (code === "ELOCKED") {
      throw new ClockVerbRefusal(
        "clock-busy",
        `another process on this machine holds the clock's lock (${(err as Error).message}); ` +
          "run the command again",
      );
    }
    throw new ClockVerbRefusal(
      "clock-unreadable",
      `the saved clock ${path} cannot be read or replaced (${(err as Error).message}). Make it ` +
        "readable and writable for this account, or put it aside, then run the command again",
    );
  }
}

function renderText(path: string, result: ClockRestoreResult): string {
  if (result.status === "valid") {
    return `The saved clock ${path} reads (${formatHlc(result.clock)}); nothing was changed.\n`;
  }
  const lines = [
    `Set the saved clock ${path} to ${formatHlc(result.clock)}.`,
    ...(result.kept !== null ? [`The damaged file is kept as ${result.kept}.`] : []),
    ...(result.uncounted.length > 0 ? ["Not counted, because it could not be read whole:"] : []),
    ...result.uncounted.map((s) => `  ${s.shard}: ${s.reason}`),
    ...(result.leftOut.length > 0 ? ["Left out, records of other devices:"] : []),
    ...result.leftOut.map((s) => `  ${s.shard}: ${s.reason}`),
    ...(result.unreadable.length > 0 ? ["Counted, though no reader accepts the line:"] : []),
    ...result.unreadable.map((s) => `  ${s.shard}: ${s.reason}`),
    ...(result.aheadMs > 0 ? [aheadWarning(result.aheadMs)] : []),
    LIMITS,
  ];
  return `${lines.join("\n")}\n`;
}

/** Said whenever the clock was set far ahead: until then every new record carries its date. */
function aheadWarning(aheadMs: number): string {
  const days = Math.floor(aheadMs / (24 * 60 * 60 * 1000));
  return (
    `Warning: the clock now stands ${days} day${days === 1 ? "" : "s"} ahead of this machine's ` +
    "date, because a record of this device is stamped there. New records carry that date until " +
    "this machine reaches it, and other devices do not take the stamp over. If this machine's " +
    "date is behind, correct it."
  );
}

function renderJson(path: string, result: ClockRestoreResult): string {
  const body = {
    ok: true,
    status: result.status,
    path,
    clock: formatHlc(result.clock),
    kept: result.kept,
    uncounted: result.uncounted,
    left_out: result.leftOut,
    unreadable_lines: result.unreadable,
    ahead_ms: result.aheadMs,
    ...(result.aheadMs > 0 ? { warning: aheadWarning(result.aheadMs) } : {}),
    ...(result.status === "restored" ? { limits: LIMITS } : {}),
  };
  return `${JSON.stringify(body, sortedReplacer, 2)}\n`;
}

function isRefusal(err: unknown): err is Error {
  return (
    err instanceof ClockVerbRefusal ||
    err instanceof ClockRestoreIncompleteError ||
    err instanceof StoreOpenError ||
    err instanceof StoreRootInsideVaultError ||
    err instanceof ConfigReadError
  );
}

/** The JSON reason of a refusal: one per error class, so a caller can act on it. */
function reasonOf(err: Error): string {
  if (err instanceof ClockVerbRefusal) return err.reason;
  if (err instanceof ClockRestoreIncompleteError) return "incomplete-store";
  if (err instanceof NoStoreError) return "no-store";
  if (err instanceof HeldPartitionLostError) return "partition-lost";
  if (err instanceof StoreOpenError) return "store-open-error";
  if (err instanceof StoreRootInsideVaultError) return "store-root-in-vault";
  return "config";
}

function refuse(err: Error, json: boolean): number {
  if (json) failJson(reasonOf(err), err.message);
  process.stderr.write(`error: ${err.message}\n`);
  return EXIT.refused;
}

/** A usage error: the usage on stderr, and the JSON failure on stdout under `--json`. */
function usage(argv: ReadonlyArray<string>, message: string, usageText: string): number {
  if (argv.includes("--json")) failJson("usage", message);
  process.stderr.write(`error: ${message}\n${usageText}\n`);
  return EXIT.usage;
}

function failJson(reason: string, error: string): void {
  process.stdout.write(`${JSON.stringify({ ok: false, reason, error }, sortedReplacer, 2)}\n`);
}

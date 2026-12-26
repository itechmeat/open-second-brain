/**
 * Shared types for the multi-runtime install orchestrator (v0.10.11).
 *
 * One `InstallAdapter` interface drives `o2b install`, `o2b uninstall`,
 * `o2b install --check`, and `o2b init --interactive`. Per-runtime
 * adapters live in `./adapters/<name>.ts` and each register
 * themselves into the default registry on import.
 *
 * See `docs/plans/2026-05-20-multi-runtime-install-design.md` §2.2 for
 * field semantics.
 */

import type { ResolvedSessionRoot, SessionRuntimeId } from "../runtime/index.ts";
import { MissingOperationError, type InstallTargetId } from "../paths/index.ts";
import type { BrainInstallConfig } from "../brain/types.ts";
import type { InstallOrigin } from "./origin.ts";

// ---------- Constant sets (runtime checkable) ----------

export const ADAPTER_STATUSES = new Set([
  "not-installed",
  "installed",
  "drift",
  "unsupported-on-this-platform",
] as const);
export type AdapterStatus = typeof ADAPTER_STATUSES extends Set<infer U> ? U : never;

export const INSTALL_STEP_KINDS = new Set([
  "json-merge",
  "managed-block",
  "subprocess",
  "file-copy",
  "symlink",
  "print",
  // The login unit of the pulse board's watch service (design D10.1).
  "service-unit",
] as const);
export type InstallStepKind = typeof INSTALL_STEP_KINDS extends Set<infer U> ? U : never;

export const VERIFY_STATUSES = new Set([
  "ok",
  "drift",
  "not-installed",
  "mcp-unreachable",
] as const);
export type VerifyStatus = typeof VERIFY_STATUSES extends Set<infer U> ? U : never;

// ---------- MCP payload (canonical entries that adapters write) ----------

export interface McpServerEntry {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
}

export interface McpPayload {
  readonly full: McpServerEntry;
  /** Null where the program only reads: one entry is registered then. */
  readonly writer: McpServerEntry | null;
}

/** The two entries of a program that reads and writes, before anything of the program is known. */
export interface WritingPayload extends McpPayload {
  readonly writer: McpServerEntry;
}

/** What a program is registered to do: only read, or write as well. */
export type Seat = "read-only" | "writing";

// ---------- Adapter call surface ----------

export interface InstallEnv {
  readonly vault: string;
  readonly home: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly now: Date;
  /** Production environments come from buildInstallEnv; legacy hand-built callers omit it. */
  readonly origin?: InstallOrigin;
  /**
   * Reads the `install:` block of a vault's settings. A run that builds the
   * payload of a target or reads its hook limit needs it and is refused by
   * name without it (`./settings.ts`).
   */
  readonly loadInstallBlockSafe?: InstallBlockReader;
  /**
   * Work on the file the record of a host names, where the file depends on
   * the folder a command runs in. An update sets it; an install chooses the
   * file anew.
   */
  readonly recordedFiles?: boolean;
  /** The seat this run chooses. A run that names none keeps the choice of before. */
  readonly seat?: Seat;
}

/** Where the files of the hosts are: the home folder, and the variables that move them. */
export interface HostPlace {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** The read of the `install:` block, supplied by the caller of a run. */
export type InstallBlockReader = (
  vault: string,
  configPath: string,
) => BrainInstallConfig | undefined;

export interface DetectResult {
  readonly target: string;
  readonly status: AdapterStatus;
  readonly configPath: string | null;
  readonly notes: ReadonlyArray<string>;
}

export interface InstallStep {
  readonly kind: InstallStepKind;
  readonly path: string | null;
  readonly preview: string;
  /**
   * Unified diff of the target file this step would rewrite, rendered by
   * the shared core leaf (t_b6bcd984). Present only when the on-disk
   * content would actually change; a plan that touches nothing carries
   * no diff key. Additive under the plan payload's existing shape.
   */
  readonly diff?: string;
}

export interface InstallPlan {
  readonly target: string;
  readonly steps: ReadonlyArray<InstallStep>;
  readonly postNotes: ReadonlyArray<string>;
}

export interface ApplyOpts {
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly stdout: NodeJS.WriteStream | NodeJS.WritableStream;
  readonly stderr: NodeJS.WriteStream | NodeJS.WritableStream;
  /** Generic adapter: output file path. "-" or undefined → stdout. */
  readonly outPath?: string;
  /** Generic adapter: render format. Default "json". */
  readonly format?: "json" | "yaml";
  /** Pi adapter: override `~/.pi/skills/` location. */
  readonly piSkillDir?: string;
  /** Pi adapter: override the source skill directory used as symlink target. */
  readonly piSkillSource?: string;
  /** Aider adapter: override the generated context file path. */
  readonly aiderContextPath?: string;
}

export interface ManifestEntry {
  readonly target: string;
  readonly applied_at: string;
  readonly operation: InstallStepKind;
  readonly config_path: string | null;
  readonly owned_keys?: ReadonlyArray<string>;
  readonly owned_paths?: ReadonlyArray<string>;
  readonly owned_block_marker?: string;
  readonly fallback_file?: string | null;
  /** SHA-256 of the last applied MCP payload (update orchestrator). */
  readonly payload_hash?: string;
  /** SHA-256 of each text the adapter wrote, by its name there (`editedByHand` in `manifest.ts`). */
  readonly written?: Readonly<Record<string, string>>;
  /** Set when the program was registered to read only; every later run keeps to it. */
  readonly read_only?: true;
  readonly origin?: InstallOrigin;
}

export interface ApplyResult {
  readonly target: string;
  readonly manifest: ManifestEntry;
  readonly steps_executed: number;
  /** The copies of the host's files as they were before, absolute; absent when no file changed. */
  readonly copies?: ReadonlyArray<string>;
}

export interface UninstallResult {
  readonly target: string;
  readonly removed_keys: ReadonlyArray<string>;
  readonly removed_paths: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<readonly [string, string]>;
  /** The copies of the host's files as they were before, absolute; absent when no file changed. */
  readonly copies?: ReadonlyArray<string>;
}

export interface VerifyResult {
  readonly target: string;
  readonly status: VerifyStatus;
  readonly details: ReadonlyArray<string>;
  readonly fix_hint: string | null;
}

/**
 * Where one runtime keeps its session logs on the host `env` describes.
 *
 * The `format` this used to carry was a four-member union
 * (`"claude-jsonl" | "codex-json" | "cursor-sqlite" | "unknown"`) that was
 * the only occurrence of those literals anywhere in the tree and named
 * none of the adapters `src/core/brain/sessions/` ships. It could not be
 * joined to anything, which is what a union with no implementations and
 * no call sites always turns out to mean. Each root now carries a real
 * {@link SessionAdapterId} - or `null` beside a NAMED non-session format,
 * for a store like Cursor's `state.vscdb` that this build can find and
 * cannot parse.
 */
export interface SessionPathsResult {
  readonly target: InstallTargetId;
  /** Which {@link SESSION_ROOTS} entry these roots are. */
  readonly runtime: SessionRuntimeId;
  /** The declared roots, resolved against `env`, in declared order. */
  readonly roots: ReadonlyArray<ResolvedSessionRoot>;
}

/** A program the entry of a host starts. */
export type RegisteredCommand = Pick<McpServerEntry, "command" | "args">;

/** Another brain than the one asked about, and what its own record says of the host. */
export interface OtherBrain {
  readonly vault: string;
  readonly entry: ManifestEntry;
}

export interface InstallAdapter {
  /**
   * Which runtime this adapter installs into.
   *
   * A member of the closed {@link InstallTargetId} vocabulary rather than
   * a bare string: the id is carried through the manifest, the ownership
   * statement and the `--target` argument, and until this was typed the
   * only thing standing between a typo and all three was a registry
   * lookup that misses at the very end of that journey.
   * `tests/core/architecture/host-facts-census.test.ts` holds the
   * vocabulary and the registered population equal in both directions.
   */
  readonly target: InstallTargetId;
  readonly label: string;
  detect(env: InstallEnv): DetectResult;
  plan(payload: McpPayload, env: InstallEnv): InstallPlan;
  apply(plan: InstallPlan, payload: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult;
  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult;
  verify(env: InstallEnv): VerifyResult;
  /**
   * The other brain the host works with now, when that brain has a record
   * of the host too: an update leaves the host to it. A host without this
   * member is not asked.
   */
  otherBrain?(env: InstallEnv): OtherBrain | undefined;
  /**
   * Whether an install or an update of this run registers the host to read
   * only. A host without this member has no server entry a seat could be of.
   */
  readsOnly?(env: InstallEnv): boolean;
  /**
   * The programs our entries in the file of the host start, as they stand
   * there now. A host without this member starts none from a file.
   */
  registeredCommands?(env: InstallEnv): ReadonlyArray<RegisteredCommand>;
  /**
   * The file the host reads our entries from, by its home and environment
   * alone and never by what the install record says. A host without this
   * member has no such file.
   */
  entriesFile?(place: HostPlace): string;
  /**
   * The keys the host keeps in an entry of ours itself, the switch that
   * turns the entry off among them. A host without one has none in a file.
   */
  readonly hostKeys?: ReadonlyArray<string>;
  /**
   * Where this runtime keeps its session logs, or `null` when it keeps
   * none.
   *
   * REQUIRED, and that is the whole point of it. As an optional member it
   * had zero implementations and zero call sites for four releases, and
   * an absent member cannot be told apart from a runtime with nothing to
   * say. `null` is the stated answer for `generic`, `aider` and `pi`;
   * every implementation reads {@link SESSION_ROOTS} through
   * `sessionPathsFor` rather than knowing its own paths.
   */
  sessionPaths(env: InstallEnv): SessionPathsResult | null;
}

// ---------- Errors ----------

/** The install record is damaged or of an unknown version: whoever reads it says so and does nothing. */
export class InstallRecordError extends Error {}

export class InstallError extends Error {
  constructor(
    message: string,
    public readonly target: string,
    public readonly kind:
      | "manifest-missing"
      | "user-modified-block"
      | "config-parse"
      | "subprocess-failed"
      | "config-missing"
      | "platform-unsupported"
      | "other",
    public readonly hint?: string,
    /** The copies of the files that were changed all the same, as in {@link ApplyResult}. */
    public readonly copies?: ReadonlyArray<string>,
  ) {
    super(message);
    this.name = "InstallError";
  }
}

/**
 * Run the steps that change the files of a host, each of which puts the copy
 * it made into `copies`. When one fails, its error names the copies made
 * until then.
 */
export function namingCopies<T>(target: string, copies: ReadonlyArray<string>, run: () => T): T {
  try {
    return run();
  } catch (exc) {
    if (copies.length === 0 || exc instanceof MissingOperationError) throw exc;
    if (exc instanceof InstallError && exc.copies !== undefined) throw exc;
    const [kind, hint] = exc instanceof InstallError ? [exc.kind, exc.hint] : (["other"] as const);
    const error = new InstallError((exc as Error).message, target, kind, hint, copies);
    error.cause = exc;
    throw error;
  }
}

/**
 * The refusal of an update or an install that names the files it keeps.
 * `recorded` says whether an install of the target is on record, and
 * `copies` are of other files it wrote.
 */
export function keptByUser(
  target: InstallTargetId,
  recorded: boolean,
  files: ReadonlyArray<string>,
  copies?: ReadonlyArray<string>,
): InstallError {
  const how = recorded
    ? "hand-edited after the last install: our entry there was changed or removed"
    : "hand-edited: our entry there is not as an install writes it";
  const uninstall =
    `o2b uninstall --target ${target} --apply` + (recorded ? "" : " --force-from-snippet");
  return new InstallError(
    `${target}: ${files.join(" and ")} ${files.length > 1 ? "appear" : "appears"} ${how}. ` +
      "Refusing to overwrite.",
    target,
    "user-modified-block",
    `re-run with --force to overwrite, or run \`${uninstall}\` first`,
    copies,
  );
}

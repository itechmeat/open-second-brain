/**
 * Write-back contract audit, CHECK-ONLY (t_7c01bb39).
 *
 * Asserts that the workspace's agent-instruction file(s) carry the
 * same-turn atomic-fact memory write gate: a marker-delimited Open Second
 * Brain managed block (`hasManagedBlock`/`extractManagedBlock`,
 * `src/core/install/managed-block.ts`) whose body states the gate. The
 * audit only READS; it never writes, installs or repairs anything.
 *
 * THE SETTLED MARKER CONTRACT - this section is the input the ambient
 * write-back managed block must satisfy wherever it is installed:
 *
 *   1. Delimiters: the default managed-block markers
 *      (`DEFAULT_BEGIN_MARKER` / `DEFAULT_END_MARKER`,
 *      `src/core/install/managed-block.ts`) - exactly one pair, end after
 *      begin, anything outside preserved byte-for-byte.
 *   2. Location: the workspace agent-instruction file(s)
 *      ({@link AGENT_INSTRUCTION_FILES}, AGENTS.md first, discovery by
 *      existence over the fixed list, never by pattern).
 *   3. Body: a regex/keyword contract, expressed in the marker write-back
 *      guardrail's own vocabulary so the check and the runtime refuse in
 *      the same words ({@link WRITEBACK_CONTRACT_REQUIREMENTS}):
 *        - the `marker_writeback` guardrail flag name verbatim
 *          (`MARKER_WRITEBACK_GUARDRAIL`, `src/core/brain/notes/marker-writeback.ts`);
 *        - the same-turn rule (memory is written in the same turn the
 *          fact is learned);
 *        - the atomic-fact rule (memory is written as atomic facts).
 *
 *   This module is the checker that defines conformance. The installer
 *   lives in `src/core/install/instruction-block.ts` (sibling cards
 *   t_ba41a78a and t_1e952e43) and must keep satisfying this module's
 *   clauses: it writes exactly {@link CANONICAL_WRITEBACK_BLOCK_BODY},
 *   the canonical gate-and-usage body self-tested against
 *   {@link missingWritebackGateClauses}. A file with no block at all is
 *   still reported as `missing-block` (not installed, graded skipped by
 *   the readiness probe) while a block that is present but broken is
 *   `malformed-block` or `missing-clauses` (graded fail).
 *
 * Read posture: every candidate file is lstat'd first and a symbolic link
 * is REFUSED, never followed - the upstream posture is that a reader that
 * follows a link has already left the workspace, and no symlink guard
 * existed anywhere on this lane before this module (premise report,
 * t_7c01bb39). The refusal is written even though the write lane is out
 * of scope: a check that silently reads through a link would audit a file
 * the agent instruction surface does not contain.
 *
 * Shadowing (t_00b617b6): the candidates are audited in isolation, but a
 * host reads exactly ONE of them - its entry in
 * {@link HOST_INSTRUCTION_PRECEDENCE}. A workspace where the file a host
 * reads carries no managed block while another candidate carries it is
 * shadowed: the operative host never sees the contract no matter how
 * conforming the other file is. {@link resolveShadowedInstructionContracts}
 * resolves that from the audit rows alone - pure, no I/O, no writes - and
 * the doctor-readiness probe grades each triple as a `fail`.
 *
 * One exception keeps the resolution honest about what a host actually
 * sees: a file whose `@` import line names the contract file renders
 * it - managed block included - into the surface the host reads. Gemini CLI
 * documents the `@./file.md` spelling, and claiming a shadow there fails
 * `o2b doctor --readiness` for a workspace whose operative host sees the
 * gate. {@link auditWritebackContractFile}
 * therefore records the workspace-relative paths such lines reference
 * ({@link referencedImportPaths}, matched over a code-masked view -
 * imports inside code spans or fences are not imports - with `~/`,
 * absolute and workspace-escaping paths refused), and the resolver skips
 * the shadow triple when the preferred file imports a path that resolves
 * to the contract file.
 *
 * Claude Code has rules of its own, so the resolver leaves it out and
 * {@link auditClaudeCodeInstructions} answers for it: it reads AGENTS.md
 * itself, unless one of three files exists in the vault or in a folder above
 * it, and a setting of the user decides over both.
 *
 * Findings are the closed {@link WRITEBACK_CONTRACT_FINDING} vocabulary:
 * `conforming`, `malformed-block`, `missing-clauses` (a block is present
 * and was measured - pass/fail material), `missing-block` (the file
 * exists but the block was never installed - skip material), and
 * `absent`, `symlink`, `unreadable` (the file was not measured -
 * skip/unknown material; the doctor-readiness probe maps these). Every finding carries a non-empty
 * detail naming the file and, when the contract fails, the missing piece.
 */

import { lstatSync, statSync, type Stats } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import {
  isRegularFile,
  pathIdentity,
  readOwnRegularFile,
  readRegularHeadBytes,
  realPathOf,
  sameIdentity,
} from "../../fs/index.ts";
import {
  CLAUDE_CODE_IMPORT_MAX_HOPS,
  CLAUDE_CODE_INSTRUCTION_FILES,
  CLAUDE_CODE_INSTRUCTION_PLUGINS,
  CLAUDE_CODE_MEMORY_FILES,
  CLAUDE_CODE_MEMORY_MAX_BYTES,
  DEFAULT_BEGIN_MARKER,
  DEFAULT_END_MARKER,
  claudeCodeImportPaths,
  extractManagedBlock,
  hasManagedBlock,
  AGENT_INSTRUCTION_FILES,
  HOST_INSTRUCTION_PRECEDENCE,
  type ClaudeCodeInstructionFiles,
  type HostInstructionName,
} from "../../paths/index.ts";
import { htmlCommentSpans, openFenceStart } from "../../text/index.ts";
import { MARKER_WRITEBACK_GUARDRAIL } from "./marker-writeback.ts";
import { maskCodeRegions } from "../wikilink.ts";

export {
  AGENT_INSTRUCTION_FILES,
  CANONICAL_WRITEBACK_BLOCK_BODY,
  HOST_INSTRUCTION_PRECEDENCE,
} from "../../paths/index.ts";

// ----- Constants ------------------------------------------------------------

/**
 * Recovery clause an audit carries when the block is missing or broken.
 * It names the surface to add and the markers that delimit it; nothing
 * here writes it.
 */
export const WRITEBACK_CONTRACT_RECOVERY =
  "recovery: add the ambient write-back managed block between the " +
  `"${DEFAULT_BEGIN_MARKER}" and "${DEFAULT_END_MARKER}" lines, stating the ` +
  `${MARKER_WRITEBACK_GUARDRAIL} same-turn atomic-fact write gate`;

/** One clause of the gate contract: what it is called and how it matches. */
export interface WritebackContractRequirement {
  /** Label used verbatim in findings, so the missing piece is named. */
  readonly label: string;
  /** Keyword/regex contract evaluated against the extracted block body. */
  readonly pattern: RegExp;
}

/**
 * The same-turn atomic-fact write-gate contract over an extracted managed
 * block body. Clause order is reporting order: the guardrail flag first
 * because it is the shared-vocabulary clause - the exact token
 * `marker-writeback.ts` refuses with - followed by the two rules that
 * make the gate a write gate at all.
 */
export const WRITEBACK_CONTRACT_REQUIREMENTS: ReadonlyArray<WritebackContractRequirement> =
  Object.freeze([
    {
      label: `the '${MARKER_WRITEBACK_GUARDRAIL}' guardrail`,
      pattern: new RegExp(MARKER_WRITEBACK_GUARDRAIL),
    },
    {
      label: "the same-turn write rule",
      pattern: /same[-\s]turn/i,
    },
    {
      label: "the atomic-fact rule",
      pattern: /atomic[-\s]fact/i,
    },
  ]);

// ----- Types ----------------------------------------------------------------

/** Closed finding vocabulary of one audited instruction file. */
export const WRITEBACK_CONTRACT_FINDING = Object.freeze({
  /** Block present, every contract clause present. */
  conforming: "conforming",
  /** The file exists but carries no managed-block marker at all: not installed. */
  missingBlock: "missing-block",
  /** A managed-block marker is present but not as one well-formed pair. */
  malformedBlock: "malformed-block",
  /** A managed block is present but the gate contract is not fully met. */
  missingClauses: "missing-clauses",
  /** No file at the candidate path: nothing installed. */
  absent: "absent",
  /** The candidate path is a symbolic link; the read was refused. */
  symlink: "symlink",
  /** The candidate path exists but could not be read as a file. */
  unreadable: "unreadable",
} as const);

/** Closed union over {@link WRITEBACK_CONTRACT_FINDING}. */
export type WritebackContractFinding =
  (typeof WRITEBACK_CONTRACT_FINDING)[keyof typeof WRITEBACK_CONTRACT_FINDING];

/** The audit verdict for one candidate instruction file. */
export interface WritebackContractFileAudit {
  /** Absolute candidate path that was audited. */
  readonly path: string;
  readonly finding: WritebackContractFinding;
  /** Never empty; names the file and the finding's evidence. */
  readonly detail: string;
  /** Labels of the unmet contract clauses; empty unless `missing-clauses`. */
  readonly missing: ReadonlyArray<string>;
  /**
   * Workspace-relative import paths the file's `@`-style import lines
   * reference, in first-appearance order, deduplicated (see
   * {@link referencedImportPaths} for exactly what is matched and what
   * is refused). Empty unless the file was actually read: the refused
   * findings (`absent`, `symlink`, `unreadable`) measured no content, so
   * they claim no imports.
   */
  readonly imports: ReadonlyArray<string>;
}

// ----- Pure contract --------------------------------------------------------

/**
 * The labels of the gate clauses `blockBody` does not satisfy; empty when
 * the body carries the full same-turn atomic-fact write gate. This is the
 * whole content contract - a keyword check over the extracted block, not
 * a semantic assertion.
 */
export function missingWritebackGateClauses(blockBody: string): ReadonlyArray<string> {
  const missing: string[] = [];
  for (const requirement of WRITEBACK_CONTRACT_REQUIREMENTS) {
    if (!requirement.pattern.test(blockBody)) missing.push(requirement.label);
  }
  return Object.freeze(missing);
}

// ----- File audit -----------------------------------------------------------

/**
 * Audit one candidate instruction file. Reads with an lstat guard: a
 * symbolic link is refused (`symlink`), an absent path is the named
 * `absent` finding, anything else that cannot be read as a file is
 * `unreadable` with the reason. Only an actually-read file gets a
 * contract verdict. Never throws for filesystem conditions - refusals
 * are findings, by name.
 */
export function auditWritebackContractFile(path: string): WritebackContractFileAudit {
  const read = readInstructionFile(path);
  const unmeasured = (finding: WritebackContractFinding, detail: string) => ({
    path,
    finding,
    detail,
    missing: [],
    imports: [],
  });
  if (read.kind === "absent") {
    return unmeasured(
      WRITEBACK_CONTRACT_FINDING.absent,
      `${path} does not exist - nothing installed is not a contract violation`,
    );
  }
  if (read.kind === "link") {
    return unmeasured(
      WRITEBACK_CONTRACT_FINDING.symlink,
      `${path} is a symbolic link - the audit refuses to read through symlinks, ` +
        "so the contract is unmeasured" +
        (basename(path) === CLAUDE_CODE_MEMORY_FILES[0] ? `; ${CLAUDE_CODE_LINK_NOTE}` : ""),
    );
  }
  if (read.kind !== "text") {
    return unmeasured(
      WRITEBACK_CONTRACT_FINDING.unreadable,
      `${path} could not be read: ${read.kind === "other" ? NOT_A_REGULAR_FILE : read.reason}`,
    );
  }
  const content = read.text;
  const imports = referencedImportPaths(content);
  const body = hasManagedBlock(content) ? extractManagedBlock(content) : null;
  if (body === null) {
    if (!carriesMarkerLine(content)) {
      return {
        path,
        finding: WRITEBACK_CONTRACT_FINDING.missingBlock,
        detail:
          `${path} has no Open Second Brain managed block - the ambient write-back ` +
          `managed block is not installed, so the write gate is not graded; ` +
          WRITEBACK_CONTRACT_RECOVERY,
        missing: [],
        imports,
      };
    }
    // A marker is there but not as one ordered pair (a lone, repeated or
    // reversed marker), or the two helpers disagree on the same bytes:
    // a block somebody installed and then broke, which is a file fault.
    return {
      path,
      finding: WRITEBACK_CONTRACT_FINDING.malformedBlock,
      detail:
        `${path} carries an Open Second Brain managed-block marker but no well-formed ` +
        `block - broken same-turn atomic-fact write gate; ${WRITEBACK_CONTRACT_RECOVERY}`,
      missing: [],
      imports,
    };
  }
  const missing = missingWritebackGateClauses(body);
  if (missing.length > 0) {
    return {
      path,
      finding: WRITEBACK_CONTRACT_FINDING.missingClauses,
      detail:
        `${path} managed block is missing ${missing.join(", ")} - incomplete ` +
        `same-turn atomic-fact write gate; ${WRITEBACK_CONTRACT_RECOVERY}`,
      missing,
      imports,
    };
  }
  return {
    path,
    finding: WRITEBACK_CONTRACT_FINDING.conforming,
    detail:
      `${path} carries the managed block and the same-turn atomic-fact write gate ` +
      `(${WRITEBACK_CONTRACT_REQUIREMENTS.length} clauses verified)`,
    missing: [],
    imports,
  };
}

/** What a look at the path of an instruction file found; a link is never followed. */
type InstructionRead =
  | { readonly kind: "absent" }
  | { readonly kind: "link" }
  /** A folder, a pipe or a device. */
  | { readonly kind: "other" }
  | { readonly kind: "unreadable"; readonly reason: string }
  | { readonly kind: "text"; readonly text: string };

const NOT_A_REGULAR_FILE = "it is not a regular file";

/** Errors of a look that say no file can lie at the path, a name no file can have included. */
const NO_FILE_CODES: ReadonlySet<string | undefined> = new Set([
  "ENOENT",
  "ENOTDIR",
  "ENAMETOOLONG",
  "ERR_INVALID_ARG_VALUE",
]);

/** The text of the regular file at `path`, up to the size Claude Code loads. Never throws. */
function readInstructionFile(path: string): InstructionRead {
  let stat: Stats;
  try {
    stat = lstatSync(path);
  } catch (err) {
    if (NO_FILE_CODES.has((err as NodeJS.ErrnoException).code)) return { kind: "absent" };
    return { kind: "unreadable", reason: reason(err) };
  }
  if (stat.isSymbolicLink()) return { kind: "link" };
  if (!stat.isFile()) return { kind: "other" };
  if (stat.size > CLAUDE_CODE_MEMORY_MAX_BYTES) {
    return {
      kind: "unreadable",
      reason: `it is larger than ${CLAUDE_CODE_MEMORY_MAX_BYTES} bytes`,
    };
  }
  const text = readOwnRegularFile(path, CLAUDE_CODE_MEMORY_MAX_BYTES, { whole: true });
  return text === null
    ? { kind: "unreadable", reason: "the system refused the read" }
    : { kind: "text", text };
}

/** Whether any line of `content` is a default managed-block marker. */
function carriesMarkerLine(content: string): boolean {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .some((line) => line === DEFAULT_BEGIN_MARKER || line === DEFAULT_END_MARKER);
}

/**
 * The workspace-relative import paths `content`'s `@`-style import lines
 * reference - the host memory-import shapes this tree implements, matched
 * over a code-masked view of the text:
 *
 *   - code regions (inline spans and fenced blocks, `maskCodeRegions`)
 *     are masked with a length-preserving fill BEFORE matching: no host
 *     evaluates an import inside code, so a fenced `@AGENTS.md` renders
 *     as literal text and must record nothing;
 *   - the `@` must sit at a word boundary but ANYWHERE on the line -
 *     Claude Code accepts mid-line and list-item imports and Gemini CLI
 *     documents `@./file.md`, so a line-start-only basename match would
 *     false-fail the documented spellings; an `@` preceded by a word
 *     character (email) or another `@` is not an import;
 *   - what follows is one path-shaped token (`A-Za-z0-9._~/-`, greedy)
 *     ending at whitespace or end of line - `@AGENTS.md.bak` records
 *     `AGENTS.md.bak` (never equal to a candidate path), and
 *     `@docs/AGENTS.md` records `docs/AGENTS.md` (a different workspace
 *     file than a root candidate);
 *   - a leading `./` is stripped (`@./AGENTS.md` names the same file as
 *     `@AGENTS.md`), while `~/...`, absolute paths and any token whose
 *     normalized form escapes the workspace (`..` past the root) are
 *     REFUSED outright and record nothing: such an import does not
 *     render a workspace file, so it excuses nothing - a deliberate,
 *     documented refusal kept conservative, because a lookalike that
 *     suppressed a shadow would hide a live gate.
 *
 * CRLF line endings are normalized before the per-line match. Pure; used
 * by {@link auditWritebackContractFile} so the shadow resolver can tell a
 * host that renders the contract file through an import from one that
 * never sees it (the resolver resolves each recorded token against the
 * workspace directory and compares to the contract path).
 */

/** The path-shaped token grammar one `@` import may carry. */
const IMPORT_TOKEN_RE = /(?<![A-Za-z0-9@])@([A-Za-z0-9._~/-]+)(?=\s|$)/g;

export function referencedImportPaths(content: string): ReadonlyArray<string> {
  // Length-preserving fill: line structure (and CRLFs) survive intact.
  const masked = maskCodeRegions(content, (region) => " ".repeat(region.length));
  const found: string[] = [];
  for (const line of masked.replace(/\r\n/g, "\n").split("\n")) {
    for (const match of line.matchAll(IMPORT_TOKEN_RE)) {
      const token = normalizeImportToken(match[1]!);
      if (token === null) continue;
      if (!found.includes(token)) found.push(token);
    }
  }
  return Object.freeze(found);
}

/**
 * Normalize one matched import token, or `null` when the reference is
 * refused: leading `./` prefixes are stripped, then any path that leaves
 * the workspace - `~`, an absolute path, or more `..` than the token has
 * directory depth - is refused (documented; see
 * {@link referencedImportPaths}). Pure string math, no I/O.
 */
function normalizeImportToken(token: string): string | null {
  const stripped = token.replace(/^(?:\.\/)+/, "");
  if (stripped.length === 0) return null;
  if (stripped.startsWith("~") || stripped.startsWith("/")) return null;
  let depth = 0;
  for (const segment of stripped.split("/")) {
    if (segment === "..") {
      depth -= 1;
      if (depth < 0) return null; // escapes the workspace
    } else if (segment !== "." && segment !== "") {
      depth += 1;
    }
  }
  return stripped;
}

// ----- Workspace audit ------------------------------------------------------

/**
 * The absolute candidate paths for `workspace`, in priority order. Pure
 * path computation: existence is decided by the audit, not here.
 */
export function locateAgentInstructionFiles(workspace: string): ReadonlyArray<string> {
  return Object.freeze(AGENT_INSTRUCTION_FILES.map((name) => join(workspace, name)));
}

/**
 * Audit every workspace agent-instruction candidate, in priority order.
 * One row per candidate, always - an absent candidate is a named finding,
 * not a gap in the table.
 */
export function auditWorkspaceWritebackContract(
  workspace: string,
): ReadonlyArray<WritebackContractFileAudit> {
  const audits: WritebackContractFileAudit[] = [];
  for (const path of locateAgentInstructionFiles(workspace)) {
    audits.push(auditWritebackContractFile(path));
  }
  return Object.freeze(audits);
}

/** One-line an error message so a multi-line fs reason stays one detail. */
function reason(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/\s+/g, " ").trim();
}

// ----- Shadow resolution (t_00b617b6) ---------------------------------------

/**
 * One host reading a contract-free instruction file while another
 * workspace candidate carries the write-back contract: the operative host
 * never sees the gate. Pure data - resolved from audit rows, never from
 * the filesystem.
 */
export interface WritebackContractShadow {
  /** The host family whose preferred file misses the contract. */
  readonly host: HostInstructionName;
  /** Absolute path of the file the host reads, without the managed block. */
  readonly readsPath: string;
  /** Absolute path of another candidate that carries the contract. */
  readonly contractPath: string;
  /**
   * The {@link WRITEBACK_CONTRACT_FINDING} of the contract side - what the
   * advice on such a row depends on: a `conforming` contract file is a
   * contract worth copying, while `malformed-block` or `missing-clauses`
   * means the block the row points at is itself broken.
   */
  readonly contractFinding: WritebackContractFinding;
}

/**
 * The findings that prove a file CARRIES the managed block, in any state:
 * conforming, or installed-then-broken (`malformed-block`,
 * `missing-clauses`). A block that is present is evidence a host is being
 * shadowed away from, whatever its condition; `missing-block` is the one
 * present-file finding that does not carry it, and `absent`, `symlink`,
 * `unreadable` never measured a block at all.
 */
const BLOCK_BEARING_FINDINGS: ReadonlySet<WritebackContractFinding> = new Set([
  WRITEBACK_CONTRACT_FINDING.conforming,
  WRITEBACK_CONTRACT_FINDING.malformedBlock,
  WRITEBACK_CONTRACT_FINDING.missingClauses,
]);

/**
 * Resolve which hosts the workspace's contract placement shadows, PURELY
 * over the per-candidate audits (as {@link auditWorkspaceWritebackContract}
 * produces them): no reads, no lstats, no writes - synthetic audits of
 * paths that exist nowhere resolve exactly like audited ones.
 *
 * A host is shadowed when its preferred candidate - the first entry of its
 * {@link HOST_INSTRUCTION_PRECEDENCE} list that exists - is a file WITHOUT
 * the managed block while another candidate carries the block in any state.
 * With the contract in `AGENTS.md`, Claude Code is left out: what keeps that
 * file from it is {@link auditClaudeCodeInstructions}. A host whose preferred
 * file is absent reads nothing and is not shadowed;
 * a host whose preferred file carries the block is not shadowed even when
 * a peer carries a better-formed one; a symlink or unreadable preferred
 * file is refused evidence, so no shadow is claimed from it (whether a
 * link between candidates should be admitted as evidence is a recorded
 * open question, not decided here). Nor is a host shadowed when its
 * preferred file - however block-free itself - imports the contract file
 * through a `@` line: the host renders that import into the surface it
 * reads, managed block included, so the gate is seen (the audits'
 * `imports` rows, {@link referencedImportPaths}; each recorded token is
 * resolved against the workspace directory and compared to the contract
 * file's path - the documented spellings (`@./AGENTS.md`, mid-line,
 * list item) match, while refused tokens (`~/`, absolute,
 * workspace-escaping) and tokens resolving to some OTHER workspace file
 * excuse nothing). The contract side is
 * the first block-bearing candidate in the audits' given order - the
 * candidate list's priority order for a workspace audit.
 */
export function resolveShadowedInstructionContracts(
  audits: ReadonlyArray<WritebackContractFileAudit>,
): ReadonlyArray<WritebackContractShadow> {
  const contract = audits.find((audit) => BLOCK_BEARING_FINDINGS.has(audit.finding));
  if (contract === undefined) return Object.freeze([]);
  const byName = new Map<string, WritebackContractFileAudit>();
  for (const audit of audits) byName.set(basename(audit.path), audit);
  const shadows: WritebackContractShadow[] = [];
  for (const [host, files] of Object.entries(HOST_INSTRUCTION_PRECEDENCE)) {
    if (host === CLAUDE_CODE_HOST && basename(contract.path) === AGENTS_FILE) continue;
    const preferred = files
      .map((name) => byName.get(name))
      .find((audit) => audit !== undefined && audit.finding !== WRITEBACK_CONTRACT_FINDING.absent);
    if (preferred === undefined) continue;
    if (preferred.finding !== WRITEBACK_CONTRACT_FINDING.missingBlock) continue;
    // The host renders its preferred file's `@` imports into the surface
    // it reads: an import RESOLVING to the contract file carries the
    // block through, so there is no shadow to claim. Tokens are resolved
    // against the workspace - the directory the candidates sit in - so
    // `@./AGENTS.md`, a mid-line `@AGENTS.md` and a list-item
    // `- @AGENTS.md` all match, while a refused token (`~/`, absolute,
    // workspace-escaping) or one resolving to another workspace file
    // (`docs/AGENTS.md`) excuses nothing.
    const workspace = dirname(preferred.path);
    if (preferred.imports.some((token) => resolve(workspace, token) === resolve(contract.path))) {
      continue;
    }
    shadows.push(
      Object.freeze({
        host: host as HostInstructionName,
        readsPath: preferred.path,
        contractPath: contract.path,
        contractFinding: contract.finding,
      }),
    );
  }
  return Object.freeze(shadows);
}

// ----- What keeps AGENTS.md from Claude Code --------------------------------

/** The one host whose files {@link auditClaudeCodeInstructions} judges. */
const CLAUDE_CODE_HOST = "claude-code" satisfies HostInstructionName;

/** The file every other instruction file of Claude Code is judged against. */
const AGENTS_FILE = "AGENTS.md";

/** What a link at the name of an instruction file means for an agent that wants to edit it. */
const CLAUDE_CODE_LINK_NOTE = "the file tools of Claude Code refuse to write through the link";

/** The settings files of a folder; the second is the one of this machine alone. */
const CLAUDE_CODE_SETTINGS_FILES = Object.freeze(["settings.json", "settings.local.json"]);

/** The folder of Claude Code inside a project and, by default, inside the home folder. */
const CLAUDE_CODE_FOLDER = ".claude";

/** The largest settings file read. */
const CLAUDE_CODE_SETTINGS_MAX_BYTES = 1024 * 1024;

/** How many imports one audit looks for, and how much text it reads, over every file and import. */
const CLAUDE_CODE_AUDIT_MAX_PATHS = 1000;
const CLAUDE_CODE_AUDIT_MAX_TEXT = 8 * 1024 * 1024;

/** Where Claude Code would work and what it would read there, resolved by the caller. */
export interface ClaudeCodeInstructionScope {
  readonly vault: string;
  readonly home: string;
  /** The folder of the user's own settings: `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  readonly settingsFolder: string;
  /** Whether Claude Code is on this machine; without it no folder above the vault is looked at. */
  readonly present: boolean;
}

/** What a file or a setting means for the contract in `AGENTS.md`. */
export interface ClaudeCodeInstructionRow {
  readonly path: string;
  /**
   * `hidden`: it keeps the contract from Claude Code. `undecided`: it may, and
   * the audit cannot tell. `noted`: worth knowing, and without effect.
   */
  readonly outcome: "hidden" | "undecided" | "noted";
  /** Names paths, and never text of a file. */
  readonly detail: string;
}

export interface ClaudeCodeInstructionAudit {
  readonly rows: ReadonlyArray<ClaudeCodeInstructionRow>;
  /** Whether the contract reaches Claude Code through `AGENTS.md` or not at all. */
  readonly agentsFileAlone: boolean;
}

/** A file of {@link CLAUDE_CODE_MEMORY_FILES} that exists, and what it does with the contract. */
interface ClaudeCodeMemoryFile {
  readonly path: string;
  readonly inVault: boolean;
  readonly state: "carries" | "lacks" | "import-unread" | "link" | "unreadable" | "excluded";
}

/**
 * What keeps the contract of `AGENTS.md` in the vault from Claude Code, or
 * `null` when `AGENTS.md` carries no managed block. Reads the files of
 * {@link CLAUDE_CODE_MEMORY_FILES} in the vault and, when Claude Code is
 * present, in every folder above it but the root of the file system; the
 * user's own `CLAUDE.md` of the settings folder never counts. One of them that
 * carries the block, or imports a file that does, shows Claude Code the
 * contract, and then no other file hides it. A broken block counts only in a
 * file of `audits`, which has a row of its own that says so. Managed settings
 * and the settings file of one session are not read.
 *
 * The file system answers whether two spellings name one file, so names in
 * another case count exactly where it ignores case, as they do for Claude
 * Code.
 */
export function auditClaudeCodeInstructions(
  audits: ReadonlyArray<WritebackContractFileAudit>,
  scope: ClaudeCodeInstructionScope,
): ClaudeCodeInstructionAudit | null {
  const agents = audits.find((audit) => basename(audit.path) === AGENTS_FILE);
  if (agents === undefined || !BLOCK_BEARING_FINDINGS.has(agents.finding)) return null;
  const setting = readInstructionSetting(scope.settingsFolder);
  const broken = audits
    .filter((audit) => audit.finding === WRITEBACK_CONTRACT_FINDING.malformedBlock)
    .map((audit) => pathIdentity(audit.path));
  const files = claudeCodeMemoryFiles(scope, ({ path, text }) => {
    if (hasManagedBlock(text)) return true;
    if (!carriesMarkerLine(text)) return false;
    const identity = pathIdentity(path);
    return broken.some((other) => sameIdentity(other, identity));
  });

  const none = setting.files === CLAUDE_CODE_INSTRUCTION_FILES.managedOnly;
  const off = setting.pluginOff !== null;
  const both = !off && setting.files === CLAUDE_CODE_INSTRUCTION_FILES.both;
  const seen = !none && files.some((file) => file.state === "carries");
  const undecided = !none && !seen && files.some((file) => UNDECIDED_STATES.has(file.state));
  const missed = undecided ? "undecided" : "hidden";
  const settingOff = none || setting.files === CLAUDE_CODE_INSTRUCTION_FILES.claudeOnly;
  const agentsRead = !off && !settingOff;
  const contract =
    `${agents.path} ` +
    (agents.finding === WRITEBACK_CONTRACT_FINDING.conforming
      ? "carries the write-back contract"
      : "carries a broken managed block");

  const rows: ClaudeCodeInstructionRow[] = [];
  if (setting.files === null && !seen) {
    rows.push({
      path: setting.path,
      outcome: "undecided",
      detail:
        `the setting "Project instructions" of Claude Code could not be read from ` +
        `${setting.path}, so the files are judged by its default`,
    });
  }
  if (!agentsRead && !seen) {
    const importing = join(scope.vault, CLAUDE_CODE_MEMORY_FILES[0]!);
    const causes: string[] = [];
    const fixes: string[] = [];
    if (off) {
      causes.push(`the plugin "${setting.pluginOff}", which reads AGENTS.md, is switched off`);
      fixes.push(`switch "${setting.pluginOff}" on in /plugin of Claude Code`);
    }
    if (settingOff) {
      causes.push(`the setting "Project instructions" is ${setting.files}`);
      fixes.push(SETTING_FIX);
    }
    rows.push({
      path: setting.path,
      outcome: missed,
      detail:
        `${causes.join(" and ")} in ${setting.path}, so the ` +
        `${CLAUDE_CODE_HOST} host does not read AGENTS.md, while ${contract}; fix: ` +
        fixes.join(" and ") +
        (none ? "" : `, or ${importFix(importing, agents.path)}`),
    });
  }
  for (const file of files) {
    const row = claudeCodeFileRow(file, {
      agentsPath: agents.path,
      contract,
      settingsPath: setting.path,
      // A file hides AGENTS.md only where Claude Code would read AGENTS.md without it.
      missed: seen || both || !agentsRead ? null : missed,
      open: undecided && !both,
    });
    if (row !== null) rows.push(row);
  }
  return { rows, agentsFileAlone: !seen && !undecided };
}

/** The states of a file whose content, or that of an import, the audit did not see. */
const UNDECIDED_STATES: ReadonlySet<ClaudeCodeMemoryFile["state"]> = new Set([
  "import-unread",
  "link",
  "unreadable",
]);

const SETTING_FIX =
  `set "Project instructions" in /config of Claude Code to ` +
  `${CLAUDE_CODE_INSTRUCTION_FILES.both}, which reads both kinds of files`;

/** The line that makes `file` show `AGENTS.md`, and where it goes. */
function importFix(file: string, agentsPath: string): string {
  const target = slashed(relative(dirname(file), agentsPath));
  return `add the line "@${target}" to ${file}, outside code blocks and comments`;
}

/** The row of one file, or `null` when there is nothing to say about it. */
function claudeCodeFileRow(
  file: ClaudeCodeMemoryFile,
  context: {
    readonly agentsPath: string;
    readonly contract: string;
    readonly settingsPath: string;
    /** The outcome of a file without the contract, or `null` when it hides nothing. */
    readonly missed: "hidden" | "undecided" | null;
    /** Whether a file that was not read leaves the answer open. */
    readonly open: boolean;
  },
): ClaudeCodeInstructionRow | null {
  const { path } = file;
  // The audit of the workspace has a row of its own for CLAUDE.md at the root of the vault.
  const audited =
    file.inVault &&
    basename(dirname(path)) !== CLAUDE_CODE_FOLDER &&
    AGENT_INSTRUCTION_FILES.includes(basename(path));
  switch (file.state) {
    case "carries":
      return null;
    case "excluded":
      return {
        path,
        outcome: "noted",
        detail:
          `${path} is covered by the setting claudeMdExcludes, so Claude Code does not read it; ` +
          "whether it still keeps AGENTS.md from Claude Code is not known",
      };
    case "link":
    case "unreadable":
      if (audited) return null;
      return {
        path,
        outcome: context.open ? "undecided" : "noted",
        detail:
          file.state === "link"
            ? `${path} is a symbolic link, which is not followed, so whether it carries the ` +
              `managed block is not known; ${CLAUDE_CODE_LINK_NOTE}`
            : `${path} could not be read, so whether it carries the managed block is not known`,
      };
    case "lacks":
    case "import-unread": {
      const unseen = context.open ? "undecided" : null;
      const outcome = file.state === "lacks" ? context.missed : unseen;
      if (outcome === null) return null;
      const imported =
        file.state === "lacks"
          ? "neither it nor a file it imports carries the managed block"
          : "it carries no managed block and a file it imports is a link or could not be read";
      const fix = file.inVault
        ? importFix(path, context.agentsPath)
        : `${SETTING_FIX} (the user's settings are ${context.settingsPath}); an import in this ` +
          "file would reach every project below it";
      return {
        path,
        outcome,
        detail:
          `the ${CLAUDE_CODE_HOST} host reads ${path} instead of AGENTS.md, and ${imported}, ` +
          `while ${context.contract}; fix: ${fix}`,
      };
    }
  }
}

/** Every instruction file of Claude Code in the vault and, where it counts, above it. */
function claudeCodeMemoryFiles(
  scope: ClaudeCodeInstructionScope,
  carries: (file: InstructionText) => boolean,
): ReadonlyArray<ClaudeCodeMemoryFile> {
  const read = limitedInstructionReader();
  const excluded = claudeCodeExcludes(scope);
  const ownFolders = [scope.settingsFolder, join(scope.home, CLAUDE_CODE_FOLDER)].map((folder) =>
    pathIdentity(folder),
  );
  const folders = [scope.vault];
  if (scope.present) {
    // Claude Code knows the folder it works in by its real path, and so the folders above it.
    const vault = resolve(realPathOf(scope.vault));
    for (let folder = dirname(vault); folder !== dirname(folder); folder = dirname(folder)) {
      folders.push(folder);
    }
  }
  const files: ClaudeCodeMemoryFile[] = [];
  for (const [level, folder] of folders.entries()) {
    for (const name of CLAUDE_CODE_MEMORY_FILES) {
      const path = join(folder, name);
      if (basename(path) === CLAUDE_CODE_MEMORY_FILES[0]) {
        const identity = pathIdentity(dirname(path));
        if (ownFolders.some((own) => sameIdentity(own, identity))) continue;
      }
      const state = claudeCodeFileState(path, { home: scope.home, read, excluded, carries });
      if (state !== null) files.push({ path, inVault: level === 0, state });
    }
  }
  return files;
}

/** What the file at `path` does with the contract, or `null` when there is none. */
function claudeCodeFileState(
  path: string,
  context: {
    readonly home: string;
    readonly read: InstructionReader;
    readonly excluded: (path: string) => boolean;
    readonly carries: (file: InstructionText) => boolean;
  },
): ClaudeCodeMemoryFile["state"] | null {
  const { home, read, excluded, carries } = context;
  const found = read.file(path);
  if (found.kind === "absent") return null;
  if (excluded(path)) return "excluded";
  if (found.kind === "link") return "link";
  if (found.kind !== "text") return "unreadable";

  // Level by level, so that each file is met by its shortest way and a circle ends.
  let unread = false;
  const met = new Set([path]);
  let level: InstructionText[] = [{ path, text: found.text }];
  for (let hops = 0; level.length > 0; hops += 1) {
    if (level.some(carries)) return "carries";
    if (hops === CLAUDE_CODE_IMPORT_MAX_HOPS) break;
    const next: typeof level = [];
    for (const file of level) {
      const base = { folder: dirname(file.path), home, paths: { join, resolve } };
      for (const target of claudeCodeImportPaths(proseOf(file.text), base)) {
        if (met.has(target)) continue;
        met.add(target);
        const imported = read.imported(target);
        if (imported.kind === "text") next.push({ path: target, text: imported.text });
        else if (imported.kind === "link" || imported.kind === "unreadable") unread = true;
      }
    }
    level = next;
  }
  return unread ? "import-unread" : "lacks";
}

/** The text of one file the audit has read. */
interface InstructionText {
  readonly path: string;
  readonly text: string;
}

/** How one audit reads: the instruction files themselves, and the files they import. */
interface InstructionReader {
  readonly file: (path: string) => InstructionRead;
  readonly imported: (path: string) => InstructionRead;
}

/**
 * {@link readInstructionFile} that hands out no more text once one audit has
 * read its fill. The number of imports is limited too; the instruction files
 * are few, and one that is absent is always said to be so.
 */
function limitedInstructionReader(): InstructionReader {
  const full = { kind: "unreadable", reason: "the audit has read as much as it may" } as const;
  let paths = 0;
  let text = 0;
  const file = (path: string): InstructionRead => {
    const read = readInstructionFile(path);
    if (read.kind !== "text") return read;
    if (text >= CLAUDE_CODE_AUDIT_MAX_TEXT) return full;
    text += read.text.length;
    return read;
  };
  const imported = (path: string): InstructionRead => {
    if (paths >= CLAUDE_CODE_AUDIT_MAX_PATHS || text >= CLAUDE_CODE_AUDIT_MAX_TEXT) return full;
    paths += 1;
    return file(path);
  };
  return { file, imported };
}

/** What stands for the text of code and comments, so that no `@` beside it starts a word. */
const MASK = ".";
const mask = (region: string): string => region.replace(/\S/g, MASK);

/** A comment, up to the end of the text when it never closes. */
const HTML_COMMENT_RE = /<!--[\s\S]*?(?:-->|$)/g;

/**
 * `text` with comments, code spans and fenced blocks masked, the parts in
 * which Claude Code sees no import. A fence that never closes runs to the end.
 */
function proseOf(text: string): string {
  // A text without the sign holds no import, and the walks below read every character.
  if (!text.includes("@")) return "";
  // First the comments that open outside code: a mark of code inside one opens nothing.
  let bare = "";
  let last = 0;
  for (const [start, end] of htmlCommentSpans(text)) {
    bare += text.slice(last, start) + mask(text.slice(start, end));
    last = end;
  }
  bare += text.slice(last);
  const prose = bare.slice(0, openFenceStart(bare) ?? bare.length);
  // An indented line that only looks like a fence hides the comments after it from that walk.
  return maskCodeRegions(prose, mask).replace(HTML_COMMENT_RE, mask);
}

/** The settings object in the file at `path`; `null` when it is there and cannot be read as one. */
function readClaudeCodeSettings(path: string): Readonly<Record<string, unknown>> | null {
  // A settings file may be a link: many keep it with their other configuration files.
  try {
    statSync(path);
  } catch (err) {
    return NO_FILE_CODES.has((err as NodeJS.ErrnoException).code) ? {} : null;
  }
  const head = isRegularFile(path)
    ? readRegularHeadBytes(path, CLAUDE_CODE_SETTINGS_MAX_BYTES + 1, Number.POSITIVE_INFINITY)
    : null;
  if (head === null || head.bytes.length > CLAUDE_CODE_SETTINGS_MAX_BYTES) return null;
  try {
    return recordOf(JSON.parse(head.bytes.toString("utf8").replace(/^\uFEFF/, "")));
  } catch {
    return null;
  }
}

/** `value` when it is an object with keys, else `null`. */
function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

/**
 * The setting "Project instructions" of the user, `files` being `null` when it
 * cannot be read, and the built-in plugin that acts on it when the user has
 * switched it off.
 */
function readInstructionSetting(settingsFolder: string): {
  readonly path: string;
  readonly files: ClaudeCodeInstructionFiles | null;
  readonly pluginOff: string | null;
} {
  const path = join(settingsFolder, CLAUDE_CODE_SETTINGS_FILES[0]!);
  const settings = readClaudeCodeSettings(path);
  if (settings === null) return { path, files: null, pluginOff: null };
  const enabled = recordOf(settings["enabledPlugins"]);
  // The names stand newest first, and an entry under an older one may be left over.
  const named = CLAUDE_CODE_INSTRUCTION_PLUGINS.find((plugin) => enabled?.[plugin] !== undefined);
  const pluginOff = named !== undefined && enabled?.[named] === false ? named : null;
  const plugins = recordOf(settings["pluginConfigs"]);
  const value = CLAUDE_CODE_INSTRUCTION_PLUGINS.map(
    (plugin) => recordOf(recordOf(plugins?.[plugin])?.["options"])?.["instructionFiles"],
  ).find((found) => found !== undefined);
  if (value === undefined) {
    return { path, files: CLAUDE_CODE_INSTRUCTION_FILES.either, pluginOff };
  }
  const known = Object.values(CLAUDE_CODE_INSTRUCTION_FILES).find((files) => files === value);
  return { path, files: known ?? null, pluginOff };
}

/** A native path with the forward slashes of an import and of a pattern. */
const slashed = (path: string): string => path.replaceAll(sep, "/");

/**
 * Whether a pattern of `claudeMdExcludes` covers a path: the patterns of the
 * user's settings and of both settings files of the vault together. A
 * settings file that cannot be read excludes nothing, for Claude Code cannot
 * read it either.
 */
function claudeCodeExcludes(scope: ClaudeCodeInstructionScope): (path: string) => boolean {
  const project = join(scope.vault, CLAUDE_CODE_FOLDER);
  const patterns = [
    join(scope.settingsFolder, CLAUDE_CODE_SETTINGS_FILES[0]!),
    ...CLAUDE_CODE_SETTINGS_FILES.map((name) => join(project, name)),
  ].flatMap((path) => {
    const value = readClaudeCodeSettings(path)?.["claudeMdExcludes"];
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
  });
  const globs = patterns.map((pattern) => new Bun.Glob(slashed(pattern)));
  return (path) => {
    // The vault may be given through a linked folder; Claude Code sees the real one.
    const spellings = [path, join(realPathOf(dirname(path)), basename(path))].map(slashed);
    return globs.some((glob) => spellings.some((spelling) => glob.match(spelling)));
  };
}

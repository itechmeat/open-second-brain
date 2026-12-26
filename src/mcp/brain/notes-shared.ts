/**
 * The write plumbing the note tools share (task 3.19): the two
 * vocabularies a refused write speaks and the bridge between them, the
 * RPC code a surfaced fault maps to, the frontmatter argument's parser
 * with its template limits, and the fallback that turns a write-batch
 * failure into an MCP error. Split from `notes-tools.ts`.
 */

import {
  WriteRefusedError,
  NOTE_CONFIG_INVALID_CODE,
  WriteBatchError,
  PendingStageConflictError,
} from "../../core/paths/index.ts";
import type { FrontmatterMap, FrontmatterValue } from "../../core/text/index.ts";
import { nextCommandField } from "../../core/answers/next-step.ts";
import { WRITE_BINDING_REFUSED_CODE } from "../../core/brain/policy/write-binding/index.ts";
import { type FrontmatterChanges, isFrontmatterKey } from "../../core/vault.ts";
import { rethrowVaultFrozen } from "../frozen-refusal.ts";
import { rethrowVaultUnreadable } from "../vault-unreachable.ts";
import { MCPError } from "../protocol.ts";
import type { UpdateNoteOperation } from "../../core/brain/notes/index.ts";
import { INTERNAL_ERROR, INVALID_PARAMS, type JsonRpcErrorCode } from "../../core/serving/index.ts";

/**
 * The two vocabularies a refused write speaks, and the bridge between
 * them.
 *
 * A refusal has always carried TWO names for one concept: the surface
 * code in `data.code` (`write_binding`), which is snake_case because it
 * sits in the same enumeration as `invalid_path` and `excluded` and is
 * what a client branches on; and the advisory registry code
 * (`write-binding-refused`), which is kebab-case because that is the
 * registry's spelling and is what resolves the next command. Renaming
 * either would break the convention of the other, so instead the
 * relationship is made explicit: every refusal that HAS a registered
 * code reports it as `data.diagnostic_code` beside `data.code`, together
 * with the `next_command` it resolves to. An agent that received a code
 * can now find it, and `docs/mcp.md` documents both spellings.
 *
 * A surface code absent from this map has no registered advisory code -
 * stated by leaving it out, never by inventing one.
 */
export const DIAGNOSTIC_CODE_FOR_SURFACE_CODE: Readonly<Record<string, string>> = Object.freeze({
  write_binding: WRITE_BINDING_REFUSED_CODE,
  config_invalid: NOTE_CONFIG_INVALID_CODE,
});

/** Key under which a refusal reports the registry spelling of its code. */
export const DIAGNOSTIC_CODE_KEY = "diagnostic_code";

/**
 * The advisory fields a surface `code` contributes to an MCP error's
 * `data`, or nothing at all when the code has no registered exit.
 */
export function advisoryFields(code: string): Readonly<Record<string, unknown>> {
  const diagnosticCode = DIAGNOSTIC_CODE_FOR_SURFACE_CODE[code];
  if (diagnosticCode === undefined) return {};
  return Object.freeze({
    [DIAGNOSTIC_CODE_KEY]: diagnosticCode,
    ...nextCommandField(diagnosticCode),
  });
}

/**
 * Surface codes that are NOT the caller's fault. A malformed
 * `Brain/_brain.yaml` refuses every write on this surface no matter what
 * arguments arrive, and a target the process cannot read refuses this
 * one no matter how the request is rephrased - the path is right and the
 * host is what is broken. Reporting either as INVALID_PARAMS would send
 * the agent looking at its own request forever. Both are reported as an
 * INTERNAL_ERROR that is nonetheless typed and carries its details.
 * Frontmatter the scanner cannot round-trip joins them for the same
 * reason: the note on disk is what needs fixing, not the request. So does a
 * note another program changed meanwhile or still holds: the request was right.
 */
export const OPERATOR_FAULT_CODES: ReadonlySet<string> = new Set([
  "config_invalid",
  "target_unreadable",
  "target_frontmatter_lossy",
  "target_changed",
  "note_busy",
]);

/** JSON-RPC code for a refusal, split on whose fault the refusal is. */
export function rpcCodeFor(surfaceCode: string): JsonRpcErrorCode {
  return OPERATOR_FAULT_CODES.has(surfaceCode) ? INTERNAL_ERROR : INVALID_PARAMS;
}

/**
 * Template variable names are NOT frontmatter keys, and holding them to
 * the frontmatter key grammar would narrow a surface this change has no
 * business narrowing: a variable name never becomes a line of a file,
 * the template parser has its own name grammar, and an unmatched
 * placeholder is deliberately left intact so a typo surfaces in the
 * rendered note. Passing this keeps that arm byte-identical - only the
 * shared VALUE domain was ever meant to be shared.
 */
export const ANY_TEMPLATE_VARIABLE_NAME = (): boolean => true;

/**
 * Longest accepted body template. A template is a note skeleton, not a
 * payload; the rendered note is bounded separately by the artifact cap
 * that `strict` enforces.
 */
export const TEMPLATE_MAX_LEN = 32_768;

/**
 * Narrow an untrusted argument to a {@link FrontmatterMap}. Accepts a
 * plain object whose values are strings, numbers, booleans, or string
 * arrays (the frontmatter value domain); rejects anything else with
 * INVALID_PARAMS rather than silently dropping it. `tool` names the
 * calling surface and `field` the argument, so the rejection points at
 * the exact thing the caller got wrong - template variables share this
 * value domain deliberately rather than growing a second one.
 */
export function parseFrontmatterArg(
  value: unknown,
  tool: string,
  field = "frontmatter",
  isKeyLegal: (key: string) => boolean = isFrontmatterKey,
): FrontmatterMap | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new MCPError(INVALID_PARAMS, `${tool}: ${field} must be an object`);
  }
  // Prototype-free target + explicit rejection of prototype-mutating keys:
  // `frontmatter` is untrusted, and a `__proto__`/`constructor`/`prototype`
  // key with an array value would otherwise pollute the object prototype.
  //
  // The prototype triad is not the whole check. A key is also a line of
  // the file the emitter writes, so it is held to the grammar the
  // frontmatter scanner can read back - the same rule
  // `formatFrontmatter` enforces, applied here so the caller learns
  // WHICH argument was wrong instead of receiving the emitter's fault.
  // `FrontmatterKeyError` rejects the prototype triad too (none matches
  // the key grammar); the triad stays named because prototype pollution
  // and an unreadable key are different reasons to say no.
  const out: FrontmatterMap = Object.create(null) as FrontmatterMap;
  for (const [key, raw] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new MCPError(INVALID_PARAMS, `${tool}: invalid ${field} key "${key}"`);
    }
    if (!isKeyLegal(key)) {
      throw new MCPError(
        INVALID_PARAMS,
        `${tool}: ${field} key ${JSON.stringify(key)} is not a key this format can ` +
          "round-trip; use a letter or underscore followed by letters, digits, '_' or '-'",
      );
    }
    let coerced: FrontmatterValue;
    if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
      coerced = raw;
    } else if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
      coerced = raw.filter((item): item is string => typeof item === "string");
    } else {
      throw new MCPError(
        INVALID_PARAMS,
        `${tool}: ${field}.${key} must be a string, number, boolean, or string array`,
      );
    }
    out[key] = coerced;
  }
  return out;
}

type NoteEdit = NonNullable<UpdateNoteOperation["edit"]>;

/** {@link parseFrontmatterArg} for an update, where `null` removes a field. */
export function parseFrontmatterChangesArg(
  value: unknown,
  tool: string,
): FrontmatterChanges | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return parseFrontmatterArg(value, tool);
  }
  const removed = Object.entries(value).filter(([, sent]) => sent === null);
  const asked = Object.entries(value).map(([key, sent]) => [key, sent ?? ""]);
  return {
    ...parseFrontmatterArg(Object.fromEntries(asked), tool),
    ...Object.fromEntries(removed),
  };
}

/** The `expected_checksum` argument of a write to an existing note. */
export const EXPECTED_CHECKSUM_SCHEMA = Object.freeze({
  type: "string",
  pattern: "^[0-9a-f]{16}$",
  description:
    "The checksum brain_read_note or the last write returned. The write is refused as checksum_mismatch when the note is not at it any more.",
});

/** Read an `expected_checksum` argument. */
export function parseExpectedChecksumArg(value: unknown, tool: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !new RegExp(EXPECTED_CHECKSUM_SCHEMA.pattern).test(value)) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: 'expected_checksum' must be the 16 hexadecimal digits a read of the note returned`,
    );
  }
  return value;
}

/** What each mode of an edit of a part takes beside `text`. */
const EDIT_MODES = {
  replace_section: ["section"],
  insert_before: ["section"],
  insert_after: ["section"],
  prepend: [],
  replace_text: ["find", "expected_count"],
} as const satisfies Record<NoteEdit["mode"], ReadonlyArray<string>>;

/** The `edit` argument of an update, for the single tool and the batch. */
export const NOTE_EDIT_SCHEMA = Object.freeze({
  type: "object",
  description: "Change one part of the body, in place of content; every other byte stays.",
  properties: {
    mode: {
      type: "string",
      enum: Object.keys(EDIT_MODES),
      description:
        "The part and the change: a section, whose new text starts with its heading line; a place before or after one, or on top; or an exact text.",
    },
    section: {
      type: "string",
      description: "Heading, or the end of its path (Auth/Decisions), as brain_read_note takes it.",
    },
    find: { type: "string", description: "replace_text: the exact text to replace, everywhere." },
    expected_count: {
      type: "integer",
      minimum: 1,
      description:
        "replace_text: how many times find stands in the body; another number is refused.",
    },
    text: { type: "string", description: "The new text." },
  },
  required: ["mode", "text"],
  additionalProperties: false,
});

/** Read an `edit` argument; what does not belong to its mode is refused by name. */
export function parseNoteEditArg(value: unknown, tool: string): NoteEdit | undefined {
  if (value === undefined || value === null) return undefined;
  const refuse = (reason: string): MCPError =>
    new MCPError(INVALID_PARAMS, `${tool}: 'edit' ${reason}`);
  if (typeof value !== "object" || Array.isArray(value)) throw refuse("must be an object");
  const sent = value as Record<string, unknown>;
  const mode = sent["mode"];
  if (typeof mode !== "string" || !Object.hasOwn(EDIT_MODES, mode)) {
    throw refuse(`needs a 'mode', one of ${Object.keys(EDIT_MODES).join(", ")}`);
  }
  const taken: ReadonlyArray<string> = ["text", ...EDIT_MODES[mode as NoteEdit["mode"]]];
  const other = Object.keys(sent).find((key) => key !== "mode" && !taken.includes(key));
  if (other !== undefined) throw refuse(`of mode ${mode} takes no '${other}'`);
  for (const key of taken) {
    const wanted = key === "expected_count" ? "number" : "string";
    if (typeof sent[key] !== wanted) throw refuse(`of mode ${mode} needs '${key}', a ${wanted}`);
  }
  const { expected_count: expectedCount, ...edit } = sent;
  return { ...edit, ...(expectedCount !== undefined ? { expectedCount } : {}) } as NoteEdit;
}

/**
 * Map a core {@link WriteBatchError} onto a structured MCPError so the
 * agent gets a machine-readable rejection (`code`, offending `index`,
 * and the advisory code / next command when the state has one) instead
 * of opaque prose. `tool` prefixes the message. The JSON-RPC code splits
 * exactly as it does for a single note write - see {@link rpcCodeFor} -
 * so a batch and a one-shot report the same state the same way. Any
 * other error is a genuine I/O fault; wrap it in an INTERNAL_ERROR
 * MCPError (mirroring the fallback in {@link toolBrainCreateNote}) so
 * every write surface returns a consistent structured MCPError rather
 * than an opaque throw.
 */
export function writeBatchErrorToMcp(err: unknown, tool: string): MCPError {
  rethrowVaultFrozen(err);
  // A vault that is not there, or cannot be examined: the batch refused
  // for the machine's state, not for the operation.
  rethrowVaultUnreadable(err);
  if (err instanceof WriteBatchError) {
    return new MCPError(rpcCodeFor(err.code), `${tool}: ${err.message}`, {
      code: err.code,
      index: err.index,
      ...advisoryFields(err.code),
      ...err.details,
    });
  }
  // Write-side trust (Task 12): a permissions document rule denied one of
  // the batch's ops. Named code, the rule that decided, and the operator
  // exit - the batch aborted before any commit, so the refusal is the
  // whole answer.
  if (err instanceof WriteRefusedError) {
    return new MCPError(INVALID_PARAMS, `${tool}: ${err.message}`, {
      code: err.code,
      rule: err.rule,
      agent: err.agent,
      next_command: err.nextCommand,
    });
  }
  // A staged op retried while its first run is still pending: the queue
  // refuses by name, so the answer names the queue entry holding the
  // target instead of an internal error a caller would retry into.
  if (err instanceof PendingStageConflictError) {
    return new MCPError(INVALID_PARAMS, `${tool}: ${err.message}`, {
      code: err.code,
      existing_id: err.existingId,
      target: err.target,
    });
  }
  // An answer already shaped for the wire keeps its code.
  if (err instanceof MCPError) return err;
  return new MCPError(INTERNAL_ERROR, err instanceof Error ? err.message : String(err));
}

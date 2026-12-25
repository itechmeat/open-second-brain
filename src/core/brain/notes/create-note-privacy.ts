/**
 * The privacy verdict of one note create (`store/operation-privacy.ts`),
 * shared by the direct create writer and the write batch's `create_note`
 * operation so both judge a create by one rule.
 *
 * A create is private when the frontmatter it writes reserves the page as
 * private or makes it a staged rewrite of a private skill, when its path lies
 * in a private skill (the note is not there yet,
 * and carries no mark of its own), when its frontmatter, content or template
 * names a private page or carries a `<private>` region, when any other
 * caller-supplied field does, or when an enclosing operation is private. The
 * config path is a local setting: checked for a region, never judged as a
 * page reference.
 * The host's platform directories are a local setting of the call, not
 * note content: they stay out of the judged input.
 */

import { join } from "node:path";

import { fieldsReserve } from "../../store/dual-write-records.ts";
import {
  callerInput,
  opaqueFields,
  operationPrivacy,
  type OperationPrivacy,
  type PrivacyVerdict,
} from "../../store/operation-privacy.ts";
import { insideWithheldSkill } from "../../vault.ts";

/**
 * The fields of a create this judge reads by name, structurally; every
 * other field the caller passed is judged as content too.
 */
export interface JudgedCreate {
  readonly path: string;
  readonly frontmatter?: Readonly<Record<string, unknown>>;
  readonly content?: string;
  readonly storePrivate?: PrivacyVerdict;
  readonly platformDirsEnv?: unknown;
}

const CREATE_INPUT_OPAQUE: ReadonlySet<string> = opaqueFields("configPath");

/**
 * The single, memoised privacy verdict of creating a note from `input`. The
 * path is judged as the caller gave it: the envelope that may refuse it reads
 * the settings, and a refused note is never written. `ofSkill` answers whether
 * a file lies in a private skill, for a caller that asks about many.
 */
export function createNotePrivacy(
  vault: string,
  input: JudgedCreate,
  ofSkill?: (file: string) => boolean,
): OperationPrivacy {
  const { storePrivate, platformDirsEnv: _host, ...caller } = input;
  return operationPrivacy(vault, {
    target: () =>
      fieldsReserve(vault, input.frontmatter ?? {}) ||
      (ofSkill ?? insideWithheldSkill(vault))(join(vault, input.path)),
    content: [callerInput(caller, CREATE_INPUT_OPAQUE)],
    inherit: [storePrivate],
  });
}

/**
 * Whether a legacy permissions file holds deny rules no gate of this
 * machine reads the same way (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 3). The transition import of
 * a vault configured after the switch refuses to bind over such a file
 * (`store-migration/outcome.ts`), and the doctor's legacy-only check warns
 * about one (`doctor/permissions-check.ts`): both read the predicates here.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { canonicalJson } from "../../../integrity/index.ts";
import { PERMISSIONS_SETTING_LABEL } from "./document-source.ts";
import {
  loadPermissionsDocument,
  parsePermissionsDocumentText,
  PERMISSIONS_DOCUMENT_REL,
  PermissionsDocumentError,
  type PermissionWarningSink,
} from "./document.ts";
import type { PermissionsDocument } from "../../../paths/index.ts";

/** Whether one verdict table holds a deny. */
function denies(verdicts: Readonly<Record<string, unknown>>): boolean {
  return Object.values(verdicts).includes("deny");
}

/** Whether `document` denies anything: its default, a role, an agent, or one entry. */
function deniesAnything(document: PermissionsDocument): boolean {
  if (document.default_action === "deny") return true;
  if (Object.values(document.roles).some(denies)) return true;
  if (Object.values(document.agents).some(denies)) return true;
  return document.entries.some((e) => e.verdict === "deny");
}

/** The parsed document's rules, comparable across texts that differ only in layout. */
function sameRules(a: PermissionsDocument, b: PermissionsDocument): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** Whether `legacy` holds deny rules and `stored` is not a document of the same rules. */
export function denyRulesOutside(
  legacy: PermissionsDocument | null,
  stored: string | null,
  warnSink: PermissionWarningSink,
): boolean {
  if (legacy === null || !deniesAnything(legacy)) return false;
  return stored === null || !sameStored(stored, legacy, warnSink);
}

/**
 * Whether the legacy `Brain/_permissions.yaml` of `vault` holds deny rules
 * the stored document (`stored`, the setting's text or null) does not
 * hold the same way: the conflict the transition import of a vault
 * configured after the switch refuses to bind over. A file that cannot be
 * parsed counts as a conflict unless the setting holds its exact text
 * (fail closed: its rules cannot be compared).
 */
export function legacyPermissionsConflict(
  vault: string,
  stored: string | null,
  warnSink: PermissionWarningSink,
): boolean {
  const path = join(vault, ...PERMISSIONS_DOCUMENT_REL.split("/"));
  if (!existsSync(path)) return false;
  let legacy: PermissionsDocument | null;
  try {
    legacy = loadPermissionsDocument(vault, warnSink).document;
  } catch (err) {
    if (!(err instanceof PermissionsDocumentError)) throw err;
    return stored === null || stored !== readText(path);
  }
  return denyRulesOutside(legacy, stored, warnSink);
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Whether the stored text parses to the same rules as `legacy`. */
function sameStored(
  stored: string,
  legacy: PermissionsDocument,
  warnSink: PermissionWarningSink,
): boolean {
  try {
    return sameRules(
      parsePermissionsDocumentText(stored, PERMISSIONS_SETTING_LABEL, warnSink),
      legacy,
    );
  } catch (err) {
    if (!(err instanceof PermissionsDocumentError)) throw err;
    return false;
  }
}

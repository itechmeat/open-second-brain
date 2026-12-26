/**
 * Is the permissions document readable, and does it leave this machine's
 * agent a write?
 *
 * Absent raises nothing: no document is the default posture and every
 * gate proceeding as before is the CORRECT reading of a file the operator
 * never wrote. Present but unreadable is the opposite - a trust policy
 * that exists and is not in force, with every gate failing closed until
 * it is repaired. That asymmetry is the whole reason the loader refuses
 * instead of degrading, and this check is what makes the refusal visible
 * on the one surface an operator runs to find out what is wrong.
 *
 * The message carries the loader's field-named error verbatim: the
 * repair is an edit to the YAML at the field it names, and `show` re-
 * derives the same error after each edit - which is exactly why the
 * registered exit is `o2b brain permissions show`.
 *
 * A readable document gets one more question, the design's foot-gun note
 * on `default_action: deny`: does the document deny the LOCALLY
 * configured agent the write action? The policy is in force and may be
 * working exactly as written - a deliberately read-only agent - but the
 * one-agent document that denies everything else by construction lands
 * here too, and `show`'s dry-run decision table is where the operator
 * sees which of the two it is before the first refusal tells them.
 * The resolution is the gate's own: the same subject the write
 * disposition falls back to (`via: "config"`), the blanket (target-less)
 * `write` action, the same precedence table - so the finding fires only
 * when a real write from this machine would actually be refused.
 */

import { resolvePermission } from "../../paths/index.ts";
import { join } from "node:path";

import { OWNER_STATEMENT_FLAG } from "../../store/constants.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import { StoreUnavailableError } from "../../store/read/protection-store.ts";
import { storeOpenFailureDetail, withholdsPrivate } from "./store-check.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorCheck, DoctorCheckContext, DoctorFindings, DoctorPolicy } from "./check.ts";

/** A permissions document that was read and is not absent. */
type PermissionsDocument = NonNullable<
  ReturnType<DoctorPolicy["loadPermissionsDocument"]>["document"]
>;

export const PERMISSIONS_UNREADABLE_CODE = "permissions-unreadable";

/** A readable document that denies the locally configured agent's write. */
export const PERMISSIONS_AGENT_DENIED_CODE = "permissions-agent-denied";

/**
 * Whether the gates read the shared setting: it holds an operator value, or
 * its stream cannot be read (the gates then fail closed on the setting, and
 * the document check reports that as unreadable).
 */
function settingInForce(
  configPath: string | undefined,
  policy: Pick<DoctorPolicy, "PermissionsDocumentError" | "storedPermissionsText">,
): boolean {
  try {
    return policy.storedPermissionsText(configPath) !== null;
  } catch (err) {
    if (!(err instanceof policy.PermissionsDocumentError)) throw err;
    return true;
  }
}

export const permissionsDocumentCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    // Where the gates read the document on this machine: the shared
    // setting, or the legacy file on an unswitched machine that has none.
    const fromSetting = settingInForce(ctx.configPath, ctx.policy);
    const where = fromSetting
      ? ctx.policy.PERMISSIONS_SETTING_LABEL
      : ctx.policy.PERMISSIONS_DOCUMENT_REL;
    const at = fromSetting
      ? ctx.policy.PERMISSIONS_SETTING_LABEL
      : join(ctx.vault, ...ctx.policy.PERMISSIONS_DOCUMENT_REL.split("/"));
    let document: PermissionsDocument;
    try {
      const loaded = ctx.policy.loadPermissionsDocumentForAt(
        ctx.vault,
        ctx.configPath,
        ctx.host.permissionWarningSinkFor(ctx.vault, ctx.configPath),
      );
      if (loaded.document === null) return;
      document = loaded.document;
    } catch (err) {
      // A non-document failure is not this check's finding; the pass's
      // fail-soft wrapper records those its own way.
      if (!(err instanceof ctx.policy.PermissionsDocumentError)) throw err;
      // The loader's error carries the `protectionStore` reason as its
      // cause; its text holds only the reach-safe twin. Below local
      // reach the finding keeps its code and the source it names
      // (`where`) and redacts the cause the way the store check's own
      // findings are (`storeOpenFailureDetail`). At local reach the
      // operator's own doctor reads the cause itself, whose message
      // names the held partition's file and the remedy.
      const cause = err.cause instanceof StoreUnavailableError ? err.cause : null;
      const detail =
        cause === null
          ? err.message
          : withholdsPrivate(ctx)
            ? storeOpenFailureDetail(cause, cause.root, ctx)
            : cause.message;
      out.issues.push({
        severity: "error",
        code: PERMISSIONS_UNREADABLE_CODE,
        path: at,
        message:
          `${where} could not be read, so its policy is not in force and ` +
          `every gate fails closed until it is repaired (${detail})`,
      } satisfies DoctorIssue);
      return;
    }
    // The gate's own default subject, resolved the way the runtime resolves
    // it: an explicitly-invoked config path decides, otherwise the same
    // default discovery the write lanes fall back to.
    const agent = ctx.host.resolveAgentName(ctx.configPath);
    const decision = resolvePermission(document, { agent, via: "config" }, "write");
    if (decision.verdict !== "deny") return;
    out.issues.push({
      severity: "warning",
      code: PERMISSIONS_AGENT_DENIED_CODE,
      path: at,
      message:
        `${where} denies the locally configured agent ${JSON.stringify(agent)} ` +
        `the write action (rule ${decision.source}), so every write this agent attempts is ` +
        `refused while the document stands. Deliberate for a read-only agent; a surprise if ` +
        `not. Review the effective decisions: o2b brain permissions show`,
    } satisfies DoctorIssue);
  },
};

/** Deny rules that live only in a legacy file no reader of this machine sees. */
export const PERMISSIONS_LEGACY_ONLY_CODE = "permissions-legacy-only";

/**
 * Does a legacy `Brain/_permissions.yaml` hold deny rules that no gate of
 * this machine reads? The gates read the `permissions.document` shared
 * setting (the migration imports the file into it) and fall back to the
 * file only on an unswitched machine where the setting is not set. A file
 * with deny rules the gates do not read (never imported, or edited after
 * the import) is a policy the operator believes is in force and is not,
 * and it leaves with the legacy tree at removal. Silent when the gates
 * read the file, when the setting holds the same rules, and for a file
 * that cannot be parsed (`permissions show` names its fault).
 */
export const permissionsLegacyOnlyCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    let legacy: PermissionsDocument | null;
    try {
      legacy = ctx.policy.loadPermissionsDocument(
        ctx.vault,
        ctx.host.permissionWarningSinkFor(ctx.vault, ctx.configPath),
      ).document;
    } catch (err) {
      if (!(err instanceof ctx.policy.PermissionsDocumentError)) throw err;
      return;
    }
    let stored: string | null;
    try {
      stored = ctx.policy.storedPermissionsText(ctx.configPath);
    } catch (err) {
      // An unreadable settings stream is the document check's finding.
      if (!(err instanceof ctx.policy.PermissionsDocumentError)) throw err;
      return;
    }
    if (
      !ctx.policy.denyRulesOutside(
        legacy,
        stored,
        ctx.host.permissionWarningSinkFor(ctx.vault, ctx.configPath),
      )
    )
      return;
    if (stored === null && !isStoreOnly({ vault: ctx.vault, configPath: ctx.configPath })) return;
    out.issues.push({
      severity: "warning",
      code: PERMISSIONS_LEGACY_ONLY_CODE,
      path: join(ctx.vault, ...ctx.policy.PERMISSIONS_DOCUMENT_REL.split("/")),
      message:
        `${ctx.policy.PERMISSIONS_DOCUMENT_REL} holds deny rules no gate of this machine reads: the gates ` +
        `read the ${ctx.policy.PERMISSIONS_SETTING_LABEL}, which ` +
        `${stored === null ? "is not set" : "holds a different document"}. The file leaves ` +
        "with the legacy tree. To keep the rules in force, the owner sets them: o2b brain settings set " +
        `permissions.document "$(cat ${ctx.policy.PERMISSIONS_DOCUMENT_REL})" ${OWNER_STATEMENT_FLAG}`,
    } satisfies DoctorIssue);
  },
};

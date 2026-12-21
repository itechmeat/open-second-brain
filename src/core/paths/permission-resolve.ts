/**
 * The pure permissions resolver and its document types. Every gate resolves
 * a document through {@link resolvePermission} so which rule decided an
 * action has one answer. The file reads nothing and starts nothing.
 */

/** What a rule says about one action. Deny wins every tie. */
export type PermissionVerdict = "allow" | "ask" | "deny";

/** What a rule is about: the two write lanes and the owner-stamp lane. */
export type PermissionAction = "write" | "ingest" | "owner_write";

/**
 * The canonical form of a rule target: Windows separators and `.`-dot
 * segments folded away, then the canonical note identity normalized to NFC.
 */
export function canonicalPermissionTarget(target: string): string {
  const folded = target
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
  return folded.normalize("NFC");
}

/** One target-scoped exception or blanket rule the operator wrote. */
export interface PermissionEntry {
  id: string;
  agent?: string;
  role?: string;
  action: PermissionAction;
  target?: string;
  verdict: PermissionVerdict;
}

/**
 * The parsed document. `default_action` is required, so a document is always
 * a closed world the operator spelled.
 */
export interface PermissionsDocument {
  version: 1;
  default_action: PermissionVerdict;
  roles: Record<string, Partial<Record<PermissionAction, PermissionVerdict>>>;
  agents: Record<
    string,
    {
      role?: string;
      write?: PermissionVerdict;
      ingest?: PermissionVerdict;
      owner_write?: PermissionVerdict;
    }
  >;
  entries: PermissionEntry[];
  ledger?: { record_allows?: boolean };
}

/** Who is asking. The credential path is carried, never inspected. */
export interface PermissionSubject {
  agent: string;
  via: "token" | "config" | "operator";
}

/** One resolved answer, ready for a ledger row. */
export interface PermissionDecision {
  verdict: PermissionVerdict;
  /** `entry:<id>` | `agent:<name>` | `role:<name>` | `default`. */
  source: string;
  reason: string;
}

/** Deny sorts before ask before allow at equal specificity. */
const VERDICT_TIGHTNESS: Record<PermissionVerdict, number> = { deny: 0, ask: 1, allow: 2 };

function roleOf(doc: PermissionsDocument, agent: string): string | undefined {
  return doc.agents[agent]?.role;
}

function entryMatches(
  doc: PermissionsDocument,
  entry: PermissionEntry,
  subject: PermissionSubject,
  action: PermissionAction,
  target: string | undefined,
): boolean {
  if (entry.action !== action) return false;
  if (entry.agent !== undefined) {
    if (entry.agent !== subject.agent) return false;
  } else if (entry.role !== undefined) {
    if (entry.role !== roleOf(doc, subject.agent)) return false;
  }
  if (entry.target !== undefined) {
    if (target === undefined) return false;
    if (canonicalPermissionTarget(entry.target) !== canonicalPermissionTarget(target)) return false;
  }
  return true;
}

function entryDecision(entry: PermissionEntry): PermissionDecision {
  return {
    verdict: entry.verdict,
    source: `entry:${entry.id}`,
    reason: entry.target === undefined ? `entry ${entry.id}` : `target-scoped entry ${entry.id}`,
  };
}

/**
 * Resolve one permission. Never throws on a well-formed document: an
 * unmentioned subject and action resolve to `default_action`.
 */
export function resolvePermission(
  doc: PermissionsDocument,
  subject: PermissionSubject,
  action: PermissionAction,
  target?: string,
): PermissionDecision {
  const matching = doc.entries
    .filter((entry) => entryMatches(doc, entry, subject, action, target))
    .map((entry, order) => ({
      entry,
      order,
      scoped: entry.target !== undefined ? 0 : 1,
      tightness: VERDICT_TIGHTNESS[entry.verdict],
    }))
    .toSorted((a, b) => a.scoped - b.scoped || a.tightness - b.tightness || a.order - b.order);
  if (matching.length > 0) return entryDecision(matching[0]!.entry);

  const override = doc.agents[subject.agent]?.[action];
  if (override !== undefined) {
    return { verdict: override, source: `agent:${subject.agent}`, reason: "agent override" };
  }

  const role = roleOf(doc, subject.agent);
  if (role !== undefined) {
    const mapped = doc.roles[role]?.[action];
    if (mapped !== undefined) {
      return { verdict: mapped, source: `role:${role}`, reason: "role mapping" };
    }
  }

  return { verdict: doc.default_action, source: "default", reason: "default_action" };
}

/**
 * Whether this hook runs in a declared child session, for the lanes that
 * speak to the owner's own session. The variable is looked at first, so a
 * session without it loads nothing for the question; what its value means is
 * decided in `core/runtime`.
 */

type Runtime = typeof import("../../src/core/runtime/index.ts");
export type SessionRole = Awaited<ReturnType<Runtime["loadSessionRole"]>>;

/** What `core/runtime` says of a child when this session is one, else `null`. */
export async function childSession(): Promise<SessionRole | null> {
  if (process.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === undefined) return null;
  const { loadSessionRole } = await import("../../src/core/runtime/index.ts");
  const role = await loadSessionRole();
  return role.isChildSession() ? role : null;
}

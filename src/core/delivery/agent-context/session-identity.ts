/**
 * The session a record was written in (owner check of concurrent agents):
 * the identity and stamp facts now live in the kernel `core/text` module,
 * and the own-record rule stays here.
 */

export {
  CLAUDE_CODE_SESSION_ENV,
  SESSION_ENV,
  SESSION_FIELD,
  recordSessionOf,
  sessionKey,
  sessionStamp,
  writerSessionKey,
} from "../../text/index.ts";

/**
 * Whether a record is this session's own: same device and agent name,
 * and either the record names no session or it names this one.
 */
export function isOwnRecord(
  row: { readonly device: string; readonly agent: string },
  recordSession: string | undefined,
  self: { readonly device: string; readonly agent: string; readonly session: string },
): boolean {
  if (row.device !== self.device || row.agent !== self.agent) return false;
  return recordSession === undefined || recordSession === self.session;
}

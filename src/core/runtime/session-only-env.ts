/**
 * Variables that name one session, its agent or its secret, and never the
 * shared process: whoever starts the shared process removes them from the
 * environment it starts it with (the forwarder, `native/forward/o2b-forward.c`,
 * which lists the same names; a test holds them equal; the launcher and the
 * watch service's detached start), so the first
 * session's identity is not the process's own, outside every connection
 * and in every child it starts. Each connection still brings its own.
 */
export const SHARED_SESSION_ONLY_ENV: readonly string[] = Object.freeze([
  "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
  "OPEN_SECOND_BRAIN_SESSION_ID",
  "CLAUDE_CODE_SESSION_ID",
  "OPEN_SECOND_BRAIN_SESSION_ROLE",
  "OPEN_SECOND_BRAIN_LANE_ID",
  "OPEN_SECOND_BRAIN_WORK_ID",
  "VAULT_AGENT_NAME",
]);

/**
 * The line to a main session that starts an agent host headless without
 * saying whose session that is (change lighter-faster-context, design D8).
 * The product never guesses the role of a session, so the launcher is told of
 * the variable where it starts one: once per session, and never as a reason
 * to refuse the call.
 *
 * The commands are the table of `core/install`; the shell's grammar is the
 * one of `./detect.ts`, so a host that a command only names (a search, an
 * `echo`, a commit message, a data here-document) is no start. Not seen: a
 * start inside a script file, by a word the shell computes, through a package
 * runner's package name, or in the text of a Windows shell.
 *
 * Loaded only once the command names a host. Without a session id, a vault
 * or a store, or when the session's hook state cannot be written, there is
 * no line: one that cannot be remembered would come back at every start.
 */
import { causeIn } from "./detect.ts";
import { resolveHookTarget } from "./hook-vault.ts";
import { isRealSessionId, LEDGER_TTL_MS } from "./injection-ledger.ts";
import { updateHookState } from "./session-state.ts";

const SESSION_ROLE_ENV = "OPEN_SECOND_BRAIN_SESSION_ROLE";
const LEDGER_KEY_HEADLESS_START = "o2b.headless_start.told";

export const HEADLESS_START_LINE =
  "If the agent session this command starts works for you, set " +
  `${SESSION_ROLE_ENV}=child in its environment: it then gets the rules without the ` +
  "owner's board, the reminders and the tools that write, and reports to you alone. Read its " +
  "report and tell the owner the outcome. Without the variable it answers to the owner itself. " +
  "This is said once per session.";

/** Records that this session is told; false when it was told before or the record cannot be written. */
function firstOfSession(sessionId: string): boolean {
  const target = resolveHookTarget();
  if (target === null) return false;
  const outcome = updateHookState(target.vault, sessionId, (state, now) => {
    const told = state[LEDGER_KEY_HEADLESS_START] !== undefined;
    state[LEDGER_KEY_HEADLESS_START] = { expiresAt: now + LEDGER_TTL_MS, data: {} };
    return { state, result: !told };
  });
  return outcome.status === "ok" && outcome.result;
}

/** Whether the words from `at` on put a variable into the environment of what follows, or take it out. */
const exportsAt = (words: Words, at: number): boolean =>
  /^(?:export|unset)$/.test(words[at]!.value) ||
  (/^(?:declare|typeset)$/.test(words[at]!.value) && /^-\w*x/.test(words[at + 1]?.value ?? ""));

/** The variable as a word that sets or takes it away: `NAME=...`, `NAME`, or `-u NAME` of `env` joined. */
const ROLE_WORD_RE = new RegExp(`^(?:-u|--unset=)?${SESSION_ROLE_ENV}(?:=|$)`);
/** The same as PowerShell writes it. */
const ROLE_POWERSHELL_RE = new RegExp(`^\\$env:${SESSION_ROLE_ENV}(?:=|$)`, "i");

type Matcher = Parameters<typeof causeIn>[1];
type Words = Parameters<Matcher["verb"]>[0];

/**
 * Whether `command`, read by the shell's grammar, starts a host headless
 * without saying whose session it is. Said is what reaches the start: the
 * variable set or taken away in front of the command or of the shell that
 * runs it, or exported before it. The name in a prompt or for another
 * command says nothing.
 */
async function startsUndeclared(command: string): Promise<boolean> {
  const { openInstall } = await import("../../src/core/install/index.ts");
  const { headlessHostOf } = await openInstall().headless();
  let starts = false;
  let exported = false;
  const says = (words: Words): boolean => words.some((word) => ROLE_WORD_RE.test(word.value));
  const matcher = (declared: boolean): Matcher => ({
    verb: (words, at) => {
      const here = words[at];
      if (here === undefined) return null;
      exported ||= exportsAt(words, at)
        ? says(words.slice(at + 1))
        : ROLE_POWERSHELL_RE.test(here.value);
      if (declared || exported || says(words.slice(0, at))) return null;
      starts ||= headlessHostOf(words.slice(at).map((word) => word.value)) !== null;
      return starts ? { words: "", computed: false, at: null } : null;
    },
    inside: (words, at) => matcher(declared || says(words.slice(0, at))),
    windows: () => null,
    name: "a headless start",
  });
  causeIn(command, matcher(false));
  return starts;
}

/** The line for `command` in this session, or null. */
export async function headlessStartLine(
  command: string,
  sessionId: unknown,
): Promise<string | null> {
  if (!isRealSessionId(sessionId)) return null;
  return (await startsUndeclared(command)) && firstOfSession(sessionId)
    ? HEADLESS_START_LINE
    : null;
}

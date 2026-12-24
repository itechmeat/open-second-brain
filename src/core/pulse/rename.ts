/**
 * The rename of a project's letters (design D3; spec `pulse-board` "Only
 * the owner's word renames letters", "Answers, reasons, labels and work
 * lines are bounded").
 *
 * The owner renames any project with the command
 * `o2b brain pulse rename <old> <new>` (human authority, no quote). An
 * agent renames its own project through a `rename` change: with `quote`
 * it relays the owner's request, and the server finds the quote in an
 * owner's turn of the calling session by the check the task board applies
 * to a relayed request (`locateQuote`, then `checkTurnsQuote` on the
 * turn it stands in: at least two words, no board identity, a turn the
 * owner wrote, not one the host, a model or a sub-agent wrote into the
 * user's role), with the letters standing as a word of their own in the
 * quote and in that turn as the owner typed it; a quote that is not found
 * so, or one given on a host whose session log cannot be read, is refused
 * `invalid` naming `quote`, since an agent must not claim the owner's
 * words. Without `quote` the rename is the agent's own: it is recorded on
 * the agent's authority with no quote.
 *
 * {@link readCallerTranscript} reads the calling session's log where the
 * host names it to its server: Claude Code gives a server it starts the
 * session id, and the log is `<id>.jsonl` in a project folder of the
 * profile's `projects` folder or of an extra root the machine names
 * (`claude_session_roots` or its environment twin), the roots every other
 * reader of session logs walks. Every other host gives no log to read, so
 * a quote cannot be found there and an agent's rename is its own.
 *
 * {@link planRename} checks a rename against the folded board: letters of
 * the right shape; a project of the old letters (the command) or the
 * caller's own (the agent); letters no other project holds or held, else
 * refused naming that project; the same letters record nothing. The
 * record is `pulse-rename` `{ project_id, letters, was, quote }`; the fold
 * applies it (`projects.ts`).
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { CLAUDE_CODE_SESSION_ENV } from "../text/index.ts";
import type { SessionHost } from "../paths/index.ts";
import type { SessionIntakeSource, SessionTurnsRead } from "../board/index.ts";
import { claudeSessionRootsSetting } from "../paths/index.ts";
import {
  PULSE_OUTSIDE_GROUP,
  PULSE_QUOTE_MAX,
  PULSE_RENAME_KIND,
  type PulseAuthority,
} from "./constants.ts";
import type { PulseFold } from "./fold.ts";
import type { PulseHostFacts } from "./host-facts.ts";
import type { ChangeRefusal, PlannedRecord, PulseChangeInput } from "./change-context.ts";
import { ownerRenameCommand } from "./owner-command.ts";
import type { FoldedProject } from "./projects.ts";
import type { PulseQuoteOperations } from "./quote-operations.ts";
import { isPulseLetters } from "./records.ts";
import { requireMembers, rethrowMissingOperation } from "./view-operations.ts";

export type { SessionTurnsRead };

/** What a refused quote tells the agent about the rename it may record itself. */
const OWN_RENAME_HINT = "send the rename without quote to record it as your own";

/** A session id that names a file: letters, digits, dots, hyphens and underscores, not only dots. */
const SESSION_FILE_ID_RE = /^(?!\.+$)[A-Za-z0-9._-]{1,128}$/;

/**
 * The log of the calling session, read through the session adapters:
 * for a server started for Claude Code (`harness` `claude-code`), the file
 * `<id>.jsonl` of the session its environment names, in a project folder
 * of a Claude Code profile's `projects` folder or of an extra root the
 * machine config at `configPath` (absent: the one this process finds) or
 * `env` names. `null` for any other host, a session it names no file of,
 * or a log no adapter reads.
 */
export async function readCallerTranscript(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly harness: string | null;
  readonly home: string;
  readonly configPath?: string;
  readonly sessions: SessionHost;
  readonly quotes: Pick<PulseQuoteOperations, "readSessionTurns">;
  readonly host: Pick<PulseHostFacts, "config" | "claudeSessionRoots">;
}): Promise<SessionTurnsRead | null> {
  requireMembers("readCallerTranscript", input, ["env", "home", "sessions"]);
  requireMembers("readCallerTranscript", input.sessions, ["detectAdapterFromHead"]);
  requireMembers("readCallerTranscript", input.quotes, ["readSessionTurns"]);
  requireMembers("readCallerTranscript", input.host, ["config", "claudeSessionRoots"]);
  if (input.harness !== "claude-code") return null;
  const id = input.env[CLAUDE_CODE_SESSION_ENV]?.trim() ?? "";
  if (!SESSION_FILE_ID_RE.test(id)) return null;
  const roots = await input.host.claudeSessionRoots({
    home: input.home,
    env: input.env,
    claudeSessionRoots: extraSessionRoots(input.env, input.configPath, input.host),
  });
  const path = sessionLogPath(roots, `${id}.jsonl`);
  return path === null ? null : await input.quotes.readSessionTurns(path, input.sessions);
}

/**
 * The extra Claude Code roots of the machine: the config's
 * `claude_session_roots` and its environment twin in `env` (the
 * environment wins). A config that cannot be read leaves the twin alone in
 * force, as for every other reader of session logs.
 */
function extraSessionRoots(
  env: Readonly<Record<string, string | undefined>>,
  configPath: string | undefined,
  host: Pick<PulseHostFacts, "config">,
): ReadonlyArray<string> {
  try {
    return claudeSessionRootsSetting(host.config(configPath).data, env).roots;
  } catch (err) {
    rethrowMissingOperation(err);
    return claudeSessionRootsSetting({}, env).roots;
  }
}

/** The first regular file named `name` in a folder of one of `roots`, or `null`. */
function sessionLogPath(roots: ReadonlyArray<string>, name: string): string | null {
  for (const root of roots) {
    let folders: string[];
    try {
      folders = readdirSync(root);
    } catch {
      continue;
    }
    for (const folder of folders) {
      const path = join(root, folder, name);
      try {
        if (existsSync(path) && statSync(path).isFile()) return path;
      } catch {
        // A file that cannot be stated is not read.
      }
    }
  }
  return null;
}

/** Refuse, by name, a transcript that comes without the operations its quotes are checked with. */
export function requirePulseQuoteOperations(
  operation: string,
  quotes: PulseQuoteOperations | undefined,
): PulseQuoteOperations {
  requireMembers(operation, quotes, ["locateQuote", "checkTurnsQuote"]);
  return quotes!;
}

/**
 * The owner's turns of `transcript` that `quote` stands in, by the task
 * board's check of a relayed request, newest first, as the owner typed
 * them; or why there is none. The check reads past Markdown, white space
 * runs and quote variants, so a value the relay carries (a name, letters)
 * is looked for in these texts, never in the agent's quote alone (second
 * review of change pulse-project-names, finding 2).
 */
export function ownerQuoteTurns(
  quote: string,
  transcript: SessionTurnsRead | null | undefined,
  operations: PulseQuoteOperations | undefined,
): { readonly problem: string } | { readonly turns: ReadonlyArray<string> } {
  if (transcript === null || transcript === undefined) {
    return {
      problem:
        "the log of this session cannot be read on this host, so the owner's words cannot be " +
        `found; only the owner's command ${ownerRenameCommand("<old>", "<new>")} renames here`,
    };
  }
  const { locateQuote, checkTurnsQuote } = requirePulseQuoteOperations(
    "ownerQuoteTurns",
    operations,
  );
  const source: SessionIntakeSource = {
    kind: "session",
    session: "",
    turns: transcript.turns,
    adapter: transcript.adapter,
    lineageRoot: null,
  };
  let first: string | null = null;
  const turns: string[] = [];
  for (const turn of transcript.turns.toReversed()) {
    if (turn.role !== "user" || locateQuote(quote, turn.text) === null) continue;
    const checked = checkTurnsQuote({ quote, turn: turn.index, role: "user" }, source, "mcp");
    if ("quote" in checked) turns.push(turn.text);
    else first ??= checked.message;
  }
  if (turns.length > 0) return { turns };
  return { problem: first ?? `"${quote}" stands in none of the owner's turns of this session` };
}

/**
 * Why `quote` is no word of the owner in `transcript`, or `null` when an
 * owner's turn holds it and the task board's check of a relayed request
 * passes on that turn.
 */
export function ownerQuoteProblem(
  quote: string,
  transcript: SessionTurnsRead | null | undefined,
  operations: PulseQuoteOperations | undefined,
): string | null {
  const found = ownerQuoteTurns(quote, transcript, operations);
  return "problem" in found ? found.problem : null;
}

/** Whether `text` holds `letters` as a word of its own: no letter or digit right before or after. */
function holdsLetters(text: string, letters: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${letters}(?![\\p{L}\\p{N}])`, "u").test(
    text.normalize("NFC"),
  );
}

/** What a rename does: a refusal, or its records and the letters it gives. */
export type RenamePlan =
  | { readonly refusal: ChangeRefusal }
  | {
      readonly refusal: null;
      readonly outcome: "recorded" | "already_recorded";
      readonly letters: string;
      /** The canonical id of the renamed project. */
      readonly project: string;
      readonly records: ReadonlyArray<PlannedRecord>;
    };

/** The project of a key or of the letters it holds now. */
function projectOf(view: PulseFold, named: string): FoldedProject | undefined {
  const projects = [...view.projects.values()];
  return projects.find((p) => p.letters === named) ?? view.projects.get(named);
}

/**
 * Plan a rename at `index` against the working copy `view` (design D3).
 * The owner's (`human`) names the project by its letters or key in
 * `from`; an agent's renames its caller's project `group`, on its own
 * authority, or relaying the owner's words in `quote`, found in `transcript`.
 */
export function planRename(
  ctx: {
    readonly view: PulseFold;
    readonly group: string | null;
    readonly authority: PulseAuthority;
    readonly transcript?: SessionTurnsRead | null;
    readonly quotes?: PulseQuoteOperations;
  },
  change: PulseChangeInput,
  index: number,
): RenamePlan {
  const refuse = (
    field: string,
    message: string,
    ownerCommand?: string,
  ): { readonly refusal: ChangeRefusal } => ({
    refusal: {
      index,
      action: "rename",
      number: null,
      reason: "invalid",
      field,
      message,
      ...(ownerCommand !== undefined ? { owner_command: ownerCommand } : {}),
    },
  });
  const letters = change["letters"];
  if (!isPulseLetters(letters)) {
    return refuse(
      "letters",
      `letters must be two to four lower-case letters and digits, the last a letter, and not q, not ${JSON.stringify(letters ?? null)}`,
    );
  }
  const agent = ctx.authority === "agent";
  // An agent's rename with a quote relays the owner's words; without one it
  // is the agent's own, recorded on its authority with no quote.
  const given = agent ? change["quote"] : undefined;
  const quote = given === undefined || given === null ? null : given;
  if (quote !== null) {
    if (typeof quote !== "string" || quote.trim() === "" || [...quote].length > PULSE_QUOTE_MAX) {
      return refuse(
        "quote",
        `quote must be the owner's own words asking for the rename, 1 to ${PULSE_QUOTE_MAX} characters; ${OWN_RENAME_HINT}`,
      );
    }
  }
  let project: FoldedProject | undefined;
  if (agent) {
    if (ctx.group === null || ctx.group === PULSE_OUTSIDE_GROUP)
      return refuse("letters", "outside projects keeps its letters q; only a project is renamed");
    project = ctx.view.projects.get(ctx.group);
    if (project === undefined)
      return refuse(
        "letters",
        `project ${ctx.group} has no letters yet; it gets them with its first item`,
      );
  } else {
    const from = typeof change["from"] === "string" ? change["from"] : "";
    project = projectOf(ctx.view, from);
    if (project === undefined)
      return refuse("from", `no project of the pulse board holds the letters or the key ${from}`);
  }
  if (letters === project.letters) {
    return {
      refusal: null,
      outcome: "already_recorded",
      letters,
      project: project.id,
      records: [],
    };
  }
  const holder = [...ctx.view.projects.values()].find(
    (p) => p.key !== project.key && (p.letters === letters || p.former.includes(letters)),
  );
  if (holder !== undefined) {
    return refuse("letters", `the letters ${letters} are project ${holder.key}'s`);
  }
  if (agent && quote !== null) {
    const cmd = ownerRenameCommand(project.letters, letters);
    const found = ownerQuoteTurns(quote, ctx.transcript, ctx.quotes);
    if ("problem" in found) {
      return refuse("quote", `${found.problem}; ${OWN_RENAME_HINT}. Owner command: ${cmd}`, cmd);
    }
    // The letters as the owner typed them, in the quote and in a turn it stands in.
    if (!holdsLetters(quote, letters) || !found.turns.some((text) => holdsLetters(text, letters))) {
      return refuse(
        "quote",
        `the owner's words in quote must hold the letters ${letters} as they are written; ${OWN_RENAME_HINT}. Owner command: ${cmd}`,
        cmd,
      );
    }
  }
  return {
    refusal: null,
    outcome: "recorded",
    letters,
    project: project.id,
    records: [
      {
        kind: PULSE_RENAME_KIND,
        body: { project_id: project.id, letters, was: project.letters, quote },
      },
    ],
  };
}

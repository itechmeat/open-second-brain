/**
 * The hooks of a build as its own `hooks/hooks.json` declares them, and
 * how a host starts them: all hooks of an event at once, each with the
 * payload on its standard input.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { projectFolder, type Place } from "./place.ts";

export interface HookPayload {
  readonly hook_event_name: string;
  readonly session_id: string;
  readonly [field: string]: unknown;
}

interface HookGroup {
  readonly matcher?: string;
  readonly hooks: readonly { readonly command: string; readonly async?: boolean }[];
}

type HookFile = { readonly hooks: Readonly<Record<string, readonly HookGroup[]>> };

const readHooks = (build: string): HookFile["hooks"] =>
  (JSON.parse(readFileSync(join(build, "hooks/hooks.json"), "utf8")) as HookFile).hooks;

/** Every event the build has a hook for. */
export function eventsOf(build: string): string[] {
  return Object.keys(readHooks(build));
}

/** The field of a payload the matcher of an event is held against. */
const MATCHED: Readonly<Record<string, string>> = {
  SessionStart: "source",
  PreToolUse: "tool_name",
  PostToolUse: "tool_name",
  PostCompact: "trigger",
};

export interface Hook {
  readonly name: string;
  /** The shell command the host starts. */
  readonly command: string;
  /** Started beside the session, which does not wait for it. */
  readonly async: boolean;
}

/** The hooks the host starts for `payload`, in the order of the file. */
export function hooksFor(build: string, payload: HookPayload): Hook[] {
  const field = MATCHED[payload.hook_event_name];
  const value = field === undefined ? "" : String(payload[field] ?? "");
  return (readHooks(build)[payload.hook_event_name] ?? [])
    .filter(({ matcher = "*" }) => {
      if (matcher === "*" || matcher === "" || field === undefined) return true;
      return new RegExp(/^[\w|]+$/.test(matcher) ? `^(?:${matcher})$` : matcher).test(value);
    })
    .flatMap(({ hooks }) =>
      hooks.map(({ command, async = false }) => {
        const name = /\bexec o2b-hook ([a-z-]+)/.exec(command)?.[1];
        if (name === undefined) throw new Error(`no hook is named in: ${command}`);
        return { name, command, async };
      }),
    );
}

/** The text of a hook's output that the host puts before the model. */
export function deliveredText(stdout: string): string {
  const text = stdout.trim();
  if (!text.startsWith("{")) return text;
  const output = JSON.parse(text) as {
    readonly decision?: string;
    readonly reason?: string;
    readonly hookSpecificOutput?: {
      readonly additionalContext?: string;
      readonly permissionDecisionReason?: string;
    };
  };
  const { additionalContext = "", permissionDecisionReason = "" } = output.hookSpecificOutput ?? {};
  const reason = output.decision === "block" ? (output.reason ?? "") : "";
  return `${additionalContext}${permissionDecisionReason}${reason}`;
}

/** The conversation of a session, where Claude Code keeps it: the hooks tell their host by this path. */
export const transcriptOf = (folder: string, session: string): string =>
  join(folder, ".claude/projects/harbor", `${session}.jsonl`);

/** Runs one hook and returns the text it delivers; a hook that complains is an error. */
export async function runHook(
  place: Place,
  { name, command }: Hook,
  payload: HookPayload,
  env: Readonly<Record<string, string>> = {},
): Promise<string> {
  const { code, stdout, stderr } = await place.run(["/bin/sh", "-c", command], {
    cwd: projectFolder(place),
    stdin: JSON.stringify({
      cwd: projectFolder(place),
      transcript_path: transcriptOf(place.home, payload.session_id),
      ...payload,
    }),
    env: { CLAUDE_PLUGIN_ROOT: place.build, ...env },
  });
  if (code !== 0 || stderr.trim() !== "") {
    throw new Error(`the hook ${name} failed: ${stderr.trim().slice(-400)}`);
  }
  return deliveredText(stdout);
}

/** What all hooks of one event deliver together, by hook. */
export async function runEvent(
  place: Place,
  payload: HookPayload,
  env: Readonly<Record<string, string>> = {},
): Promise<Record<string, string>> {
  const hooks = hooksFor(place.build, payload);
  const texts = await Promise.all(hooks.map((hook) => runHook(place, hook, payload, env)));
  return Object.fromEntries(hooks.map(({ name }, index) => [name, texts[index]!]));
}

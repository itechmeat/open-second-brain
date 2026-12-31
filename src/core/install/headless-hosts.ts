/**
 * The headless form of each agent host this product knows: the command that
 * runs one session on a prompt, without its terminal interface.
 *
 * A host is listed only when its own help or documentation names the form.
 * Cursor's is not confirmed, and OpenClaw has none that a shell command shows,
 * so they are absent.
 */
import { PLUGIN_HOST_ID, type SetupHostId } from "../paths/index.ts";

/** How one host is started headless. */
export interface HeadlessHost {
  /** The program's name, without a folder and an ending. */
  readonly bin: string;
  /** The flags any one of which asks for the headless form. */
  readonly flags: ReadonlyArray<string>;
  /** The subcommands that are the headless form. */
  readonly subcommands: ReadonlyArray<string>;
}

const byFlag = (bin: string, ...flags: string[]): HeadlessHost => ({ bin, flags, subcommands: [] });
const bySubcommand = (bin: string, ...subcommands: string[]): HeadlessHost => ({
  bin,
  flags: [],
  subcommands,
});

export const HEADLESS_HOSTS: Readonly<Partial<Record<SetupHostId, HeadlessHost>>> = Object.freeze({
  aider: byFlag("aider", "--message", "--msg", "-m", "--message-file", "-f"),
  codex: bySubcommand("codex", "exec"),
  "copilot-cli": byFlag("copilot", "-p", "--prompt"),
  "gemini-cli": byFlag("gemini", "-p", "--prompt"),
  grok: byFlag("grok", "-p", "--single", "--prompt-file", "--prompt-json"),
  kiro: byFlag("kiro-cli", "--no-interactive"),
  opencode: bySubcommand("opencode", "run"),
  pi: byFlag("pi", "-p", "--print"),
  [PLUGIN_HOST_ID.claudeCode]: byFlag("claude", "-p", "--print"),
  [PLUGIN_HOST_ID.hermes]: byFlag("hermes", "-z", "--oneshot", "-q", "--query", "--query-file"),
  [PLUGIN_HOST_ID.zcode]: byFlag("zcode", "-p", "--prompt", "--target"),
});

const BY_BIN: ReadonlyMap<string, HeadlessHost> = new Map(
  Object.values(HEADLESS_HOSTS).map((host) => [host.bin, host]),
);

/** The program a command word names: without its folder, its case and a Windows ending. */
function programNamed(word: string): string {
  const name = word.slice(Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\")) + 1);
  return name.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, "");
}

/**
 * The host that a command starts headless, by its words (the program first,
 * each as the shell hands it over), or null. Words after `--` are the
 * prompt's. A subcommand is the first word that is neither a flag nor the
 * value of the flag before it.
 */
export function headlessHostOf(words: ReadonlyArray<string>): string | null {
  const host = BY_BIN.get(programNamed(words[0] ?? ""));
  if (host === undefined) return null;
  let afterFlag = false;
  let subcommandPassed = false;
  for (const word of words.slice(1)) {
    if (word === "--") return null;
    if (word.startsWith("-")) {
      if (host.flags.includes(word.split("=", 1)[0]!)) return host.bin;
      afterFlag = !word.includes("=");
      continue;
    }
    if (!subcommandPassed && host.subcommands.includes(word)) return host.bin;
    subcommandPassed ||= !afterFlag;
    afterFlag = false;
  }
  return null;
}

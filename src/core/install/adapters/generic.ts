/**
 * Generic adapter — long-tail fallback.
 *
 * Prints the canonical MCP server payload to stdout or a named file.
 * The operator is in charge of bringing it to where their runtime
 * expects it. A named file may be the one that runtime reads: the other
 * servers in it stay, and its bytes from before are kept beside it.
 *
 * - `detect` always returns `not-installed` (no canonical config to
 *   probe for this target).
 * - `apply` writes payload as JSON (default) or YAML. JSON is merged into
 *   what the file holds; a YAML file with anything beside our two servers
 *   is replaced with `--force` only. So is an entry of ours, in both
 *   forms, that the user changed.
 * - `uninstall` reports the path the operator wrote to but does not
 *   delete it — the consuming runtime may rely on it.
 */

import { statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { readHostFile, replaceHostFile } from "../../fs-atomic.ts";
import {
  ENTRIES,
  entriesPart,
  mergeMcpServers,
  naming,
  plainEntries,
  serversIn,
} from "../json-merge.ts";
import {
  assertManifestWritable,
  readManifest,
  recordEntry,
  removeEntry,
  editedByHand,
  writingEntries,
  writtenHash,
} from "../manifest.ts";
import {
  payloadForSeat,
  readsOnly,
  recordedSeat,
  serversOf,
  startedCommands,
  vaultNamedBy,
} from "../payload-host.ts";
import { O2B_KEY_FULL, O2B_KEY_WRITER } from "../../paths/index.ts";
import {
  InstallError,
  namingCopies,
  type ApplyOpts,
  type ApplyResult,
  type DetectResult,
  type InstallAdapter,
  type InstallEnv,
  type InstallPlan,
  type ManifestEntry,
  type McpPayload,
  type McpServerEntry,
  type UninstallResult,
  type VerifyResult,
  type SessionPathsResult,
} from "../types.ts";
import { sessionPathsFor } from "../session-paths.ts";
import { defaultRegistry } from "../registry.ts";

const TARGET = "generic";
const LABEL = "Generic (printout)";

function renderJson(payload: McpPayload): string {
  const servers = serversOf(payload).map(([name, entry]) => [name, serializeEntry(entry)]);
  return JSON.stringify({ mcpServers: Object.fromEntries(servers) }, null, 2) + "\n";
}

function renderYaml(payload: McpPayload): string {
  const lines: string[] = ["mcpServers:"];
  for (const [name, entry] of serversOf(payload)) {
    lines.push(`  ${name}:`);
    lines.push(`    command: ${yamlScalar(entry.command)}`);
    lines.push(`    args:`);
    for (const a of entry.args) lines.push(`      - ${yamlScalar(a)}`);
    if (entry.env && Object.keys(entry.env).length > 0) {
      lines.push(`    env:`);
      for (const [k, v] of Object.entries(entry.env)) {
        lines.push(`      ${k}: ${yamlScalar(v)}`);
      }
    }
  }
  return lines.join("\n") + "\n";
}

function yamlScalar(s: string): string {
  // Quote when needed (contains special chars or starts/ends with whitespace).
  if (/[:#[\]{},&*!|>'"%@`]/.test(s) || /^\s|\s$/.test(s) || /^[-?!]/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

function serializeEntry(e: McpServerEntry): Record<string, unknown> {
  const out: Record<string, unknown> = { command: e.command, args: [...e.args] };
  if (e.env && Object.keys(e.env).length > 0) out["env"] = { ...e.env };
  return out;
}

const rendered = (payload: McpPayload, { format }: ApplyOpts): string =>
  format === "yaml" ? renderYaml(payload) : renderJson(payload);

/** A server of ours as {@link renderYaml} lays it out: its line, and the deeper ones below it. */
const OWN_YAML_RE = new RegExp(
  `^ {2}(?:${O2B_KEY_FULL}|${O2B_KEY_WRITER}):\\r?\\n(?: {4}.*(?:\\r?\\n|$))*`,
  "gm",
);

/** The way back from {@link yamlScalar}. */
function yamlValue(text: string): string {
  try {
    return text.startsWith('"') ? String(JSON.parse(text)) : text;
  } catch {
    return text;
  }
}

/** Our servers in a YAML text. A line {@link renderYaml} does not write is a key of its own. */
function yamlServers(text: string): Record<string, unknown> {
  const servers: Record<string, unknown> = {};
  for (const [block] of text.matchAll(OWN_YAML_RE)) {
    const [head = "", ...lines] = block.trimEnd().split(/\r?\n/);
    const args: string[] = [];
    const env: Record<string, string> = {};
    const entry: Record<string, unknown> = { args };
    for (const line of lines) {
      const [, item] = /^ {6}- (.+)$/.exec(line) ?? [];
      const [, indent = "", key = "", value] = /^( {4}| {6})(\w+):(?: (.+))?$/.exec(line) ?? [];
      const deep = indent.length > 4;
      if (item !== undefined) args.push(yamlValue(item));
      else if (deep && value !== undefined)
        entry["env"] = Object.assign(env, { [key]: yamlValue(value) });
      else if (!deep && key === "command" && value !== undefined) entry[key] = yamlValue(value);
      else if (deep || value !== undefined || !["args", "env"].includes(key)) entry[line] = true;
    }
    servers[head.trim().slice(0, -1)] = entry;
  }
  return servers;
}

/** Our servers in the text of the file at `path`. */
const serversOfText = (path: string, text: string, { format }: ApplyOpts) =>
  format === "yaml" ? yamlServers(text) : naming(path, () => serversIn(text));

/** `payload` for the seat of this target; a file our entries stand in tells of it too. */
function payloadOfSeat(
  payload: McpPayload,
  env: InstallEnv,
  path: string | null,
  opts: ApplyOpts,
): McpPayload {
  const isFile = path !== null && statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  const servers = isFile ? serversOfText(path, readHostFile(path), opts) : null;
  return payloadForSeat(TARGET, payload, env, () => startedCommands(plainEntries(servers)));
}

/** The text for the file at `path`, which holds `before`. */
function nextText(
  vault: string,
  path: string,
  before: string,
  payload: McpPayload,
  opts: ApplyOpts,
): string {
  const yaml = opts.format === "yaml";
  const servers = serversOfText(path, before, opts);
  const named = vaultNamedBy(Object.values(plainEntries(servers)));
  const part = entriesPart(ENTRIES, servers, payload);
  // The hash is of the file that was written last, which may be another one.
  const writers = writingEntries(vault, TARGET, named).filter(
    (entry) => entry.config_path !== null && resolve(entry.config_path) === resolve(path),
  );
  if (!opts.force && part.present !== "" && editedByHand(part, writers)) {
    throw new InstallError(
      `${TARGET}: ${path} appears hand-edited: our entry there is not as an install writes it. ` +
        "Refusing to overwrite.",
      TARGET,
      "user-modified-block",
      "re-run with --force to overwrite, or name another file with --out",
    );
  }
  if (!yaml) return naming(path, () => mergeMcpServers(before, payload));
  const others = before.replace(OWN_YAML_RE, "").trim();
  if (others !== "" && others !== "mcpServers:" && !opts.force) {
    throw new InstallError(
      `${TARGET}: ${path} holds more than the servers of Open Second Brain. Refusing to overwrite.`,
      TARGET,
      "user-modified-block",
      "name another file with --out and copy the servers over, or re-run with --force to replace it",
    );
  }
  return renderYaml(payload);
}

/**
 * Write the servers to the file the user named. Returns the copy of what
 * stood there. A dry run refuses what a real one refuses.
 */
function writeOut(
  vault: string,
  path: string,
  payload: McpPayload,
  opts: ApplyOpts,
): string | null {
  const there = statSync(path, { throwIfNoEntry: false });
  if (there?.isDirectory()) {
    const message = `${TARGET}: ${path} is a folder, and --out names a file.`;
    throw new InstallError(message, TARGET, "other", "name a file with --out");
  }
  // A pipe or a terminal takes the text and keeps nothing.
  if (there?.isFile() === false) {
    if (!opts.dryRun) writeFileSync(path, rendered(payload, opts));
    return null;
  }
  const before = readHostFile(path);
  const next = nextText(vault, path, before, payload, opts);
  if (opts.dryRun) return null;
  return replaceHostFile(path, next, { followLink: true, expectBefore: before });
}

export const genericAdapter: InstallAdapter = {
  target: TARGET,
  label: LABEL,

  detect(_env: InstallEnv): DetectResult {
    return {
      target: TARGET,
      status: "not-installed",
      configPath: null,
      notes: ["generic: print-only; never edits external config"],
    };
  },

  readsOnly: (env: InstallEnv): boolean => readsOnly(TARGET, env),

  plan(_payload: McpPayload, env: InstallEnv): InstallPlan {
    const what = readsOnly(TARGET, env) ? "the one server of a read-only seat" : "O2B MCP payload";
    return {
      target: TARGET,
      steps: [
        {
          kind: "print",
          path: null,
          preview: `render ${what} to stdout or --out <path>`,
        },
      ],
      postNotes: ["Copy the printed snippet into your runtime's MCP config manually."],
    };
  },

  apply(_plan: InstallPlan, given: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult {
    assertManifestWritable(env.vault, opts);
    const explicitStdout = opts.outPath === "-";
    // Whole, because the record is read from another folder too.
    const outPath = !explicitStdout && opts.outPath ? resolve(opts.outPath) : null;

    const payload = payloadOfSeat(given, env, outPath, opts);

    const copy = outPath === null ? null : writeOut(env.vault, outPath, payload, opts);
    // A dry run leaves stdout to the CLI layer, which names the planned action.
    if (outPath === null && !opts.dryRun) opts.stdout.write(rendered(payload, opts));

    // What is printed is no seat of its own, also through the name of a
    // terminal or a pipe: the choice made for a file stays.
    const former = readManifest(env.vault).installs[TARGET]?.read_only;
    const isKept =
      outPath !== null && statSync(outPath, { throwIfNoEntry: false })?.isFile() !== false;
    const seat = isKept ? recordedSeat(payload) : former && { read_only: former };
    const keptPath = isKept ? outPath : null;
    const manifest: ManifestEntry = {
      ...seat,
      target: TARGET,
      applied_at: env.now.toISOString(),
      operation: "print",
      config_path: keptPath,
      ...(keptPath && {
        owned_paths: [keptPath],
        written: { [ENTRIES]: writtenHash(entriesPart(ENTRIES, null, payload).next) },
      }),
    };
    const copies = copy === null ? [] : [copy];
    if (!opts.dryRun) namingCopies(TARGET, copies, () => recordEntry(env, manifest));

    return {
      target: TARGET,
      manifest,
      steps_executed: opts.dryRun ? 0 : 1,
      ...(copies.length > 0 && { copies }),
    };
  },

  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
    assertManifestWritable(env.vault, opts);
    const m = readManifest(env.vault).installs[TARGET];
    const skipped: Array<readonly [string, string]> = [];
    if (m?.owned_paths?.length) {
      for (const p of m.owned_paths) {
        skipped.push([p, "generic: file left in place; remove manually if no longer needed"]);
      }
    } else {
      skipped.push(["(no recorded path)", "generic: never wrote to disk; nothing to do"]);
    }
    if (!opts.dryRun) removeEntry(env.vault, TARGET);
    return { target: TARGET, removed_keys: [], removed_paths: [], skipped };
  },

  verify(env: InstallEnv): VerifyResult {
    const m = readManifest(env.vault).installs[TARGET];
    if (!m || !m.owned_paths?.length) {
      return {
        target: TARGET,
        status: "not-installed",
        details: ["generic: no recorded output path"],
        fix_hint: null,
      };
    }
    // We don't probe the file's runtime — that's outside our scope.
    return {
      target: TARGET,
      status: "ok",
      details: [
        `generic: payload written to ${m.owned_paths[0]} (runtime wiring is operator-managed)`,
      ],
      fix_hint: null,
    };
  },

  /**
   * Where this runtime keeps session logs, from the one declaration.
   * `The generic target prints a payload for a host it was never told the name of, so there is no store to name and the answer is null.`
   */
  sessionPaths(env: InstallEnv): SessionPathsResult | null {
    return sessionPathsFor(TARGET, env);
  },
};

defaultRegistry.register(genericAdapter);

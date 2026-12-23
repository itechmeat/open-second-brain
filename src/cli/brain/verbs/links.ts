/**
 * `o2b brain links normalize` (Workspace Insight Suite, t_5f31b5f1):
 * rewrite wikilink targets across Brain-owned notes to the configured
 * path format. Dry-run by default; `--write` applies.
 */

import { readFileSync } from "node:fs";
import { searchConfigOperations } from "../../helpers.ts";
import { join } from "node:path";

import { atomicWriteFileSync, isViewPageText } from "../../../core/fs-atomic.ts";
import { defaultConfigPath, resolveWikiLinkFormat } from "../../../core/config.ts";
import {
  isWikiLinkFormat,
  WIKI_LINK_FORMATS,
  type WikiLinkFormat,
} from "../../../core/text/index.ts";
import { assertVaultIdentityForWrite } from "../../../core/brain/vault-identity.ts";
import { fail, ok, okJson } from "../../output.ts";
import { normalizeFlagString } from "../../helpers.ts";
import { parse, policyGroups, resolveBrainVault } from "../helpers.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";

interface FileChange {
  readonly path: string;
  readonly changed: number;
  readonly ambiguous: ReadonlyArray<string>;
}

export async function cmdBrainLinks(argv: string[]): Promise<number> {
  const action = argv[0];
  if (action !== "normalize") {
    return fail(
      "usage: o2b brain links normalize [path-prefix] [--mode preserve|full|short] [--write] [--json]",
    );
  }
  const { flags, positional } = parse(argv.slice(1), {
    vault: { type: "string" },
    mode: { type: "string" },
    write: { type: "boolean" },
    json: { type: "boolean" },
  });
  const config = defaultConfigPath();
  const json = flags["json"] === true;
  const write = flags["write"] === true;

  const { resolveSearchConfig, walkVault } = await (
    await import("../../../core/search/index.ts")
  )
    .openSearch()
    .groups("config", "walk");
  try {
    const vault = resolveBrainVault(flags["vault"] as string | undefined, config);
    // `--write` rewrites notes across the tree, which makes this verb a
    // content writer - so it answers to `brain freeze` like every other
    // one. The guard runs only on the applying path: a dry run writes
    // nothing, and an operator inspecting a frozen vault is exactly who
    // the preview is for.
    if (write) assertVaultIdentityForWrite(vault);
    const modeFlag = normalizeFlagString(flags["mode"]);
    let mode: WikiLinkFormat;
    if (modeFlag !== null) {
      if (!isWikiLinkFormat(modeFlag)) {
        return fail(`--mode must be one of ${WIKI_LINK_FORMATS.join(", ")}; got '${modeFlag}'`);
      }
      mode = modeFlag;
    } else {
      mode = resolveWikiLinkFormat(config);
    }

    const pathPrefix = positional[0] ?? "Brain/";
    const searchConfig = resolveSearchConfig({
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
      configPath: config,
      searchOperations: await searchConfigOperations(config),
    });

    // Known pages: every .md in the vault (ignore-rule aware), as
    // vault-relative paths without the extension.
    const files: Array<{ absPath: string; relPath: string }> = [];
    for (const file of walkVault(searchConfig, await policyGroups("scope"))) {
      files.push({ absPath: file.absPath, relPath: file.relPath });
    }
    const knownPaths = files.map((f) =>
      f.relPath.endsWith(".md") ? f.relPath.slice(0, -".md".length) : f.relPath,
    );
    const { buildWikilinkIndex, normalizeWikilinks } = await (
      await import("../../../core/brain/link-graph/index.ts")
    )
      .openLinkGraph()
      .links();
    const knownIndex = buildWikilinkIndex(knownPaths);

    const changes: FileChange[] = [];
    const viewPages: string[] = [];
    let totalChanged = 0;
    for (const file of files) {
      if (!file.relPath.startsWith(pathPrefix)) continue;
      const before = readFileSync(file.absPath, "utf8");
      const result = normalizeWikilinks(before, mode, knownIndex);
      if (result.changed === 0 && result.ambiguous.length === 0) continue;
      // The human view renders its own pages: a link rewritten there would
      // be read back as the owner's edit.
      if (isViewPageText(before)) {
        if (result.changed > 0) viewPages.push(file.relPath);
        continue;
      }
      changes.push({
        path: file.relPath,
        changed: result.changed,
        ambiguous: result.ambiguous,
      });
      totalChanged += result.changed;
      if (write && result.changed > 0) {
        // Through the shared atomic writer, not a raw `writeFileSync`.
        // This verb rewrites notes the operator is also editing in
        // Obsidian, in a loop over the whole Brain tree: a plain write
        // truncates first, so an interrupted run leaves the note it was
        // in the middle of empty or half-rewritten, with the original
        // gone. Temp file plus `rename(2)` makes each note either the
        // old bytes or the new ones, never neither.
        atomicWriteFileSync(join(vault, file.relPath), result.content);
      }
    }

    if (json) {
      okJson({
        ok: true,
        mode,
        applied: write,
        total_changed: totalChanged,
        files: changes.map((c) => ({
          path: c.path,
          changed: c.changed,
          ambiguous: c.ambiguous,
        })),
        view_pages: viewPages,
      });
      return 0;
    }
    ok(`mode: ${mode} (${write ? "applied" : "dry-run"})`);
    for (const page of viewPages) {
      ok(`${page}: left as it is, a page of the human view is written by the view writer only`);
    }
    if (changes.length === 0) {
      ok("no links to rewrite");
      return 0;
    }
    for (const c of changes) {
      ok(`${c.path}: ${c.changed} link(s)`);
      for (const a of c.ambiguous) ok(`  ambiguous: ${a}`);
    }
    ok(`total: ${totalChanged} link(s)${write ? "" : " (re-run with --write to apply)"}`);
    return 0;
  } catch (err) {
    return fail((err as Error).message ?? String(err));
  }
}

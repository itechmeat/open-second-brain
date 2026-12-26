/**
 * `o2b brain links normalize` (Workspace Insight Suite, t_5f31b5f1):
 * rewrite wikilink targets across Brain-owned notes to the configured
 * path format. Dry-run by default; `--write` applies.
 */

import { existsSync, readFileSync } from "node:fs";
import { searchConfigOperations } from "../../helpers.ts";
import { join } from "node:path";

import {
  atomicWriteFileSync,
  isFileDrift,
  isLockedPage,
  isViewPageText,
  LockedPageError,
} from "../../../core/fs-atomic.ts";
import { defaultConfigPath, resolveWikiLinkFormat } from "../../../core/config.ts";
import {
  isWikiLinkFormat,
  WIKI_LINK_FORMATS,
  type WikiLinkFormat,
} from "../../../core/text/index.ts";
import {
  REMOTE_DENY_VISIBILITY_TOKEN,
  remoteDenyVisibilityTokens,
} from "../../../core/paths/index.ts";
import {
  insideWithheldSkill,
  parseFrontmatter,
  parseFrontmatterText,
} from "../../../core/vault.ts";
import { refusedByBusyLock, withNoteLock } from "../../../core/store/local-lock.ts";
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
    const pageOf = (relPath: string): string =>
      relPath.endsWith(".md") ? relPath.slice(0, -".md".length) : relPath;
    const knownPaths = files.map((f) => pageOf(f.relPath));
    const { buildWikilinkIndex, normalizeWikilinks } = await (
      await import("../../../core/brain/link-graph/index.ts")
    )
      .openLinkGraph()
      .links();
    const knownIndex = buildWikilinkIndex(knownPaths);

    const marksPrivate = (meta: Parameters<typeof remoteDenyVisibilityTokens>[0]): boolean =>
      remoteDenyVisibilityTokens(meta).includes(REMOTE_DENY_VISIBILITY_TOKEN);
    // Read at most once each, and only for a link that would gain a folder;
    // again for a note that changed, whose links are judged anew.
    const absByPage = new Map(files.map((f) => [pageOf(f.relPath), f.absPath]));
    const privateByPage = new Map<string, boolean>();
    let ofPrivateSkill = insideWithheldSkill(vault);
    const isPrivate = (page: string): boolean => {
      let judged = privateByPage.get(page);
      if (judged === undefined) {
        const file = absByPage.get(page)!;
        judged = marksPrivate(parseFrontmatter(file)[0]) || ofPrivateSkill(file);
        privateByPage.set(page, judged);
      }
      return judged;
    };

    const changes: FileChange[] = [];
    const viewPages: string[] = [];
    const lockedPages: string[] = [];
    const left: Array<{ readonly path: string; readonly reason: string }> = [];
    let totalChanged = 0;
    // Gone since the walk found it: no link of it is left to rewrite.
    const isGone = (err: unknown, path: string): boolean =>
      (err as NodeJS.ErrnoException | null)?.code === "ENOENT" && !existsSync(path);
    for (const file of files) {
      if (!file.relPath.startsWith(pathPrefix)) continue;
      let before: string;
      try {
        before = readFileSync(file.absPath, "utf8");
      } catch (err) {
        if (isGone(err, file.absPath)) continue;
        throw err;
      }
      // The folder of a private note is not written onto an open page.
      const normalized = (text: string): ReturnType<typeof normalizeWikilinks> =>
        normalizeWikilinks(
          text,
          mode,
          knownIndex,
          (resolved) =>
            !isPrivate(resolved) ||
            marksPrivate(parseFrontmatterText(text)[0]) ||
            ofPrivateSkill(file.absPath),
        );
      let result = normalized(before);
      if (result.changed === 0 && result.ambiguous.length === 0) continue;
      // The human view renders its own pages: a link rewritten there would
      // be read back as the owner's edit.
      if (isViewPageText(before)) {
        if (result.changed > 0) viewPages.push(file.relPath);
        continue;
      }
      const leaveLocked = (): void => {
        if (result.changed > 0) lockedPages.push(file.relPath);
        // Nothing is written, and an ambiguous link is still the owner's to settle.
        if (result.ambiguous.length > 0) {
          changes.push({ path: file.relPath, changed: 0, ambiguous: result.ambiguous });
        }
      };
      if (isLockedPage(file.absPath, before)) {
        leaveLocked();
        continue;
      }
      if (write && result.changed > 0) {
        // Through the shared atomic writer, not a raw `writeFileSync`.
        // This verb rewrites notes the operator is also editing in
        // Obsidian, in a loop over the whole Brain tree: a plain write
        // truncates first, so an interrupted run leaves the note it was
        // in the middle of empty or half-rewritten, with the original
        // gone. Temp file plus `rename(2)` makes each note either the
        // old bytes or the new ones, never neither. The note is read again
        // under its lock, so text another writer added meanwhile stays; one
        // that is held or changes right then is named, and the run goes on.
        const abs = join(vault, file.relPath);
        try {
          withNoteLock(abs, () => {
            const held = readFileSync(abs, "utf8");
            if (held !== before) {
              privateByPage.clear();
              ofPrivateSkill = insideWithheldSkill(vault);
              result = normalized(held);
              if (result.changed === 0) return;
            }
            atomicWriteFileSync(abs, result.content, { expectBefore: held });
          });
        } catch (err) {
          if (isGone(err, abs)) continue;
          if (err instanceof LockedPageError) {
            leaveLocked();
            continue;
          }
          if (!refusedByBusyLock(err) && !isFileDrift(err)) throw err;
          left.push({ path: file.relPath, reason: (err as Error).message });
          continue;
        }
        if (result.changed === 0 && result.ambiguous.length === 0) continue;
      }
      changes.push({
        path: file.relPath,
        changed: result.changed,
        ambiguous: result.ambiguous,
      });
      totalChanged += result.changed;
    }

    if (json) {
      okJson({
        ok: left.length === 0,
        mode,
        applied: write,
        total_changed: totalChanged,
        files: changes.map((c) => ({
          path: c.path,
          changed: c.changed,
          ambiguous: c.ambiguous,
        })),
        view_pages: viewPages,
        ...(lockedPages.length > 0 ? { locked_pages: lockedPages } : {}),
        ...(left.length > 0 ? { left_as_is: left } : {}),
      });
      return left.length === 0 ? 0 : 1;
    }
    ok(`mode: ${mode} (${write ? "applied" : "dry-run"})`);
    for (const page of viewPages) {
      ok(`${page}: left as it is, a page of the human view is written by the view writer only`);
    }
    for (const page of lockedPages) {
      ok(
        `${page}: left as it is (PAGE_LOCKED), its owner locked it; take the line ` +
          "`locked: true` out of its front matter in an editor to have its links rewritten",
      );
    }
    for (const note of left) ok(`${note.path}: left as it is: ${note.reason}`);
    if (changes.length === 0 && left.length === 0) {
      ok(
        viewPages.length + lockedPages.length > 0
          ? "no other links to rewrite"
          : "no links to rewrite",
      );
      return 0;
    }
    for (const c of changes) {
      ok(`${c.path}: ${c.changed} link(s)`);
      for (const a of c.ambiguous) ok(`  ambiguous: ${a}`);
    }
    ok(`total: ${totalChanged} link(s)${write ? "" : " (re-run with --write to apply)"}`);
    return left.length === 0 ? 0 : 1;
  } catch (err) {
    return fail((err as Error).message ?? String(err));
  }
}

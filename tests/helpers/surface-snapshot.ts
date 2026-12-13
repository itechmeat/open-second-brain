/**
 * The cases every surface snapshot script shares (`scripts/cli-surface.ts`,
 * `scripts/mcp-surface.ts`): the write form, the check form and each
 * diagnostic of the comparison in `scripts/surface-snapshot.ts`, run on
 * temporary roots that the write form filled. No case edits a tracked file.
 */

import { expect, test } from "bun:test";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { SurfaceSnapshot } from "../../scripts/surface-snapshot.ts";

export interface SnapshotRunOptions {
  readonly root: string;
  readonly check: boolean;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly snapshots?: ReadonlyArray<SurfaceSnapshot>;
}

export type SnapshotRunner = (options: SnapshotRunOptions) => number;

export interface SnapshotRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The bytes a snapshot file holds for a rendered text. */
export function encode(text: string): Buffer<ArrayBuffer> {
  return Buffer.from(new TextEncoder().encode(text));
}

/** The platform path of a snapshot below a root. */
export function snapshotFile(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

export function captureRun(
  runner: SnapshotRunner,
  root: string,
  check: boolean,
  snapshots?: ReadonlyArray<SurfaceSnapshot>,
): SnapshotRun {
  let stdout = "";
  let stderr = "";
  const code = runner({
    root,
    check,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    ...(snapshots === undefined ? {} : { snapshots }),
  });
  return { code, stdout, stderr };
}

export interface SnapshotRunCaseFiles {
  /** A file one of whose lines is replaced, and the number of that line. */
  readonly changedLine: { readonly path: string; readonly line: number };
  readonly missing: string;
  readonly truncated: string;
  readonly finalLineFeed: string;
  readonly notUtf8: string;
}

export interface SnapshotRunCaseOptions {
  readonly runner: SnapshotRunner;
  readonly snapshots: ReadonlyArray<SurfaceSnapshot>;
  readonly mkTemp: (prefix: string) => string;
  readonly tempPrefix: string;
  readonly files: SnapshotRunCaseFiles;
}

export interface SnapshotRunCases {
  /** A temporary root that the write form filled. */
  readonly filledRoot: () => string;
  /** The rendered text of a snapshot of the run. */
  readonly rendered: (path: string) => string;
}

/** Register the shared run-function cases and return the fixtures for the script's own ones. */
export function snapshotRunCases(options: SnapshotRunCaseOptions): SnapshotRunCases {
  const { runner, snapshots, mkTemp, tempPrefix, files } = options;
  const run = (root: string, check: boolean): SnapshotRun => captureRun(runner, root, check);
  const filledRoot = (): string => {
    const root = mkTemp(tempPrefix);
    expect(run(root, false).code).toBe(0);
    return root;
  };
  const rendered = (path: string): string => {
    const snapshot = snapshots.find((entry) => entry.path === path);
    if (snapshot === undefined) throw new Error(`no snapshot ${path}`);
    return snapshot.render();
  };

  test("the write form creates the files", () => {
    const root = mkTemp(tempPrefix);
    const result = run(root, false);
    expect(result.code).toBe(0);
    for (const entry of snapshots) {
      expect(result.stdout).toContain(`wrote ${entry.path}\n`);
      expect(readFileSync(snapshotFile(root, entry.path))).toEqual(encode(entry.render()));
    }
    const again = run(root, false);
    for (const entry of snapshots) expect(again.stdout).toContain(`unchanged ${entry.path}\n`);
  });

  test("the check form passes on what the write form wrote", () => {
    const result = run(filledRoot(), true);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
  });

  test("a changed line fails the check", () => {
    const root = filledRoot();
    const { path, line } = files.changedLine;
    const file = snapshotFile(root, path);
    const lines = readFileSync(file, "utf8").split("\n");
    lines[line - 1] = "changed";
    writeFileSync(file, lines.join("\n"));
    const result = run(root, true);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${path}: differs at line ${line}\n`);
    expect(result.stderr).toContain("  recorded: changed\n");
  });

  test("a missing file fails the check", () => {
    const root = filledRoot();
    rmSync(snapshotFile(root, files.missing));
    const result = run(root, true);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${files.missing}: missing\n`);
    expect(result.stderr).not.toContain(`${files.missing}: differs at line`);
  });

  test("a truncated file fails the check", () => {
    const root = filledRoot();
    const lines = rendered(files.truncated).slice(0, -1).split("\n");
    writeFileSync(snapshotFile(root, files.truncated), `${lines.slice(0, -1).join("\n")}\n`);
    const result = run(root, true);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${files.truncated}: differs at line ${lines.length}\n`);
    expect(result.stderr).toContain("  recorded: <end of file>\n");
  });

  test("a missing final line feed fails the check", () => {
    const root = filledRoot();
    const text = rendered(files.finalLineFeed);
    writeFileSync(snapshotFile(root, files.finalLineFeed), text.slice(0, -1));
    const result = run(root, true);
    const lineCount = text.slice(0, -1).split("\n").length;
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${files.finalLineFeed}: differs at line ${lineCount + 1}\n`);
    expect(result.stderr).toContain("  recorded: <end of file>\n");
    expect(result.stderr).toContain("  rendered: <final line feed>\n");
  });

  test("bytes that are not UTF-8 fail the check", () => {
    const root = filledRoot();
    appendFileSync(snapshotFile(root, files.notUtf8), Buffer.from([0xff]));
    const result = run(root, true);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${files.notUtf8}: not valid UTF-8\n`);
  });

  test("the check form writes nothing", () => {
    const root = filledRoot();
    const { path: changed } = files.changedLine;
    writeFileSync(snapshotFile(root, changed), "changed\n");
    rmSync(snapshotFile(root, files.missing));
    if (files.notUtf8 !== files.missing) {
      appendFileSync(snapshotFile(root, files.notUtf8), Buffer.from([0xff]));
    }
    const kept = snapshots.map((entry) => entry.path).filter((path) => path !== files.missing);
    const before = kept.map((path) => readFileSync(snapshotFile(root, path)));
    expect(run(root, true).code).toBe(1);
    expect(kept.map((path) => readFileSync(snapshotFile(root, path)))).toEqual(before);
    expect(existsSync(snapshotFile(root, files.missing))).toBe(false);
  });

  return { filledRoot, rendered };
}

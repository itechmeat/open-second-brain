/**
 * Project keys of the board (task-board WP1, task 1.2; design D4 "Project
 * identity", Context 15; spec board-cards "A project is the store's
 * project key").
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { boardProjectKey, sameProject } from "../../../src/core/board/project.ts";
import { scopedRuleKey } from "../../../src/core/brain/scoped-rule-key.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");

describe("boardProjectKey", () => {
  test("keys a name the way scoped rules key a folder", () => {
    expect(boardProjectKey("Café")).toBe("café");
    expect(boardProjectKey("My App (v2)")).toBe("my-app-v2");
    expect(boardProjectKey("My App (v2)")).toBe(scopedRuleKey("My App (v2)"));
  });

  test("a name that keys to nothing gives null", () => {
    expect(boardProjectKey("!!!")).toBeNull();
    expect(boardProjectKey("")).toBeNull();
  });

  test("a name of two lines gives null", () => {
    expect(boardProjectKey("app\nother")).toBeNull();
    expect(boardProjectKey("app\r\nother")).toBeNull();
  });

  test("a tab or a path separator keys like a space; a line or paragraph separator gives null", () => {
    // Review of WP1, the gap of point 4: the store's key rule, not the board's.
    expect(boardProjectKey("my\tapp")).toBe("my-app");
    expect(boardProjectKey("my/app")).toBe("my-app");
    expect(boardProjectKey("my\\app")).toBe("my-app");
    expect(boardProjectKey("my\u2028app")).toBeNull();
    expect(boardProjectKey("my\u2029app")).toBeNull();
  });

  test("a name over 200 characters gives null, one of 200 keys", () => {
    expect(boardProjectKey("a".repeat(201))).toBeNull();
    expect(boardProjectKey("a".repeat(200))).toBe(scopedRuleKey("a".repeat(200)));
  });
});

describe("sameProject", () => {
  test("compares keys", () => {
    expect(sameProject("café", boardProjectKey("Café"))).toBe(true);
    expect(sameProject("my-app-v2", boardProjectKey("My App (v2)"))).toBe(true);
    expect(sameProject("app", "other")).toBe(false);
  });

  test("two absent projects are equal, an absent and a present one are not", () => {
    expect(sameProject(null, null)).toBe(true);
    expect(sameProject("app", null)).toBe(false);
    expect(sameProject(null, "app")).toBe(false);
  });
});

describe("project module imports", () => {
  test("nothing from the topics modules", () => {
    const text = readFileSync(join(ROOT, "src", "core", "board", "project.ts"), "utf8");
    const specifiers = [
      ...text.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gms),
    ].map((match) => match[1]!);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((spec) => spec.includes("topics/"))).toEqual([]);
    expect(specifiers).toContain("../brain/scoped-rule-key.ts");
  });
});

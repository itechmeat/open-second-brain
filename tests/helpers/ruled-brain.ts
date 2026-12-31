/**
 * A brain with the rules of several projects, for the start texts and
 * `brain_context` (change lighter-faster-context, design D13): the digests as
 * files of a vault, and a store that says whom each rule is about. `alpha`
 * (display name `Shop`) and `beta` are known by the board, `gamma` by a topic,
 * `ghost` by a rule alone. The caller removes `parent`.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { lingerGuardEnv } from "./hook-linger.ts";
import { homeConfig, linkProject } from "./link-project.ts";
import { homeEnv } from "./platform.ts";
import { TEST_DEVICE_ID } from "./test-vault.ts";

const HOOKS = join(import.meta.dir, "..", "..", "hooks");

/** The rules, by id: whom each is about. */
export const SUBJECTS: Readonly<Record<string, Readonly<Record<string, string>> | null>> = {
  "pref-of-alpha": { about: "project", project: "Shop" },
  "pref-of-beta": { about: "project", project: "beta" },
  "pref-of-gamma": { about: "project", project: "gamma" },
  "pref-of-ghost": { about: "project", project: "ghost" },
  "pref-on-tone": { about: "person", facet: "tone" },
  "pref-on-work": { about: "person", facet: "working-style" },
  "pref-on-tools": { about: "environment" },
  "pref-of-nobody": null,
};

export interface RuledBrain {
  readonly parent: string;
  readonly vault: string;
  readonly storeRoot: string;
  /** The config file that holds the links of the projects. */
  readonly configPath: string;
  readonly env: Readonly<Record<string, string>>;
  /** The folder of a linked project, made on first use. */
  project(name: string): string;
  /** Write `active.md` with these confirmed rules, in this order. */
  writeRules(ids: ReadonlyArray<string>, words?: string): void;
  /** Say whom a rule is about. */
  subject(id: string, about: Readonly<Record<string, string>>): void;
  /** Run a hook and return the text it hands to the agent. */
  runHook(
    hook: string,
    payload: Record<string, unknown>,
    env?: Record<string, string>,
  ): Promise<string>;
}

export const activePath = (brain: RuledBrain): string => join(brain.vault, "Brain", "active.md");

export function ruledBrain(): RuledBrain {
  const parent = mkdtempSync(join(tmpdir(), "o2b-ruled-"));
  const [vault, storeRoot, home] = ["vault", "store", "home"].map((name) => join(parent, name)) as [
    string,
    string,
    string,
  ];
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(home, { recursive: true });
  initStore({ root: storeRoot });
  const store = openStore({ root: storeRoot, device: "dev-seed" });
  const put = (stream: "events" | "pulse" | "topics", kind: string, body: object) =>
    appendRecord(store, {
      partition: "shared",
      stream,
      kind,
      agent: "t",
      ...(stream === "topics" ? { topic: newUlid() } : {}),
      body: { ...body },
    });
  for (const [key, name] of [
    ["alpha", "Shop"],
    ["beta", "Beta"],
  ] as const) {
    put("pulse", "pulse-project", {
      key,
      id: `id-${key}`,
      name,
      origin: "repository",
      letters: key.slice(0, 2),
    });
  }
  put("topics", "topic-create", { authority: "agent", title: "T", scope: "project:gamma" });

  const projects = new Map<string, string>();
  const brain: RuledBrain = {
    parent,
    vault,
    storeRoot,
    configPath: homeConfig(home),
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(home),
      VAULT_DIR: vault,
      OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      ...lingerGuardEnv(),
    },
    project(name) {
      const known = projects.get(name);
      if (known !== undefined) return known;
      const dir = join(parent, "work", name);
      mkdirSync(dir, { recursive: true });
      linkProject(dir, vault, homeConfig(home));
      projects.set(name, dir);
      return dir;
    },
    writeRules(ids, words = "Keep it plain.") {
      const lines = ids.map((id) => `- \`${id}\` (confidence: high (0.9)) — ${id}: ${words}`);
      writeFileSync(
        activePath(brain),
        `---\nkind: brain-active\ngenerated_at: 2026-11-20T10:00:00Z\n---\n\n# Active Brain Preferences\n\n## Confirmed (${ids.length})\n\n${lines.join("\n")}\n`,
      );
    },
    subject(id, about) {
      put("events", "rule-subject", { authority: "human", preference: id, ...about });
    },
    async runHook(hook, payload, env = {}) {
      const proc = Bun.spawn(["bun", "run", join(HOOKS, `${hook}.ts`)], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...brain.env, ...env },
      });
      proc.stdin.write(JSON.stringify(payload));
      await proc.stdin.end();
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      if (code !== 0) throw new Error(`${hook} ended with ${code}: ${stderr}`);
      if (stdout.trim() === "") return "";
      return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
    },
  };
  for (const [id, about] of Object.entries(SUBJECTS)) if (about !== null) brain.subject(id, about);
  brain.writeRules(Object.keys(SUBJECTS));
  return brain;
}

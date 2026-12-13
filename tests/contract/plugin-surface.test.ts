/**
 * The recorded plugin surface (`tests/contract/snapshots/plugin-surface.txt`):
 * the hook definitions, the skill headers, the plugin manifests and
 * marketplace files without their version, the commands the package
 * installs and the curated tool list of the memory provider plugin.
 *
 * The first case is the gate. Every other case renders a small synthetic
 * tree in a temporary directory and shows that the record changes when
 * the surface changes, stays when only key order or a version changes,
 * and refuses a broken source by name. No case edits a tracked file and
 * none starts a process.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  PLUGIN_SURFACE_PATH,
  PLUGIN_SURFACE_UPDATE_COMMAND,
  pluginSurfaceMain,
  renderPluginSurface,
  runPluginSurface,
} from "../../scripts/plugin-surface.ts";
import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

type Files = Record<string, string>;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function manifest(name: string): Record<string, unknown> {
  return { name, version: "1.0.0", description: `The ${name} manifest.`, keywords: ["a", "b"] };
}

/** The twelve kinds of source, with short contents. */
function sources(): Files {
  return {
    "hooks/hooks.json": json({
      hooks: {
        SessionStart: [
          {
            matcher: "startup",
            hooks: [{ type: "command", command: "run start", statusMessage: "Starting" }],
          },
        ],
        Stop: [{ hooks: [{ type: "command", command: "run stop", timeout: 5 }] }],
      },
    }),
    "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: The first skill.\n---\n\n# Alpha\n",
    "skills/beta/SKILL.md": "---\nname: beta\ndescription: The second skill.\n---\n\n# Beta\n",
    ".claude-plugin/plugin.json": json(manifest("claude")),
    ".claude-plugin/marketplace.json": json({ name: "market", plugins: [{ name: "claude" }] }),
    ".codex-plugin/plugin.json": json(manifest("codex")),
    "plugins/codex/.codex-plugin/plugin.json": json(manifest("codex-copy")),
    ".agents/plugins/marketplace.json": json({ name: "agents", plugins: [{ name: "codex" }] }),
    "openclaw.plugin.json": json(manifest("openclaw")),
    "plugin.yaml": 'name: root\nversion: "1.0.0"\nhooks:\n  - prefetch\n  - shutdown\n',
    "plugins/hermes/plugin.yaml": 'name: hermes\nversion: "1.0.0"\nhooks:\n  - prefetch\n',
    "package.json": json({ name: "pkg", version: "1.0.0", bin: { tool: "./bin/tool.js" } }),
    "plugins/hermes/provider.py":
      'MEMORY_TOOLS: tuple[str, ...] = (\n    # writers\n    "tool_one",\n    "tool_two",\n)\n',
  };
}

function writeTree(files: Files): string {
  const root = mkTemp("o2b-plugin-surface-");
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, ...path.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}

function render(files: Files): string {
  return renderPluginSurface(writeTree(files));
}

/** The lines of one section of a rendered text, without its heading. */
function section(text: string, source: string): string {
  const start = text.indexOf(`## ${source}\n`);
  if (start < 0) throw new Error(`no section ${source}`);
  const rest = text.slice(start + source.length + 4);
  const end = rest.indexOf("\n## ");
  return end < 0 ? rest : rest.slice(0, end);
}

/** The sections other than `source`, joined. */
function others(text: string, source: string): string {
  const own = `## ${source}\n${section(text, source)}`;
  return text.replace(own, "");
}

function captured(
  run: (sinks: { stdout: (t: string) => void; stderr: (t: string) => void }) => number,
): { code: number; stdout: string; stderr: string } {
  let stdout = "";
  let stderr = "";
  const code = run({ stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, stdout, stderr };
}

describe("the plugin surface", () => {
  test("the recorded surface is current", () => {
    const result = captured((sinks) =>
      runPluginSurface({
        root: REPO_ROOT,
        check: true,
        text: renderPluginSurface(REPO_ROOT),
        ...sinks,
      }),
    );
    if (result.code !== 0) throw new Error(result.stderr);
    expect(result.code).toBe(0);
  });

  test("the synthetic tree renders every kind of section", () => {
    const text = render(sources());
    expect(text.startsWith("# Plugin surface of Open Second Brain.\n")).toBe(true);
    expect(text.endsWith("\n")).toBe(true);
    for (const source of Object.keys(sources())) expect(text).toContain(`## ${source}\n`);
    expect(section(text, "plugins/hermes/provider.py")).toBe("tool_one\ntool_two\n\n");
  });

  test("a skill description is recorded in that skill's section only", () => {
    const files = sources();
    const before = render(files);
    const after = render({
      ...files,
      "skills/alpha/SKILL.md": files["skills/alpha/SKILL.md"]!.replace("first", "changed"),
    });
    expect(after).not.toBe(before);
    expect(others(after, "skills/alpha/SKILL.md")).toBe(others(before, "skills/alpha/SKILL.md"));
  });

  test("a new skill is recorded", () => {
    const after = render({
      ...sources(),
      "skills/gamma/SKILL.md": "---\nname: gamma\ndescription: A new skill.\n---\n",
    });
    expect(after).toContain("## skills/gamma/SKILL.md\nname: gamma\n");
  });

  for (const [what, from, to] of [
    ["a matcher", '"matcher": "startup"', '"matcher": "resume"'],
    ["a status message", '"statusMessage": "Starting"', '"statusMessage": "Booting"'],
    ["a command", '"command": "run stop"', '"command": "run halt"'],
  ] as const) {
    test(`a hook definition is recorded: ${what}`, () => {
      const files = sources();
      const changed = files["hooks/hooks.json"]!.replace(from, to);
      expect(changed).not.toBe(files["hooks/hooks.json"]);
      expect(render({ ...files, "hooks/hooks.json": changed })).not.toBe(render(files));
    });
  }

  test("key order is not surface, list order is", () => {
    const files = sources();
    const reordered = json({
      keywords: ["a", "b"],
      description: "The claude manifest.",
      version: "1.0.0",
      name: "claude",
    });
    expect(render({ ...files, ".claude-plugin/plugin.json": reordered })).toBe(render(files));
    const listed = json({ ...manifest("claude"), keywords: ["b", "a"] });
    expect(render({ ...files, ".claude-plugin/plugin.json": listed })).not.toBe(render(files));
  });

  test("a version is not recorded", () => {
    const files = sources();
    const bumped: Files = { ...files };
    for (const path of [
      ".claude-plugin/plugin.json",
      ".codex-plugin/plugin.json",
      "plugins/codex/.codex-plugin/plugin.json",
      "openclaw.plugin.json",
    ]) {
      bumped[path] = files[path]!.replace('"1.0.0"', '"9.9.9"');
    }
    for (const path of ["plugin.yaml", "plugins/hermes/plugin.yaml"]) {
      bumped[path] = files[path]!.replace('version: "1.0.0"', 'version: "9.9.9"');
    }
    expect(render(bumped)).toBe(render(files));
  });

  test("the two plugin.yaml files are recorded apart", () => {
    const files = sources();
    const before = render(files);
    const after = render({
      ...files,
      "plugin.yaml": files["plugin.yaml"]!.replace("  - shutdown\n", ""),
    });
    expect(section(after, "plugin.yaml")).not.toBe(section(before, "plugin.yaml"));
    expect(others(after, "plugin.yaml")).toBe(others(before, "plugin.yaml"));
  });

  test("the curated tool list is recorded in order", () => {
    const files = sources();
    const swapped = files["plugins/hermes/provider.py"]!.replace(
      '"tool_one",\n    "tool_two",',
      '"tool_two",\n    "tool_one",',
    );
    expect(render({ ...files, "plugins/hermes/provider.py": swapped })).not.toBe(render(files));
  });
});

describe("a broken source is an error that names it", () => {
  const cases: ReadonlyArray<readonly [string, string, (files: Files) => Files | string]> = [
    [
      "a source file removed",
      ".codex-plugin/plugin.json",
      (f) => omit(f, ".codex-plugin/plugin.json"),
    ],
    [
      "a JSON file that does not parse",
      "openclaw.plugin.json",
      (f) => ({ ...f, "openclaw.plugin.json": "{ not json" }),
    ],
    [
      "a SKILL.md without a header block",
      "skills/beta/SKILL.md",
      (f) => ({ ...f, "skills/beta/SKILL.md": "# Beta without a header\n" }),
    ],
    [
      "a SKILL.md whose header block does not open its first line",
      "skills/beta/SKILL.md",
      (f) => ({ ...f, "skills/beta/SKILL.md": "# Intro\n---\nname: beta\n---\n" }),
    ],
    [
      "a plain file under skills/",
      "skills/README.md",
      (f) => ({ ...f, "skills/README.md": "x\n" }),
    ],
    [
      "a directory under skills/ without a SKILL.md",
      "skills/empty",
      (f) => ({ ...f, "skills/empty/notes.md": "x\n" }),
    ],
    [
      "a JSON manifest without version",
      ".claude-plugin/plugin.json",
      (f) => ({ ...f, ".claude-plugin/plugin.json": json({ name: "claude" }) }),
    ],
    [
      "a plugin.yaml without a version line",
      "plugins/hermes/plugin.yaml",
      (f) => ({ ...f, "plugins/hermes/plugin.yaml": "name: hermes\n" }),
    ],
    [
      "a provider.py without the tuple",
      "plugins/hermes/provider.py",
      (f) => ({ ...f, "plugins/hermes/provider.py": "OTHER = ()\n" }),
    ],
    [
      "a provider.py whose tuple is empty",
      "plugins/hermes/provider.py",
      (f) => ({ ...f, "plugins/hermes/provider.py": "MEMORY_TOOLS: tuple[str, ...] = (\n)\n" }),
    ],
  ];
  for (const [what, source, change] of cases) {
    test(what, () => {
      const files = change(sources());
      expect(() => render(files as Files)).toThrow(source);
    });
  }
});

function omit(files: Files, path: string): Files {
  const out = { ...files };
  delete out[path];
  return out;
}

describe("the check form", () => {
  const recorded = "# line one\n# line two\n# line three\n";

  function check(root: string): { code: number; stdout: string; stderr: string } {
    return captured((s) => runPluginSurface({ root, check: true, text: recorded, ...s }));
  }

  test("a recorded file that differs in one character fails with its line", () => {
    const root = mkTemp("o2b-plugin-surface-check-");
    expect(
      captured((s) => runPluginSurface({ root, check: false, text: recorded, ...s })).code,
    ).toBe(0);
    const file = join(root, ...PLUGIN_SURFACE_PATH.split("/"));
    writeFileSync(file, recorded.replace("three", "threE"));
    const result = check(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${PLUGIN_SURFACE_PATH}: differs at line 3\n`);
    expect(result.stderr).toContain(PLUGIN_SURFACE_UPDATE_COMMAND);
    expect(readFileSync(file, "utf8")).toBe(recorded.replace("three", "threE"));
  });

  test("a missing recorded file fails as missing", () => {
    const root = mkTemp("o2b-plugin-surface-check-");
    const result = check(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${PLUGIN_SURFACE_PATH}: missing\n`);
  });

  test("an equal recorded file passes", () => {
    const root = mkTemp("o2b-plugin-surface-check-");
    captured((s) => runPluginSurface({ root, check: false, text: recorded, ...s }));
    expect(check(root).code).toBe(0);
  });

  test("an unknown argument is a usage error", () => {
    expect(pluginSurfaceMain(["--frobnicate"])).toBe(2);
  });
});

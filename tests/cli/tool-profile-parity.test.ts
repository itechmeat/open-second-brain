/**
 * The tool profile an `o2b mcp` launch names serves the surface written out
 * here, built without the profile code (OpenSpec change
 * `relocate-serving-and-migration`, design Decision 5): the scope is the
 * explicit one or else the profile's, a windowed profile allows the writer
 * set followed by its window's additions as the tool registrations give
 * them, and each explicit window field replaces the profile's field.
 *
 * The command line resolves the profile choice below the entry units and
 * leaves the window named; the tool surface expands it. A named window that
 * reaches capability evaluation unexpanded, or names no registered window,
 * fails instead of serving the full surface.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { TOOL_SCOPE, TOOL_SCOPES, type ToolScope } from "../../src/core/serving/index.ts";
import type { RuntimeCapabilityWindow } from "../../src/core/serving/index.ts";
import { evaluateToolCapabilities } from "../../src/mcp/capabilities.ts";
import { windowTools, writerSet } from "../../src/mcp/registrations/compose.ts";
import { TOOL_OWNERS } from "../../src/mcp/registrations/owners.ts";
import { buildToolTable, evaluateToolSurface } from "../../src/mcp/tools.ts";

const PROFILE_ENV = "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE";
const USAGE_EXIT = 2;
const SERVER_NAME = "parity";
const REGISTRATIONS = TOOL_OWNERS.flat();

/** Each profile's own scope and whether it narrows to its registered window. */
const PROFILES: Readonly<Record<string, { scope: ToolScope; windowed: boolean }>> = {
  full: { scope: TOOL_SCOPE.full, windowed: false },
  writer: { scope: TOOL_SCOPE.writer, windowed: false },
  catalog: { scope: TOOL_SCOPE.catalog, windowed: false },
  recall: { scope: TOOL_SCOPE.full, windowed: true },
  minimal: { scope: TOOL_SCOPE.full, windowed: true },
};

const ALLOWED = ["brain_search", "brain_note", "schema_apply_mutations"];
const DISABLED = ["brain_search", "brain_feedback"];
const MAX_TOOLS = 3;

/** One override beside a profile: its flags and the window fields it sets. */
interface Override {
  readonly name: string;
  readonly argv: string[];
  readonly scope?: ToolScope;
  readonly window?: RuntimeCapabilityWindow;
}

function overridesFor(profileScope: ToolScope): Override[] {
  return [
    { name: "alone", argv: [] },
    ...TOOL_SCOPES.filter((scope) => scope !== profileScope).map((scope) => ({
      name: `--scope ${scope}`,
      argv: ["--scope", scope],
      scope,
    })),
    {
      name: "--allow-tool",
      argv: ALLOWED.flatMap((tool) => ["--allow-tool", tool]),
      window: { allowedTools: ALLOWED },
    },
    {
      name: "--disable-tool",
      argv: DISABLED.flatMap((tool) => ["--disable-tool", tool]),
      window: { disabledTools: DISABLED },
    },
    {
      name: "--max-tools",
      argv: ["--max-tools", String(MAX_TOOLS)],
      window: { maxTools: MAX_TOOLS },
    },
  ];
}

/** The window a profile alone narrows to, written out from the registrations. */
function profileWindow(profile: string): RuntimeCapabilityWindow | undefined {
  if (!PROFILES[profile]!.windowed) return undefined;
  return { allowedTools: [...writerSet(REGISTRATIONS), ...windowTools(REGISTRATIONS, profile)] };
}

/** Each explicit field replaces the profile's field. */
function expectedWindow(
  profile: RuntimeCapabilityWindow | undefined,
  explicit: RuntimeCapabilityWindow | undefined,
): RuntimeCapabilityWindow | undefined {
  if (profile === undefined) return explicit;
  if (explicit === undefined) return profile;
  return { ...profile, ...explicit };
}

/** What a surface serves: the tool names in order and the capability report. */
function served(evaluation: ReturnType<typeof evaluateToolCapabilities>) {
  return { tools: evaluation.tools.map((tool) => tool.name), report: evaluation.report };
}

let scratch: string;
let config: string;
let savedProfile: string | undefined;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "o2b-profile-parity-"));
  config = join(scratch, "no-such-config.yaml");
  savedProfile = process.env[PROFILE_ENV];
  delete process.env[PROFILE_ENV];
});

afterEach(() => {
  if (savedProfile === undefined) delete process.env[PROFILE_ENV];
  else process.env[PROFILE_ENV] = savedProfile;
  rmSync(scratch, { recursive: true, force: true });
});

/** The launch `o2b mcp --config <none> <argv>` resolves, with its refusal text. */
async function launch(argv: string[]) {
  let refusal = "";
  const resolved = await resolveMcpLaunch(["--config", config, ...argv], (text) => {
    refusal += text;
  });
  return { resolved, refusal };
}

describe("each profile serves the surface written out from the registrations", () => {
  for (const [profile, facts] of Object.entries(PROFILES)) {
    for (const override of overridesFor(facts.scope)) {
      test(`${profile}, ${override.name}`, async () => {
        const { resolved, refusal } = await launch(["--tool-profile", profile, ...override.argv]);
        if (typeof resolved === "number" || resolved.kind !== "serve") {
          throw new Error(
            `o2b mcp did not resolve a served launch: ${String(resolved)} ${refusal}`,
          );
        }
        const scope = override.scope ?? facts.scope;
        const window = expectedWindow(profileWindow(profile), override.window);
        const expected = evaluateToolCapabilities(buildToolTable(scope), {
          scope,
          serverName: SERVER_NAME,
          ...(window !== undefined ? { window } : {}),
        });
        const actual = evaluateToolSurface({
          scope: resolved.scope,
          serverName: SERVER_NAME,
          ...(resolved.capabilityWindow !== undefined ? { window: resolved.capabilityWindow } : {}),
        });
        expect(served(actual)).toEqual(served(expected));
      });
    }
  }
});

describe("a name that is no profile is refused", () => {
  test.each([["bogus"], ["constructor"]])(
    "--tool-profile %s exits with the usage code",
    async (name) => {
      const { resolved, refusal } = await launch(["--tool-profile", name]);
      expect({ resolved, named: refusal.includes(`unknown tool profile "${name}"`) }).toEqual({
        resolved: USAGE_EXIT,
        named: true,
      });
    },
  );
});

describe("a named window reaches the tools only expanded", () => {
  test.each([["recall"], ["minimal"]])(
    "capability evaluation refuses the %s window unexpanded",
    (name) => {
      const window: RuntimeCapabilityWindow = { registeredWindow: name };
      expect(() =>
        evaluateToolCapabilities(buildToolTable(TOOL_SCOPE.full), {
          scope: TOOL_SCOPE.full,
          serverName: SERVER_NAME,
          window,
        }),
      ).toThrow(name);
    },
  );

  test.each([["recall"], ["minimal"]])(
    "an allow list set to undefined keeps the %s window's restriction",
    (name) => {
      const window: RuntimeCapabilityWindow = { registeredWindow: name, allowedTools: undefined };
      const expected = evaluateToolCapabilities(buildToolTable(TOOL_SCOPE.full), {
        scope: TOOL_SCOPE.full,
        serverName: SERVER_NAME,
        window: profileWindow(name)!,
      });
      const actual = evaluateToolSurface({
        scope: TOOL_SCOPE.full,
        serverName: SERVER_NAME,
        window,
      });
      expect(served(actual)).toEqual(served(expected));
    },
  );

  test("the tool surface refuses a window no registration carries", () => {
    const name = "no-such-window";
    const window: RuntimeCapabilityWindow = { registeredWindow: name };
    expect(() =>
      evaluateToolSurface({ scope: TOOL_SCOPE.full, serverName: SERVER_NAME, window }),
    ).toThrow(name);
  });
});

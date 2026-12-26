import { describe, expect, test } from "bun:test";
import {
  entriesPart,
  mergeMcpServers,
  removeMcpServers,
  JsonMergeError,
} from "../../../src/core/install/json-merge.ts";
import type { McpPayload } from "../../../src/core/install/types.ts";

const O2B_PAYLOAD: McpPayload = {
  full: {
    command: "o2b",
    args: ["mcp", "--vault", "/home/u/vault"],
    env: { VAULT_AGENT_NAME: "claude-vps-agent", VAULT_TIMEZONE: "Europe/Belgrade" },
  },
  writer: {
    command: "o2b",
    args: ["mcp", "--writer-only", "--vault", "/home/u/vault"],
    env: { VAULT_AGENT_NAME: "claude-vps-agent", VAULT_TIMEZONE: "Europe/Belgrade" },
  },
};

describe("mergeMcpServers", () => {
  test("creates file from scratch when input is empty", () => {
    const out = mergeMcpServers("", O2B_PAYLOAD);
    const parsed = JSON.parse(out);
    expect(Object.keys(parsed.mcpServers)).toEqual([
      "open-second-brain",
      "open-second-brain-writer",
    ]);
    expect(out.endsWith("\n")).toBe(true);
  });

  test("creates file from null/undefined-ish empty whitespace", () => {
    const out = mergeMcpServers("   \n  ", O2B_PAYLOAD);
    const parsed = JSON.parse(out);
    expect(parsed.mcpServers["open-second-brain"]).toBeDefined();
  });

  test("preserves unrelated mcpServers keys, O2B keys appended", () => {
    const before = `{
  "mcpServers": {
    "other": { "command": "x", "args": [] }
  }
}
`;
    const out = mergeMcpServers(before, O2B_PAYLOAD);
    const parsed = JSON.parse(out);
    expect(Object.keys(parsed.mcpServers)).toEqual([
      "other",
      "open-second-brain",
      "open-second-brain-writer",
    ]);
    expect(parsed.mcpServers.other).toEqual({ command: "x", args: [] });
  });

  test("preserves unrelated top-level keys", () => {
    const before = `{
  "theme": "dark",
  "mcpServers": {}
}
`;
    const out = mergeMcpServers(before, O2B_PAYLOAD);
    const parsed = JSON.parse(out);
    expect(parsed.theme).toBe("dark");
  });

  test("overwrites old O2B keys with current canonical payload", () => {
    const before = `{
  "mcpServers": {
    "open-second-brain": { "command": "o2b", "args": ["mcp", "--vault", "/OLD"] }
  }
}
`;
    const out = mergeMcpServers(before, O2B_PAYLOAD);
    const parsed = JSON.parse(out);
    expect(parsed.mcpServers["open-second-brain"].args).toEqual([
      "mcp",
      "--vault",
      "/home/u/vault",
    ]);
  });

  test("uses different top-level key when overridden (kiro/gemini-style)", () => {
    const before = `{
  "mcp_servers": {
    "other": { "command": "x" }
  }
}
`;
    const out = mergeMcpServers(before, O2B_PAYLOAD, { topLevelKey: "mcp_servers" });
    const parsed = JSON.parse(out);
    expect(parsed.mcp_servers["open-second-brain"]).toBeDefined();
    expect(parsed.mcp_servers.other.command).toBe("x");
  });

  test("preserves 4-space indent", () => {
    const before = `{
    "mcpServers": {
        "other": { "command": "x" }
    }
}
`;
    const out = mergeMcpServers(before, O2B_PAYLOAD);
    // 4-space indent detection: at least one line starts with exactly 4 spaces followed by a quote
    expect(out.split("\n").some((l) => /^ {4}"/.test(l))).toBe(true);
  });

  test("rejects malformed JSON with file context", () => {
    expect(() => mergeMcpServers('{ "mcpServers":', O2B_PAYLOAD)).toThrow(JsonMergeError);
  });
});

describe("removeMcpServers", () => {
  test("removes both O2B keys, preserves others", () => {
    const before = mergeMcpServers(
      `{
  "mcpServers": {
    "other": { "command": "x" }
  }
}
`,
      O2B_PAYLOAD,
    );
    const after = removeMcpServers(before);
    const parsed = JSON.parse(after);
    expect(parsed.mcpServers["open-second-brain"]).toBeUndefined();
    expect(parsed.mcpServers["open-second-brain-writer"]).toBeUndefined();
    expect(parsed.mcpServers.other).toEqual({ command: "x" });
  });

  test("noop when O2B keys not present", () => {
    const before = `{
  "mcpServers": { "other": { "command": "x" } }
}
`;
    const after = removeMcpServers(before);
    const parsed = JSON.parse(after);
    expect(parsed.mcpServers.other).toEqual({ command: "x" });
  });

  test("noop on empty input", () => {
    expect(removeMcpServers("")).toBe("");
  });

  test("custom topLevelKey works for remove too", () => {
    const before = `{
  "mcp_servers": {
    "open-second-brain": { "command": "o2b" },
    "other": { "command": "x" }
  }
}
`;
    const after = removeMcpServers(before, { topLevelKey: "mcp_servers" });
    const parsed = JSON.parse(after);
    expect(parsed.mcp_servers["open-second-brain"]).toBeUndefined();
    expect(parsed.mcp_servers.other.command).toBe("x");
  });
});

// opencode-style entry shape: `{type, command: [bin, ...args], environment, enabled}`.
const opencodeShape = (e: {
  command: string;
  args: readonly string[];
  env?: Record<string, string>;
}) => ({
  type: "local",
  command: [e.command, ...e.args],
  ...(e.env && Object.keys(e.env).length > 0 ? { environment: { ...e.env } } : {}),
  enabled: true,
});

describe("the entries of a seat that only reads", () => {
  const READING: McpPayload = {
    full: { ...O2B_PAYLOAD.full, args: ["mcp", "--read-only", "--vault", "/home/u/vault"] },
    writer: null,
  };
  const other = { command: "x", args: ["1"] };

  test("a merge writes the one entry and takes the writer away", () => {
    const before = JSON.stringify({ mcpServers: { other }, theme: "dark" }, null, 2) + "\n";
    const both = mergeMcpServers(before, O2B_PAYLOAD);
    const one = mergeMcpServers(both, READING);
    expect(JSON.parse(one)).toEqual({
      mcpServers: { other, "open-second-brain": READING.full },
      theme: "dark",
    });
    expect(mergeMcpServers(one, READING)).toBe(one);
    expect(mergeMcpServers(one, O2B_PAYLOAD)).toBe(both);
    expect(removeMcpServers(one)).toBe(before);
  });

  test("a writer that came back is taken away though the other entry is right", () => {
    const one = JSON.parse(mergeMcpServers("", READING));
    one.mcpServers["open-second-brain-writer"] = O2B_PAYLOAD.writer;
    const next = mergeMcpServers(JSON.stringify(one), READING);
    expect(Object.keys(JSON.parse(next).mcpServers)).toEqual(["open-second-brain"]);
  });

  test("the entries of each seat are ones a version of ours wrote, and no mixture is", () => {
    const servers = (payload: McpPayload) => JSON.parse(mergeMcpServers("", payload)).mcpServers;
    const ours = (block: Record<string, unknown>) => entriesPart("", block, O2B_PAYLOAD).ours();
    expect(ours(servers(O2B_PAYLOAD))).toBe(true);
    expect(ours(servers(READING))).toBe(true);
    expect(ours({ ...servers(O2B_PAYLOAD), ...servers(READING) })).toBe(false);
    const { "open-second-brain": alone } = servers(O2B_PAYLOAD);
    expect(ours({ "open-second-brain": alone })).toBe(false);
  });
});

describe("mergeMcpServers serializeEntry injection", () => {
  test("custom serializeEntry controls the on-disk entry shape", () => {
    const out = mergeMcpServers("", O2B_PAYLOAD, {
      topLevelKey: "mcp",
      serializeEntry: opencodeShape,
    });
    const parsed = JSON.parse(out);
    const full = parsed.mcp["open-second-brain"];
    expect(full.type).toBe("local");
    expect(full.command).toEqual(["o2b", "mcp", "--vault", "/home/u/vault"]);
    expect(full.environment).toEqual({
      VAULT_AGENT_NAME: "claude-vps-agent",
      VAULT_TIMEZONE: "Europe/Belgrade",
    });
    expect(full.enabled).toBe(true);
    expect(full.args).toBeUndefined();
    expect(full.env).toBeUndefined();
  });

  test("custom serializeEntry preserves user-authored sibling entries", () => {
    const before = `{
  "mcp": { "other": { "type": "remote", "url": "https://x" } },
  "theme": "dark"
}
`;
    const out = mergeMcpServers(before, O2B_PAYLOAD, {
      topLevelKey: "mcp",
      serializeEntry: opencodeShape,
    });
    const parsed = JSON.parse(out);
    expect(parsed.theme).toBe("dark");
    expect(parsed.mcp.other).toEqual({ type: "remote", url: "https://x" });
    expect(parsed.mcp["open-second-brain-writer"].command).toEqual([
      "o2b",
      "mcp",
      "--writer-only",
      "--vault",
      "/home/u/vault",
    ]);
  });

  test("omitting serializeEntry keeps the default shape byte-identical", () => {
    const explicit = mergeMcpServers("", O2B_PAYLOAD, { serializeEntry: undefined });
    const implicit = mergeMcpServers("", O2B_PAYLOAD);
    expect(explicit).toBe(implicit);
    const parsed = JSON.parse(implicit);
    expect(parsed.mcpServers["open-second-brain"]).toEqual({
      command: "o2b",
      args: ["mcp", "--vault", "/home/u/vault"],
      env: { VAULT_AGENT_NAME: "claude-vps-agent", VAULT_TIMEZONE: "Europe/Belgrade" },
    });
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { ConfigReadError, parseSimpleYaml } from "../../src/core/paths/index.ts";
import {
  configuredVaultKey,
  defaultConfigPath,
  discoverConfig,
  resolveAgentName,
  resolveBacklogNudgeEnabled,
  resolveLogCatchupEnabled,
  resolveExposeHostPaths,
  resolveLinkOutputFormat,
  resolveDecisionRecallMaxPerSession,
  resolveDecisionRecallMinSpacingTurns,
  resolveRecallAdequacyThresholds,
  resolveSkillRewriteModeConfig,
  resolveSkillsAttachTriggers,
  resolveSkillsDir,
  resolveTimezone,
  resolveVault,
  setConfigValue,
  setConfigJsonValue,
  validateTimezoneName,
  vaultStoreReference,
  VAULT_STORE_REF_PREFIX,
} from "../../src/core/config.ts";
import { redactConfigMapping } from "../../src/core/egress/guard.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

let tmp: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-config-test-"));
  for (const k of [
    "OPEN_SECOND_BRAIN_CONFIG",
    "XDG_CONFIG_HOME",
    "VAULT_DIR",
    "VAULT_AGENT_NAME",
    "VAULT_TIMEZONE",
    "OBSIDIAN_LINK_FORMAT",
    "OPEN_SECOND_BRAIN_SKILLS_DIR",
    "OPEN_SECOND_BRAIN_SKILLS_ATTACH_TRIGGERS",
    "OPEN_SECOND_BRAIN_RECALL_ADEQUACY_SUFFICIENT",
    "OPEN_SECOND_BRAIN_RECALL_ADEQUACY_WEAK",
    "OPEN_SECOND_BRAIN_RECALL_ADEQUACY_MIN_RESULTS",
    "OPEN_SECOND_BRAIN_EXPOSE_HOST_PATHS",
    "OPEN_SECOND_BRAIN_BACKLOG_NUDGE_ENABLED",
    "OPEN_SECOND_BRAIN_LOG_CATCHUP_ENABLED",
    "OPEN_SECOND_BRAIN_DECISION_RECALL_MAX_PER_SESSION",
    "OPEN_SECOND_BRAIN_DECISION_RECALL_MIN_SPACING_TURNS",
    "OPEN_SECOND_BRAIN_SKILL_REWRITE_MODE",
  ]) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("defaultConfigPath", () => {
  test("uses OPEN_SECOND_BRAIN_CONFIG env override when set", () => {
    const p = join(tmp, "custom.yaml");
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = p;
    expect(defaultConfigPath()).toBe(p);
  });

  test("uses XDG_CONFIG_HOME when set without override", () => {
    process.env["XDG_CONFIG_HOME"] = tmp;
    expect(defaultConfigPath()).toBe(join(tmp, "open-second-brain", "config.yaml"));
  });
});

describe("parseSimpleYaml", () => {
  test("parses key: value lines", () => {
    const data = parseSimpleYaml("instance_name: Test Brain\nruntime: hermes\n");
    expect(data["instance_name"]).toBe("Test Brain");
    expect(data["runtime"]).toBe("hermes");
  });

  test("strips surrounding quotes", () => {
    const data = parseSimpleYaml("vault: \"/path\"\nname: 'X'\n");
    expect(data["vault"]).toBe("/path");
    expect(data["name"]).toBe("X");
  });

  test("skips comments and blanks", () => {
    const data = parseSimpleYaml("# top\n\nkey: val\n# trailing");
    expect(data).toEqual({ key: "val" });
  });
});

describe("discoverConfig", () => {
  test("reports missing config", () => {
    const p = join(tmp, "missing.yaml");
    const r = discoverConfig(p);
    expect(r.exists).toBe(false);
    expect(r.path).toBe(p);
    expect(r.data).toEqual({});
  });

  test("reads simple key: value yaml", () => {
    const p = join(tmp, "config.yaml");
    writeFileSync(p, "instance_name: Test Brain\nruntime: hermes\n");
    const r = discoverConfig(p);
    expect(r.exists).toBe(true);
    expect(r.data["instance_name"]).toBe("Test Brain");
    expect(r.data["runtime"]).toBe("hermes");
  });

  /**
   * Corrected assertion: this used to expect `exists: false` for a
   * directory in the config file's place, which is the collapse the read
   * split removed. "Missing" is what every resolver reads as "the operator
   * set nothing, use the default"; something IS at this path, and whatever
   * the operator configured is not in force. It raises now, exactly as the
   * matching case on `_brain.yaml` does. Full coverage of the two
   * conditions - including the unreadable directory and the untraversable
   * parent - lives in `config-read-failure.test.ts`.
   */
  test("raises on a directory in the config file's place", () => {
    expect(() => discoverConfig(tmp)).toThrow(ConfigReadError);
  });

  /**
   * Corrected assertion, and a corrected name: this used to be called
   * "reports invalid utf8 as missing" while asserting only that the
   * returned path equalled the input path - true of every outcome,
   * including the crash. It never checked `exists` or `data`, and the
   * behaviour it accepted was neither of the two conditions: a lossy
   * decode produced `exists: true` with `data: {}`, which every resolver
   * reads as "the operator set nothing".
   *
   * Bytes that do not decode are the canonical PRESENT BUT UNREADABLE
   * case. The parser's tolerance is a contract about SHAPE (`key: value`
   * versus nested blocks, parity with the legacy Python reader), not about
   * encoding, and the write path makes the difference destructive:
   * `setConfigValue` merges onto what it read, so a lossy decode would
   * persist the operator's file with every undecodable byte replaced.
   */
  test("raises on bytes that are not valid utf8, rather than parsing them lossily", () => {
    const p = join(tmp, "config.yaml");
    writeFileSync(p, Buffer.from([0xff, 0xfe, 0x00]));
    let caught: unknown;
    try {
      discoverConfig(p);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigReadError);
    expect((caught as ConfigReadError).path).toBe(p);
    expect((caught as ConfigReadError).message).toContain(p);
  });

  /** The opposite outcome: valid UTF-8 beyond ASCII stays readable. */
  test("non-ascii utf8 values are read, not refused", () => {
    const p = join(tmp, "config.yaml");
    writeFileSync(p, 'instance_name: "Mon deuxième cerveau"\n', "utf8");
    expect(discoverConfig(p).data["instance_name"]).toBe("Mon deuxième cerveau");
  });
});

describe("setConfigValue", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "keeps an existing private config private and creates new configs owner-only",
    () => {
      const existing = join(tmp, "existing.yaml");
      writeFileSync(existing, "installation_secret: old\n", { mode: 0o600 });
      chmodSync(existing, 0o600);
      setConfigValue("dream_agent_command", "claude", existing);
      expect(statSync(existing).mode & 0o777).toBe(0o600);

      const created = join(tmp, "created.yaml");
      setConfigValue("installation_secret", "new-secret", created);
      expect(statSync(created).mode & 0o077).toBe(0);

      const json = join(tmp, "json.yaml");
      writeFileSync(json, "dream_agent_command: old\n", { mode: 0o600 });
      chmodSync(json, 0o600);
      setConfigJsonValue("dream_agent_command", ["/opt/agent", "two words"], json);
      expect(statSync(json).mode & 0o777).toBe(0o600);
    },
  );

  test("persists key value as quoted yaml line", () => {
    const p = join(tmp, "config.yaml");
    setConfigValue("vault", "/some/path", p);
    const r = discoverConfig(p);
    expect(r.exists).toBe(true);
    expect(r.data["vault"]).toBe("/some/path");
  });

  test("merges with existing keys (does not lose them)", () => {
    const p = join(tmp, "config.yaml");
    setConfigValue("vault", "/v", p);
    setConfigValue("agent_name", "tester", p);
    const r = discoverConfig(p);
    expect(r.data["vault"]).toBe("/v");
    expect(r.data["agent_name"]).toBe("tester");
  });

  test("rejects values with disallowed characters", () => {
    const p = join(tmp, "config.yaml");
    expect(() => setConfigValue("vault", 'evil"value', p)).toThrow(/disallowed character/);
    expect(() => setConfigValue("vault", "with\nnewline", p)).toThrow(/disallowed character/);
  });

  test("persists secret references without resolving them", () => {
    const p = join(tmp, "config.yaml");
    setConfigValue("github_token", "$secret:GITHUB_TOKEN", p);

    const r = discoverConfig(p);

    expect(r.data["github_token"]).toBe("$secret:GITHUB_TOKEN");
  });
});

describe("redactConfigMapping", () => {
  // `redactMapping` lived in config.ts and matched five substrings against
  // key NAMES only. It is now the shared redactor's structured pass,
  // reached through the egress module, and it inspects values too.
  test("redacts secret-like keys", () => {
    const out = redactConfigMapping({ api_key: "abc", path: "/tmp/v", token: "xyz" });
    expect(out["api_key"]).toBe(REDACTION_PLACEHOLDER);
    expect(out["token"]).toBe(REDACTION_PLACEHOLDER);
    expect(out["path"]).toBe("/tmp/v");
  });

  test("redacts a credential value under a key name that suggests nothing", () => {
    const out = redactConfigMapping({ scratch: FAKE_VENDOR_KEY });
    expect(out["scratch"]).toBe(REDACTION_PLACEHOLDER);
  });
});

describe("resolveVault", () => {
  test("returns null when neither env nor config", () => {
    expect(resolveVault(join(tmp, "missing.yaml"))).toBeNull();
  });

  test("reads from env", () => {
    process.env["VAULT_DIR"] = "/tmp/env-vault";
    expect(resolveVault(join(tmp, "missing.yaml"))).toBe("/tmp/env-vault");
  });

  test("env wins over config", () => {
    process.env["VAULT_DIR"] = "/tmp/env-vault";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'vault: "/tmp/cfg-vault"\n');
    expect(resolveVault(cfg)).toBe("/tmp/env-vault");
  });

  test("reads from config when env unset", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'vault: "/tmp/cfg-vault"\n');
    expect(resolveVault(cfg)).toBe("/tmp/cfg-vault");
  });

  test("expands ~ in config value", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'vault: "~/my-vault"\n');
    const got = resolveVault(cfg);
    expect(got).not.toBeNull();
    expect(got!.startsWith("~")).toBe(false);
  });

  // Bun on Windows fails to make a folder that is there when its path climbs with `..`.
  test("a relative vault is the full path of its folder, wherever it is named", () => {
    const relative = join("..", "beside", "vault");
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, `vault: ${relative}\n`);
    expect(resolveVault(cfg)).toBe(resolve(relative));
    expect(configuredVaultKey(cfg)).toBe(resolve(relative));
    process.env["VAULT_DIR"] = relative;
    expect(resolveVault(join(tmp, "missing.yaml"))).toBe(resolve(relative));
  });

  test("a blank vault stays blank: it is not the folder the process runs in", () => {
    const blank = "   ";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, `vault: "${blank}"\n`);
    expect(resolveVault(cfg)).toBe(blank);
    expect(configuredVaultKey(cfg)).toBe(blank);
    process.env["VAULT_DIR"] = blank;
    expect(resolveVault(join(tmp, "missing.yaml"))).toBe(blank);
  });
});

describe("resolveAgentName", () => {
  test("env wins over config", () => {
    process.env["VAULT_AGENT_NAME"] = "from-env";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "agent_name: from-cfg\n");
    expect(resolveAgentName(cfg)).toBe("from-env");
  });

  test("env wins without opening an unreadable config file", () => {
    process.env["VAULT_AGENT_NAME"] = "env-agent";
    const dirPath = join(tmp, "config-dir");
    mkdirSync(dirPath, { recursive: true });
    expect(resolveAgentName(dirPath)).toBe("env-agent");
  });

  test("config provides fallback", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "agent_name: from-cfg\n");
    expect(resolveAgentName(cfg)).toBe("from-cfg");
  });

  test("accepts agentName key (camelCase)", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "agentName: camelCased\n");
    expect(resolveAgentName(cfg)).toBe("camelCased");
  });

  test("returns 'agent' literal when nothing configured", () => {
    expect(resolveAgentName(join(tmp, "missing.yaml"))).toBe("agent");
  });
});

describe("resolveSkillRewriteModeConfig", () => {
  test("env twin wins without opening an unreadable config file", () => {
    process.env["OPEN_SECOND_BRAIN_SKILL_REWRITE_MODE"] = "gated";
    const dirPath = join(tmp, "config-dir");
    mkdirSync(dirPath, { recursive: true });
    expect(resolveSkillRewriteModeConfig(dirPath)).toBe("gated");
  });
});

describe("resolveLinkOutputFormat", () => {
  test("defaults to wikilink", () => {
    expect(resolveLinkOutputFormat(join(tmp, "missing.yaml"))).toBe("wikilink");
  });

  test("reads markdown from config", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'link_output_format: "markdown"\n');
    expect(resolveLinkOutputFormat(cfg)).toBe("markdown");
  });

  test("invalid config falls back to wikilink", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'link_output_format: "html"\n');
    expect(resolveLinkOutputFormat(cfg)).toBe("wikilink");
  });

  test("OBSIDIAN_LINK_FORMAT env wins over config", () => {
    process.env["OBSIDIAN_LINK_FORMAT"] = "markdown";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'link_output_format: "wikilink"\n');
    expect(resolveLinkOutputFormat(cfg)).toBe("markdown");
  });

  test("empty OBSIDIAN_LINK_FORMAT env falls back to config", () => {
    process.env["OBSIDIAN_LINK_FORMAT"] = "   ";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'link_output_format: "markdown"\n');
    expect(resolveLinkOutputFormat(cfg)).toBe("markdown");
  });
});

describe("resolveTimezone", () => {
  test("validates IANA timezone names", () => {
    expect(validateTimezoneName("UTC")).toEqual({ ok: true, error: null });
    const invalid = validateTimezoneName("Not/A/Real/Zone");
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toBeString();
  });

  test("returns null when nothing configured", () => {
    expect(resolveTimezone(join(tmp, "missing.yaml"))).toBeNull();
  });

  test("reads valid IANA from config", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'timezone: "Europe/Belgrade"\n');
    expect(resolveTimezone(cfg)).toBe("Europe/Belgrade");
  });

  test("invalid IANA falls back to null", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'timezone: "Not/A/Real/Zone"\n');
    expect(resolveTimezone(cfg)).toBeNull();
  });

  test("env wins over config", () => {
    process.env["VAULT_TIMEZONE"] = "UTC";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'timezone: "Europe/Belgrade"\n');
    expect(resolveTimezone(cfg)).toBe("UTC");
  });
});

describe("resolveDecisionRecall config (B5)", () => {
  test("returns null when unset (feature disabled, byte-identical)", () => {
    const cfg = join(tmp, "missing.yaml");
    expect(resolveDecisionRecallMaxPerSession(cfg)).toBeNull();
    expect(resolveDecisionRecallMinSpacingTurns(cfg)).toBeNull();
  });

  test("reads non-negative integers from config", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(
      cfg,
      "decision_recall.max_per_session: 3\ndecision_recall.min_spacing_turns: 5\n",
    );
    expect(resolveDecisionRecallMaxPerSession(cfg)).toBe(3);
    expect(resolveDecisionRecallMinSpacingTurns(cfg)).toBe(5);
  });

  test("rejects non-integer / negative values as null", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "decision_recall.max_per_session: -1\n");
    expect(resolveDecisionRecallMaxPerSession(cfg)).toBeNull();
  });

  test("env wins over config", () => {
    process.env["OPEN_SECOND_BRAIN_DECISION_RECALL_MAX_PER_SESSION"] = "7";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "decision_recall.max_per_session: 2\n");
    expect(resolveDecisionRecallMaxPerSession(cfg)).toBe(7);
  });
});

describe("resolveSkillsDir", () => {
  test("returns null when neither env nor config", () => {
    expect(resolveSkillsDir(join(tmp, "missing.yaml"))).toBeNull();
  });

  test("returns null for an empty or whitespace value", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_dir: "   "\n');
    expect(resolveSkillsDir(cfg)).toBeNull();
  });

  test("reads an absolute path from config verbatim", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_dir: "/srv/skills"\n');
    expect(resolveSkillsDir(cfg)).toBe("/srv/skills");
  });

  test("env wins over config", () => {
    process.env["OPEN_SECOND_BRAIN_SKILLS_DIR"] = "/env/skills";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_dir: "/cfg/skills"\n');
    expect(resolveSkillsDir(cfg)).toBe("/env/skills");
  });

  test("expands ~ in config value", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_dir: "~/my-skills"\n');
    const got = resolveSkillsDir(cfg);
    expect(got).not.toBeNull();
    expect(got!.startsWith("~")).toBe(false);
    expect(isAbsolute(got!)).toBe(true);
  });

  test("anchors a relative config value to the config-file directory", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "skills_dir: nested/skills\n");
    expect(resolveSkillsDir(cfg)).toBe(resolve(dirname(cfg), "nested/skills"));
  });

  test("anchors a relative env value to the config-file directory (CWD-independent)", () => {
    process.env["OPEN_SECOND_BRAIN_SKILLS_DIR"] = "rel/skills";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "instance_name: x\n");
    const got = resolveSkillsDir(cfg);
    expect(got).toBe(resolve(dirname(cfg), "rel/skills"));
    expect(isAbsolute(got!)).toBe(true);
  });
});

describe("resolveSkillsAttachTriggers", () => {
  test("defaults to false when nothing configured", () => {
    expect(resolveSkillsAttachTriggers(join(tmp, "missing.yaml"))).toBe(false);
  });

  test("reads true from config", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_attach_triggers: "true"\n');
    expect(resolveSkillsAttachTriggers(cfg)).toBe(true);
  });

  test("accepts 1 as truthy", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_attach_triggers: "1"\n');
    expect(resolveSkillsAttachTriggers(cfg)).toBe(true);
  });

  test("any other value stays false", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_attach_triggers: "yes"\n');
    expect(resolveSkillsAttachTriggers(cfg)).toBe(false);
  });

  test("env wins over config", () => {
    process.env["OPEN_SECOND_BRAIN_SKILLS_ATTACH_TRIGGERS"] = "true";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'skills_attach_triggers: "false"\n');
    expect(resolveSkillsAttachTriggers(cfg)).toBe(true);
  });
});

describe("resolveRecallAdequacyThresholds", () => {
  test("defaults to 0.6 / 0.3 / 1 when unset", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "");
    expect(resolveRecallAdequacyThresholds(cfg)).toEqual({
      sufficient: 0.6,
      weak: 0.3,
      minResults: 1,
    });
  });

  test("reads configured floors and min_results", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(
      cfg,
      'recall_adequacy_sufficient: "0.75"\nrecall_adequacy_weak: "0.4"\nrecall_adequacy_min_results: "2"\n',
    );
    expect(resolveRecallAdequacyThresholds(cfg)).toEqual({
      sufficient: 0.75,
      weak: 0.4,
      minResults: 2,
    });
  });

  test("env overrides the config file", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'recall_adequacy_sufficient: "0.6"\n');
    process.env["OPEN_SECOND_BRAIN_RECALL_ADEQUACY_SUFFICIENT"] = "0.9";
    expect(resolveRecallAdequacyThresholds(cfg).sufficient).toBe(0.9);
  });

  test("rejects out-of-range floors", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'recall_adequacy_sufficient: "1.5"\n');
    expect(() => resolveRecallAdequacyThresholds(cfg)).toThrow();
  });

  test("rejects weak above sufficient", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'recall_adequacy_sufficient: "0.4"\nrecall_adequacy_weak: "0.6"\n');
    expect(() => resolveRecallAdequacyThresholds(cfg)).toThrow();
  });

  test("rejects a non-positive min_results", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'recall_adequacy_min_results: "0"\n');
    expect(() => resolveRecallAdequacyThresholds(cfg)).toThrow();
  });
});

describe("resolveExposeHostPaths", () => {
  test("defaults to false when unset", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "vault_path: /tmp/vault\n");
    expect(resolveExposeHostPaths(cfg)).toBe(false);
  });

  test("reads the config key", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "expose_host_paths: true\n");
    expect(resolveExposeHostPaths(cfg)).toBe(true);
  });

  test("env twin overrides", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "expose_host_paths: false\n");
    process.env["OPEN_SECOND_BRAIN_EXPOSE_HOST_PATHS"] = "true";
    expect(resolveExposeHostPaths(cfg)).toBe(true);
  });
});

describe("resolveBacklogNudgeEnabled", () => {
  test("defaults to false when nothing configured", () => {
    expect(resolveBacklogNudgeEnabled(join(tmp, "missing.yaml"))).toBe(false);
  });

  test("reads true from config", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'backlog_nudge_enabled: "true"\n');
    expect(resolveBacklogNudgeEnabled(cfg)).toBe(true);
  });

  test("accepts 1 as truthy", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'backlog_nudge_enabled: "1"\n');
    expect(resolveBacklogNudgeEnabled(cfg)).toBe(true);
  });

  test("any other value stays false", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'backlog_nudge_enabled: "yes"\n');
    expect(resolveBacklogNudgeEnabled(cfg)).toBe(false);
  });

  test("env wins over config", () => {
    process.env["OPEN_SECOND_BRAIN_BACKLOG_NUDGE_ENABLED"] = "true";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'backlog_nudge_enabled: "false"\n');
    expect(resolveBacklogNudgeEnabled(cfg)).toBe(true);
  });
});

describe("resolveLogCatchupEnabled", () => {
  test("defaults to false when nothing configured", () => {
    expect(resolveLogCatchupEnabled(join(tmp, "missing.yaml"))).toBe(false);
  });

  test("reads true from config", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'log_catchup_enabled: "true"\n');
    expect(resolveLogCatchupEnabled(cfg)).toBe(true);
  });

  test("accepts 1 as truthy", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'log_catchup_enabled: "1"\n');
    expect(resolveLogCatchupEnabled(cfg)).toBe(true);
  });

  test("any other value stays false", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'log_catchup_enabled: "yes"\n');
    expect(resolveLogCatchupEnabled(cfg)).toBe(false);
  });

  test("env wins over config", () => {
    process.env["OPEN_SECOND_BRAIN_LOG_CATCHUP_ENABLED"] = "true";
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, 'log_catchup_enabled: "false"\n');
    expect(resolveLogCatchupEnabled(cfg)).toBe(true);
  });
});

describe("vaultStoreReference", () => {
  test("has the vault:// prefix and 32 hex chars (128-bit keyed digest)", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "vault_path: /tmp/vault\n");
    const ref = vaultStoreReference("/some/vault", cfg, restrictToOwner);
    expect(ref.startsWith(VAULT_STORE_REF_PREFIX)).toBe(true);
    expect(ref).toMatch(/^vault:\/\/[0-9a-f]{32}$/);
  });

  test("is stable for the same vault and differs across vaults", () => {
    const cfg = join(tmp, "config.yaml");
    writeFileSync(cfg, "vault_path: /tmp/vault\n");
    expect(vaultStoreReference("/a/vault", cfg, restrictToOwner)).toBe(
      vaultStoreReference("/a/vault", cfg, restrictToOwner),
    );
    expect(vaultStoreReference("/a/vault", cfg, restrictToOwner)).not.toBe(
      vaultStoreReference("/b/vault", cfg, restrictToOwner),
    );
  });
});

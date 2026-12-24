import { openDream, type DreamOwnerGroup } from "../../../core/dream/index.ts";
import { machinePlace } from "../../../core/config.ts";
import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { setPrimaryAgent, type SetPrimaryAgentResult } from "../../../core/repairs/set-primary.ts";
import { brainVerbContext, parse, resolveBrainAgent } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";

/**
 * On a brain with a dream owner (change `agent-neutral-dream`, design D4)
 * naming the primary agent names the owner's agent: on the owner's device
 * the owner's agent becomes `name` at once (`o2b dream owner --here
 * --agent <name>`), and anywhere else the verb refuses with
 * `dream_not_owner`. A brain with no owner keeps the declared name only.
 * Store-backed changes share the pass lock with live dream work.
 */
function setPrimaryWithOwner<T>(
  dream: DreamOwnerGroup,
  vault: string | null,
  config: string,
  writer: string,
  name: string | null,
  write: () => T,
): T | InstanceType<DreamOwnerGroup["DreamNotOwnerError"]> {
  const opened = dream.openDreamOwnerStore(vault, machinePlace(config));
  if (opened.store === null) return write();
  const store = opened.store;
  return dream.withDreamPassLock(store, () => {
    const current = dream.readDreamOwner(store);
    const owner = current.owner;
    if (owner !== null && owner.device !== store.device) {
      return new dream.DreamNotOwnerError("elsewhere", owner, store.device, false);
    }
    if (owner !== null && name !== null) {
      dream.takeDreamOwner(store, name, { writer, authority: "human", force: false });
    }
    return write();
  });
}

interface SettingsWriteApi {
  setBrainSetting(
    write: {
      readonly authority: "human";
      readonly agent: string;
      readonly forgetDreamOwnerCheck: () => void;
    },
    name: string,
    value: unknown,
  ): { readonly previous: unknown; readonly value: unknown; readonly changed: boolean };
  unsetBrainSetting(
    write: {
      readonly authority: "human";
      readonly agent: string;
      readonly forgetDreamOwnerCheck: () => void;
    },
    name: string,
  ): { readonly previous: unknown; readonly value: unknown; readonly changed: boolean };
}

/**
 * On a store-only machine (or with no vault) `primary_agent` is a shared
 * settings record with human authority, written by the shared settings
 * writer; nothing under `Brain/` changes.
 */
function setPrimaryInStore(
  agent: string,
  name: string | null,
  settings: SettingsWriteApi,
): SetPrimaryAgentResult {
  const write = {
    authority: "human" as const,
    agent,
    forgetDreamOwnerCheck: () => {
      throw new Error("the write of the primary agent never clears the remembered owner check");
    },
  };
  const result =
    name === null
      ? settings.unsetBrainSetting(write, "primary_agent")
      : settings.setBrainSetting(write, "primary_agent", name);
  const asName = (v: unknown): string | null => (typeof v === "string" ? v : null);
  return { previous: asName(result.previous), next: asName(result.value), changed: result.changed };
}

export async function cmdBrainSetPrimary(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    clear: { type: "boolean" },
    json: { type: "boolean" },
    agent: { type: "string" },
  });
  const { vault, config } = brainVerbContext(flags, { vault: "optional" });

  let name: string | null;
  if (flags["clear"]) {
    if (positional.length > 0)
      return fail("brain set-primary --clear takes no positional argument");
    name = null;
  } else {
    if (positional.length < 1)
      return fail(
        "brain set-primary requires <name> or --clear; see `o2b brain set-primary --help`",
      );
    if (positional.length > 1) return fail("brain set-primary accepts a single <name> argument");
    const supplied = positional[0]!.trim();
    if (supplied.length === 0) return fail("brain set-primary <name> must be non-empty");
    name = supplied;
  }

  let result;
  const { openPolicy } = await import("../../../core/brain/policy/index.ts");
  const policy = openPolicy({
    vault,
    configPath: config,
    warn: permissionWarningSinkFor(vault, config),
  });
  try {
    const settings = await policy.settings();
    const agent = resolveBrainAgent(flags, config);
    const owners = await openDream().owner();
    const bound = setPrimaryWithOwner(owners, vault, config, agent, name, () =>
      vault === null || settings.brainSettingsFromStore()
        ? setPrimaryInStore(agent, name, settings)
        : setPrimaryAgent(vault, name),
    );
    if (bound instanceof owners.DreamNotOwnerError) {
      if (flags["json"]) {
        okJson({ ok: false, code: bound.code, owner: bound.owner, message: bound.message });
        return 1;
      }
      return fail(bound.message);
    }
    result = bound;
  } catch (exc) {
    return fail(`set-primary failed: ${(exc as Error).message ?? exc}`);
  } finally {
    policy.close();
  }

  if (flags["json"]) {
    okJson({ previous: result.previous, next: result.next, changed: result.changed });
    return 0;
  }

  const fmt = (v: string | null): string => v ?? "null";
  if (!result.changed) {
    ok(`primary_agent already set to ${fmt(result.next)}`);
  } else {
    ok(`primary_agent: ${fmt(result.previous)} → ${fmt(result.next)}`);
  }
  return 0;
}

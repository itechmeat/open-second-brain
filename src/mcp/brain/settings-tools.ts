import type { PolicyGroupsOf } from "../../core/brain/policy/index.ts";
import { SETTING_DREAM_AUTO } from "../../core/store/constants.ts";
import { openDream } from "../../core/dream/index.ts";
import { defaultConfigPath } from "../../core/config.ts";
/**
 * `brain_settings`: the agent's front door to the shared brain settings
 * (`../../core/brain/policy/settings-write.ts`), the MCP twin of
 * `o2b brain settings`. One tool, four actions: `get`, `list`, `set`,
 * `unset`.
 *
 * A write from here carries agent authority. On a store-only machine (and
 * on a server with no vault) it is a `setting-set` / `setting-unset`
 * record in the store, and a value the operator set (human authority) is
 * refused rather than written and outvoted by the fold. On an unswitched
 * machine it edits the vault's settings file. A setting that holds a
 * safety or privacy boundary (`OPERATOR_ONLY_SETTINGS`) is refused in
 * both modes with `operator_only_setting`. A key of the task board
 * (`BOARD_SETTINGS`) is set or unset at local reach only: below it the
 * board's local-reach line answers before anything is written.
 */

import { loadPermissionWarnings } from "../../core/runtime/index.ts";
import { BOARD_SETTINGS } from "../../core/paths/index.ts";
import { resolveAgentName, machinePlace } from "../../core/config.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type ToolDefinition,
} from "../tool-contract.ts";
import { BOARD_LOCAL_REACH_ONLY } from "./board-tools.ts";

/** The board's settings by name: a caller below local reach cannot change them (design D14). */
const BOARD_SETTING_KEYS: ReadonlySet<string> = new Set(BOARD_SETTINGS.map((s) => s.key));

/** Whether `name`, resolved as the settings resolve it (spaces, the `brain.` prefix), is a board key. */
function namesBoardSetting(
  resolve: (raw: string) => { readonly key: string },
  name: string,
): boolean {
  try {
    return BOARD_SETTING_KEYS.has(resolve(name).key);
  } catch {
    // A name that resolves to no setting is refused by the write itself.
    return false;
  }
}

const ACTIONS = ["get", "list", "set", "unset"] as const;
type SettingsAction = (typeof ACTIONS)[number];

function refusal(err: Error & { readonly code: string; readonly configKey?: string }): MCPError {
  return new MCPError(INVALID_PARAMS, `brain_settings: ${err.message}`, {
    code: err.code,
    ...(err.configKey !== undefined ? { config_key: err.configKey } : {}),
  });
}

/**
 * What the write of the setting `name` calls when it set or unset `dream.auto`:
 * only that key clears this machine's remembered owner check, so only for it
 * the dream module is loaded, before the write. The writer calls it for no
 * other key. A name it does not take is the writer's to refuse, in its words.
 */
async function forgetOwnerCheckFor(
  { resolveSettingName }: Pick<PolicyGroupsOf<"settings">, "resolveSettingName">,
  name: string,
  configPath: string | undefined,
): Promise<() => void> {
  let key: string | null = null;
  try {
    key = resolveSettingName(name).key;
  } catch {
    // Refused by the writer below.
  }
  if (key !== SETTING_DREAM_AUTO) {
    return () => {
      throw new Error(`the write of ${name} never clears the remembered owner check`);
    };
  }
  const { forgetDreamOwnerCheck } = await openDream().forget();
  return () => forgetDreamOwnerCheck(machinePlace(configPath));
}

async function toolBrainSettings(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const action = coerceStr(args, "action", true) as SettingsAction;
  if (!(ACTIONS as ReadonlyArray<string>).includes(action)) {
    throw unknownOperationError(`brain_settings: 'action' must be one of ${ACTIONS.join(", ")}`);
  }
  const name = coerceStr(args, "name", false) ?? undefined;
  if (action !== "list" && name === undefined) {
    throw new MCPError(INVALID_PARAMS, `brain_settings: action=${action} needs name`);
  }
  if (action === "set" && !("value" in args)) {
    throw new MCPError(INVALID_PARAMS, "brain_settings: action=set needs value");
  }
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  const vault = contextVault(ctx);
  const configPath = ctx.configPath ?? defaultConfigPath();
  const policy = openPolicy({
    vault,
    configPath,
    warn: permissionWarningSinkFor(vault, configPath),
  });
  try {
    const settings = await policy.settings();
    // A caller below local reach cannot change the board (lead ruling 9 on the
    // review of the WP8 fixes): the board's local-reach line, before anything
    // is written; get and list are unchanged, the keys hold no board content.
    if (
      (action === "set" || action === "unset") &&
      contextReach(ctx) !== TRANSPORT_REACH.local &&
      namesBoardSetting((raw) => settings.resolveSettingName(raw), name!)
    ) {
      throw new MCPError(INVALID_PARAMS, BOARD_LOCAL_REACH_ONLY);
    }
    try {
      switch (action) {
        case "list":
          return { ...settings.listBrainSettings() };
        case "get":
          return { ...settings.getBrainSetting(name!) };
        case "set":
        case "unset": {
          const write = {
            authority: "agent" as const,
            // The agent the transport minted for this request (a per-agent
            // token), so the audit trail tells callers apart; the config's
            // agent on stdio.
            agent: ctx.requestIdentity?.agent ?? resolveAgentName(ctx.configPath ?? undefined),
            forgetDreamOwnerCheck: await forgetOwnerCheckFor(
              settings,
              name!,
              ctx.configPath ?? undefined,
            ),
          };
          const result =
            action === "set"
              ? settings.setBrainSetting(write, name!, args["value"])
              : settings.unsetBrainSetting(write, name!);
          return { ...result };
        }
      }
    } catch (err) {
      // A store write failure is classified by the server (`store_write_failed`
      // with its reason and remedy); a refusal of the setting itself is here.
      if (err instanceof settings.BrainSettingError) throw refusal(err);
      throw err;
    }
  } finally {
    policy.close();
  }
}

export const SETTINGS_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_settings",
    kind: "write",
    description:
      "Shared brain settings every machine agrees on, named <block>.<field> (dream.candidate_threshold, board.capture, primary_agent): get, list, set or unset one. Once switched, an operator value wins; a boundary key (integrity, read or capture scope) is operator-only; a device key names its config key.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [...ACTIONS],
          description:
            "get or unset one setting, set one to value, or list every setting that is set.",
        },
        name: {
          type: "string",
          maxLength: 128,
          description:
            "Setting name, <block>.<field>, a scalar key such as primary_agent, or board.capture.",
        },
        value: {
          type: ["string", "number", "boolean", "array", "null"],
          items: { type: ["string", "number", "boolean", "null"] },
          description: "action=set: the new value, a scalar or a list of scalars; validated first.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    handler: toolBrainSettings,
  },
]);

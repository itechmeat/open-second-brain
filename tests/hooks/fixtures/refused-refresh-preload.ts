/**
 * Preload for an entry run in a child process: the policy door gives no
 * `resolveVaultScopeAt`, which the refresh of the vault needs to read the
 * search configuration, so a test can see that the refresh is refused by the
 * name of that operation and that the entry goes on. It stands in for that
 * one member in that child process only.
 */
import { mock } from "bun:test";

const POLICY = "../../../src/core/brain/policy/index.ts";
const policy = { ...(await import("../../../src/core/brain/policy/index.ts")) };

mock.module(POLICY, () => ({
  ...policy,
  openPolicy: (context: Parameters<typeof policy.openPolicy>[0]) => {
    const handle = policy.openPolicy(context);
    return {
      ...handle,
      groups: async (...names: Parameters<typeof handle.groups>) => {
        const members = await handle.groups(...names);
        return "resolveVaultScopeAt" in members
          ? { ...members, resolveVaultScopeAt: undefined }
          : members;
      },
    };
  },
}));

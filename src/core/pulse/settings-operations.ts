/**
 * The settings writes the board's names and order go through, given by the
 * caller from the policy handle's group `boardSettings`: each write goes to
 * the store the board was read from. Types only: this file loads nothing.
 */

import type { PolicyBoardSettingsGroup } from "../brain/policy/index.ts";

/** The settings operations of the board's names and order. */
export type PulseSettingsOperations = Readonly<PolicyBoardSettingsGroup>;

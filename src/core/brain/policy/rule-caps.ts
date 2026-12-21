/**
 * The character caps of the standing and scoped operator rules. The facts
 * live in the paths kernel so every module takes them through its door;
 * this file keeps its historical path as a named re-export.
 */
export {
  SCOPED_RULES_MAX_CHARS_DEFAULT,
  SCOPED_RULES_MAX_CHARS_MIN,
  SCOPED_RULES_MAX_CHARS_MAX,
  STANDING_RULES_MAX_CHARS_DEFAULT,
  STANDING_RULES_MAX_CHARS_MIN,
  STANDING_RULES_MAX_CHARS_MAX,
} from "../../paths/index.ts";

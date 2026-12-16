/**
 * Session-scope kernel (Agent Surface Suite). The facts live in the
 * kernel `core/text` module; this path keeps its exports by name.
 */

export { resolveSessionScope, SESSION_SCOPE_MAX_LENGTH, SessionScopeError } from "../text/index.ts";

/** The turns, tasks and end of a session, from the events the host prints while it runs. */
import type { TurnFact } from "../facts.ts";
import type { SessionUse } from "../parts.ts";

/** A turn a finished background task began follows its end within this time. */
const QUIET_MS = 4000;

type Loose = Readonly<Record<string, unknown>>;

export interface StreamEvent extends Loose {
  readonly type?: string;
  readonly subtype?: string;
}

interface Turn {
  trigger: TurnFact["trigger"];
  start: number;
  end: number | null;
  text: string;
}

export interface Init {
  readonly servers: readonly string[];
  readonly plugins: readonly string[];
  readonly instructions: readonly string[];
}

const list = (value: unknown): Loose[] => (Array.isArray(value) ? (value as Loose[]) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The answer of an account that lets no session run now. */
const LIMIT =
  /\b(?:usage|session|weekly|rate|spending|5-hour) limit\b|\bquota\b|credit balance|\b429\b/i;
const NO_LOGIN = /\b401\b|please run \/login|not logged in|invalid api key|oauth token/i;

const numbers = (value: unknown): Record<string, number> =>
  typeof value === "object" && value !== null ? (value as Record<string, number>) : {};

export class SessionStream {
  readonly turns: Turn[] = [];
  /** The words of the notices that ended background tasks of the main session. */
  readonly notifications: string[] = [];
  readonly cutHooks: string[] = [];
  init: Init = { servers: [], plugins: [], instructions: [] };
  #result: StreamEvent | null = null;
  #failed: StreamEvent | null = null;
  #hasResult = false;
  readonly #tasks = new Set<string>();
  readonly #hooks = new Map<string, number>();
  #hadTasks = false;
  #last = 0;
  #sent = 0;
  #open = 0;

  /** Marks that a message of the person goes out at `at`. */
  send(at: number): void {
    this.#sent = at;
    this.#open = this.turns.length;
    this.#hadTasks = false;
    this.#hasResult = false;
  }

  take(event: StreamEvent, at: number): void {
    this.#last = at;
    if (event.type === "result") this.#endTurn(event, at);
    if (event.type !== "system") return;
    const task = text(event["task_id"]);
    switch (event.subtype) {
      case "init":
        this.#beginTurn(event, at);
        break;
      case "task_started":
        this.#tasks.add(task);
        this.#hadTasks = true;
        break;
      case "task_notification":
      case "task_completed":
        this.#tasks.delete(task);
        if (event["owned_by_subagent"] !== true && event.subtype === "task_notification") {
          this.notifications.push(text(event["summary"]));
        }
        break;
      case "hook_started":
        this.#hooks.set(text(event["hook_id"]), at);
        break;
      case "hook_response":
        this.#endHook(event, at);
        break;
      default:
    }
  }

  #beginTurn(event: StreamEvent, at: number): void {
    if (this.turns.length === 0) {
      this.init = {
        servers: list(event["mcp_servers"]).map((server) => text(server["name"])),
        plugins: list(event["plugins"])
          .filter((plugin) => plugin["path"] !== "builtin")
          .map((plugin) => text(plugin["name"])),
        instructions: Object.values(event["memory_paths"] ?? {}).map(String),
      };
    }
    const first = this.turns.length === this.#open;
    this.turns.push({ trigger: "person", start: first ? this.#sent : at, end: null, text: "" });
  }

  #endTurn(event: StreamEvent, at: number): void {
    this.#result = event;
    this.#hasResult = true;
    if (event["is_error"] === true) this.#failed ??= event;
    const turn = this.turns.at(-1);
    if (turn === undefined || turn.end !== null) return;
    turn.end = at;
    turn.text = text(event["result"]);
    const origin = event["origin"] as Loose | undefined;
    if (origin?.["kind"] === "task-notification") turn.trigger = "notification";
  }

  #endHook(event: StreamEvent, at: number): void {
    const outcome = text(event["outcome"]);
    const name = text(event["hook_event"]);
    const ran = at - (this.#hooks.get(text(event["hook_id"])) ?? at);
    if (outcome === "" || outcome === "success") return;
    // A hook that runs beside the end of a session is cancelled when it closes; that is no timeout.
    if (name === "Stop" && outcome === "cancelled" && ran < 9000) return;
    this.cutHooks.push(`${name} ${outcome}`);
  }

  /** Whether the message sent last is answered, background work and what it began included. */
  settled(now: number): boolean {
    const answered =
      this.turns.length > this.#open && this.turns.every((turn) => turn.end !== null);
    if (!answered || this.#tasks.size > 0) return false;
    return !this.#hadTasks || now - this.#last >= QUIET_MS;
  }

  /** Whether every message that went out has its result, and no task runs beside it. */
  get answered(): boolean {
    return (
      this.#hasResult && this.#tasks.size === 0 && this.turns.every((turn) => turn.end !== null)
    );
  }

  /**
   * US dollars at list prices, as the host counted them up to its last
   * result; `null` when it never said, or when something ran after that.
   */
  get charge(): number | null {
    if (!this.answered) return null;
    const usd = this.#result?.["total_cost_usd"];
    return typeof usd === "number" ? usd : null;
  }

  get tokens(): Omit<SessionUse, "requests"> | null {
    if (this.#result === null) return null;
    const models = Object.values(numbers(this.#result["modelUsage"])).map(numbers);
    const sum = (name: string): number =>
      models.reduce((total, model) => total + (model[name] ?? 0), 0);
    return {
      input: sum("inputTokens"),
      cacheWrite: sum("cacheCreationInputTokens"),
      cacheRead: sum("cacheReadInputTokens"),
      output: sum("outputTokens"),
    };
  }

  /** Whether a turn ended with an error, after which the session gets no verdict. */
  get failed(): boolean {
    return this.#failed !== null;
  }

  /** How the session ended, by its last result or the first that failed. */
  verdict(): { readonly ended: "done" | "error" | "refused"; readonly why?: string } {
    const result = this.#failed ?? this.#result;
    if (result === null) return { ended: "error", why: "the host gave no result" };
    if (result["is_error"] !== true) return { ended: "done" };
    if (result.subtype === "error_max_budget_usd") {
      return { ended: "error", why: "the session reached its ceiling" };
    }
    const said = `${text(result["result"])} ${String(result["api_error_status"] ?? "")}`.trim();
    if (LIMIT.test(said)) return { ended: "refused", why: said };
    if (NO_LOGIN.test(said)) return { ended: "refused", why: `the login does not hold: ${said}` };
    return { ended: "error", why: `the host reports an error: ${said || String(result.subtype)}` };
  }
}

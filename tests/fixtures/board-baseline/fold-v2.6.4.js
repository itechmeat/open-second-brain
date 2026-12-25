// The board fold of release 2.6.4 with everything it reads, FROZEN: one file
// bundled by `bun build` from `src/core/board/fold.ts` at the tag v2.6.4, which
// drops the comments and changes nothing else. It stands for a server that still runs that
// release and reads records of a later one
// (tests/core/board/observed-older-release.test.ts). Never edit it to make a
// test pass; another release goes in beside it under its own name.
/* oxlint-disable */
// src/core/integrity/digest.ts
var FILE_DIGEST_CHUNK_BYTES = 1024 * 1024;
function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// src/core/store/compare.ts
function compareCodeUnits(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// src/core/store/constants.ts
var STORE_PARTITIONS = Object.freeze(["shared", "private"]);
var STORE_STREAMS = Object.freeze([
  "events",
  "log",
  "ledgers",
  "topics",
  "settings",
  "digests",
  "dream-work",
  "dream-replay",
  "board",
  "pulse",
]);
var ENVELOPE_FIELDS = Object.freeze([
  "v",
  "id",
  "hlc",
  "device",
  "agent",
  "kind",
  "scope",
  "topic",
  "sum",
  "body",
]);
var BLOB_REF_KEY = "$blob";
var BLOB_REF_BYTES_KEY = "bytes";
var COMPACTED_KIND = "compacted";
var STORE_RECORD_KINDS = Object.freeze([COMPACTED_KIND]);
var STORE_LINE_CAP_BYTES = 16 * 1024;
var STORE_BODY_MAX_DEPTH = 64;
var STORE_BLOB_MAX_BYTES = 64 * 1024 * 1024;
var AUTHORITY_FIELD = "authority";
var VAULT_ID_FIELD = "vault_id";
var AUTHORITIES = Object.freeze(["human", "agent", "model"]);
var PREFERENCE_SET_KIND = "preference-set";
var PREFERENCE_REMOVE_KIND = "preference-remove";
var PREFERENCE_EVIDENCE_KIND = "preference-evidence";
var PINNED_SET_KIND = "pinned-set";
var PINNED_CLEAR_KIND = "pinned-clear";
var SETTING_SET_KIND = "setting-set";
var SETTING_UNSET_KIND = "setting-unset";
var SETTING_ENTRY_KIND = "setting-entry";
var DEVICE_RETIRE_KIND = "device-retire";
var STATE_DIGEST_KIND = "state-digest";
var FOLD_RECORD_KINDS = Object.freeze([
  PREFERENCE_SET_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_EVIDENCE_KIND,
  PINNED_SET_KIND,
  PINNED_CLEAR_KIND,
  SETTING_SET_KIND,
  SETTING_UNSET_KIND,
  SETTING_ENTRY_KIND,
  DEVICE_RETIRE_KIND,
  STATE_DIGEST_KIND,
]);
var EVIDENCE_RESULTS = Object.freeze(["applied", "violated", "outdated"]);
var PREFERENCE_COUNTER_FIELDS = Object.freeze([
  "applied_count",
  "violated_count",
  "outdated_count",
]);
var SETTING_TOPIC_MIN_RECORDS = "topics.new_min_records";
var SETTING_TOPIC_MIN_SESSIONS = "topics.new_min_sessions";
var SETTING_TOPIC_QUIET_DAYS = "topics.quiet_days";
var SETTING_TOPIC_MIN_NOTES = "topics.new_min_notes";
var SETTING_TOPIC_MIN_NOTE_SESSIONS = "topics.new_min_note_sessions";
var SETTING_TOPIC_MIN_NOTE_DAYS = "topics.new_min_note_days";
var SETTING_SILENT_DEVICE_DAYS = "migration.silent_device_days";
var SETTING_DREAM_APPLY_DRAFTS = "dream.apply_drafts";
var SETTING_DREAM_AUTO = "dream.auto";
var SETTING_BOARD_CAPTURE = "board.capture";
var SETTING_BOARD_SESSION_CARDS = "board.session_cards";
var SETTING_BOARD_VAULT_BOARD = "board.vault_board";
var SETTING_BOARD_VAULT_NOTES = "board.vault_notes";
var SETTING_BOARD_VAULT_CAP = "board.vault_cap";
var SETTING_BOARD_OBLIGATION_LEAD_DAYS = "board.obligation_lead_days";
var SETTING_BOARD_DUE_SOON_DAYS = "board.due_soon_days";
var SETTING_BOARD_INBOX_EXPIRY_DAYS = "board.inbox_expiry_days";
var SETTING_BOARD_QUIET_DAYS = "board.quiet_days";
var SETTING_BOARD_DONE_WINDOW_DAYS = "board.done_window_days";
var SETTING_BOARD_TRIGGER_DAILY_CAP = "board.trigger_daily_cap";
var SETTING_PULSE_TURN_REMINDER = "pulse.turn_reminder";
var SETTING_PULSE_PROJECT_ORDER = "pulse.project_order";
var SETTING_PULSE_PROJECT_NAMES = "pulse.project_names";
var SETTING_VIEW_ABOUT_ME_LIMIT = "view.about_me_limit";
var SETTING_RULES_STRIKE_LIMIT = "rules.strike_limit";
var SETTING_REPAIRS_OFF = "repairs.off";
var PULSE_OWNER_SETTINGS = Object.freeze(
  new Set([SETTING_PULSE_PROJECT_ORDER, SETTING_PULSE_PROJECT_NAMES]),
);
var OWNER_SETTINGS = Object.freeze(
  new Set([...PULSE_OWNER_SETTINGS, SETTING_REPAIRS_OFF, SETTING_RULES_STRIKE_LIMIT]),
);
var SETTING_KEYS = Object.freeze([
  SETTING_TOPIC_MIN_RECORDS,
  SETTING_TOPIC_MIN_SESSIONS,
  SETTING_TOPIC_QUIET_DAYS,
  SETTING_TOPIC_MIN_NOTES,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_SILENT_DEVICE_DAYS,
  SETTING_DREAM_APPLY_DRAFTS,
  SETTING_DREAM_AUTO,
  SETTING_BOARD_CAPTURE,
  SETTING_BOARD_SESSION_CARDS,
  SETTING_BOARD_VAULT_BOARD,
  SETTING_BOARD_VAULT_NOTES,
  SETTING_BOARD_VAULT_CAP,
  SETTING_BOARD_OBLIGATION_LEAD_DAYS,
  SETTING_BOARD_DUE_SOON_DAYS,
  SETTING_BOARD_INBOX_EXPIRY_DAYS,
  SETTING_BOARD_QUIET_DAYS,
  SETTING_BOARD_DONE_WINDOW_DAYS,
  SETTING_BOARD_TRIGGER_DAILY_CAP,
  SETTING_PULSE_TURN_REMINDER,
  SETTING_PULSE_PROJECT_ORDER,
  SETTING_PULSE_PROJECT_NAMES,
  SETTING_VIEW_ABOUT_ME_LIMIT,
  SETTING_RULES_STRIKE_LIMIT,
  SETTING_REPAIRS_OFF,
]);
var STATE_DIGEST_FOLDS = Object.freeze(["preferences", "pinned", "settings", "topics"]);
var STATE_DIGEST_REQUIRED_FOLDS = Object.freeze(["preferences", "pinned", "settings"]);
var DAY_MS = 24 * 60 * 60 * 1000;
var SIGNAL_KIND = "signal";
var LOG_EVENT_KIND = "log-event";
var LEDGER_ROW_KIND = "ledger-row";
var DUAL_WRITE_RECORD_KINDS = Object.freeze([SIGNAL_KIND, LOG_EVENT_KIND, LEDGER_ROW_KIND]);

// src/core/store/hlc.ts
var HLC_MAX_DRIFT_MS = 24 * 60 * 60 * 1000;
var HLC_ZERO = Object.freeze({ physical: 0, counter: 0 });
var HLC_RE = /^(0|[1-9]\d{0,15})\.(0|[1-9]\d{0,9})$/;
function formatHlc(clock) {
  return `${clock.physical}.${clock.counter}`;
}
function parseHlc(text) {
  const match = HLC_RE.exec(text);
  if (match === null) return null;
  const physical = Number(match[1]);
  const counter = Number(match[2]);
  if (!Number.isSafeInteger(physical) || !Number.isSafeInteger(counter)) return null;
  return { physical, counter };
}
function compareHlc(a, b) {
  if (a.physical !== b.physical) return a.physical < b.physical ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  return 0;
}
function maxHlc(a, b) {
  return compareHlc(a, b) >= 0 ? a : b;
}

// src/core/store/ulid.ts
var ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
var MAX_TIME = 2 ** 48 - 1;
function isUlid(value) {
  return typeof value === "string" && ULID_RE.test(value);
}

// src/core/store/envelope.ts
var BODY_TOO_DEEP_REASON = `body nests deeper than ${STORE_BODY_MAX_DEPTH} levels`;
function isBlobRef(body) {
  const bytes = body[BLOB_REF_BYTES_KEY];
  return (
    Object.keys(body).length === 2 &&
    typeof body[BLOB_REF_KEY] === "string" &&
    typeof bytes === "number" &&
    Number.isSafeInteger(bytes) &&
    bytes >= 0
  );
}
function compareRecords(a, b) {
  const byClock = compareHlc(parseHlc(a.hlc), parseHlc(b.hlc));
  if (byClock !== 0) return byClock;
  if (a.device !== b.device) return a.device < b.device ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

// src/core/store/fold.ts
var TOMBSTONE = /* @__PURE__ */ Symbol("tombstone");
function preferVersion(a, b) {
  const order = compareRecords(a, b);
  if (order !== 0) return order < 0 ? a : b;
  return canonicalJson(a) <= canonicalJson(b) ? a : b;
}
function prepareRecords(input) {
  const byId = new Map();
  const delivered = new Map();
  let duplicates = 0;
  for (const record of input) {
    const seen = byId.get(record.id);
    if (seen === undefined) {
      byId.set(record.id, record);
      continue;
    }
    let texts = delivered.get(record.id);
    if (texts === undefined) {
      texts = new Set([canonicalJson(seen)]);
      delivered.set(record.id, texts);
    }
    const text = canonicalJson(record);
    if (texts.has(text)) {
      duplicates += 1;
      continue;
    }
    texts.add(text);
    byId.set(record.id, preferVersion(seen, record));
  }
  const records = [];
  const pending = [];
  for (const record of byId.values()) (isBlobRef(record.body) ? pending : records).push(record);
  records.sort(compareRecords);
  pending.sort(compareRecords);
  const conflicts = [...delivered.entries()]
    .filter(([, texts]) => texts.size > 1)
    .map(([id, texts]) => ({ id, versions: texts.size }))
    .toSorted((a, b) => compareCodeUnits(a.id, b.id));
  return { records, duplicates, conflicts, pending };
}
function authorityRank(authority) {
  return AUTHORITIES.length - AUTHORITIES.indexOf(authority);
}
function isAuthority(value) {
  return typeof value === "string" && AUTHORITIES.includes(value);
}
function recordAuthority(record) {
  const value = record.body[AUTHORITY_FIELD];
  return isAuthority(value) ? value : null;
}
function beats(next, current) {
  return authorityRank(next) >= authorityRank(current);
}

class RegisterSet {
  #winners = new Map();
  #history = new Map();
  offer(key, entry) {
    const current = this.#winners.get(key);
    if (current === undefined || beats(entry.authority, current.authority)) {
      this.#winners.set(key, entry);
    }
    const history = this.#history.get(key) ?? [];
    history.push(entry);
    this.#history.set(key, history);
  }
  get(key) {
    const winner = this.#winners.get(key);
    if (winner === undefined) return;
    const removed = winner.value === TOMBSTONE;
    return {
      value: removed ? null : winner.value,
      removed,
      winner,
      history: this.#history.get(key),
    };
  }
  keys() {
    return [...this.#winners.keys()].toSorted();
  }
}

// src/core/topics/constants.ts
var TOPIC_CREATE_KIND = "topic-create";
var TOPIC_RENAME_KIND = "topic-rename";
var TOPIC_STATUS_KIND = "topic-status";
var TOPIC_GOAL_KIND = "topic-goal";
var TOPIC_DECISION_KIND = "decision";
var TOPIC_QUESTION_KIND = "open-question";
var TOPIC_QUESTION_RESOLVED_KIND = "question-resolved";
var TOPIC_LOG_KIND = "log-entry";
var TOPIC_MILESTONE_KIND = "milestone";
var TOPIC_MILESTONE_DONE_KIND = "milestone-done";
var TOPIC_ASSIGN_KIND = "assign";
var TOPIC_UNASSIGN_KIND = "unassign";
var TOPIC_MERGE_KIND = "merge";
var TOPIC_SPLIT_KIND = "split";
var TOPIC_LINK_KIND = "link";
var TOPIC_UNDO_KIND = "undo";
var TOPIC_RECORD_KINDS = Object.freeze([
  TOPIC_CREATE_KIND,
  TOPIC_RENAME_KIND,
  TOPIC_STATUS_KIND,
  TOPIC_GOAL_KIND,
  TOPIC_DECISION_KIND,
  TOPIC_QUESTION_KIND,
  TOPIC_QUESTION_RESOLVED_KIND,
  TOPIC_LOG_KIND,
  TOPIC_MILESTONE_KIND,
  TOPIC_MILESTONE_DONE_KIND,
  TOPIC_ASSIGN_KIND,
  TOPIC_UNASSIGN_KIND,
  TOPIC_MERGE_KIND,
  TOPIC_SPLIT_KIND,
  TOPIC_LINK_KIND,
  TOPIC_UNDO_KIND,
]);
var TOPIC_ITEM_KINDS = Object.freeze([
  TOPIC_DECISION_KIND,
  TOPIC_QUESTION_KIND,
  TOPIC_LOG_KIND,
  TOPIC_MILESTONE_KIND,
]);
var TOPIC_STATUSES = Object.freeze(["active", "waiting", "blocked", "on-hold", "done", "closed"]);
var TOPIC_DEFAULT_STATUS = "active";
var TOPIC_PROJECT_KIND = "topic-project";
var TOPIC_DORMANT_KIND = "topic-dormant";
var TOPIC_REPAIR_KINDS = Object.freeze([TOPIC_PROJECT_KIND, TOPIC_DORMANT_KIND]);
var TOPIC_DORMANT_STATUS = "dormant";
var TOPIC_OPEN_STATUSES = new Set([
  "active",
  "waiting",
  "blocked",
  "on-hold",
  TOPIC_DORMANT_STATUS,
]);
var TOPIC_LOG_CLASSES = Object.freeze([
  "correction",
  "decision",
  "blocker",
  "reframing",
  "rejected",
  "note",
  "routine",
]);
var TOPIC_EARNED_LOG_CLASSES = new Set([
  "correction",
  "decision",
  "blocker",
  "reframing",
  "rejected",
  "note",
]);
var TOPIC_PERSONAL_SCOPE = "personal";
var TOPIC_PROJECT_SCOPE_PREFIX = "project:";
var TOPIC_PAGE_BUDGET = Object.freeze({
  doneMilestones: 10,
  decisions: 25,
  log: 15,
});
var TOPIC_ROUTE_LIFE = Object.freeze({ ms: 72 * 60 * 60000, runs: 2 });

// src/core/brain/scoped-rule-key.ts
var SCOPED_RULE_KEY_MAX_CHARS = 64;
var NON_KEY_RUN = /[^\p{L}\p{M}\p{N}]+/gu;
function scopedRuleKey(value) {
  const folded = value.normalize("NFC").toLowerCase().normalize("NFC").replace(NON_KEY_RUN, "-");
  const trimmed = stripDashes(capCodeUnits(stripDashes(folded), SCOPED_RULE_KEY_MAX_CHARS));
  return trimmed === "" ? null : trimmed;
}
function capCodeUnits(value, max) {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 55296 && last <= 56319 ? cut.slice(0, -1) : cut;
}
function stripDashes(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "-") start += 1;
  while (end > start && value[end - 1] === "-") end -= 1;
  return value.slice(start, end);
}

// src/core/topics/records.ts
var TOPIC_TITLE_MAX = 200;
var TOPIC_TEXT_MAX = 4000;
var ITEM_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function isTopicRecordKind(kind) {
  return TOPIC_RECORD_KINDS.includes(kind);
}
function isTopicItemKind(kind) {
  return TOPIC_ITEM_KINDS.includes(kind);
}
function isItemId(value) {
  return typeof value === "string" && ITEM_ID_RE.test(value);
}
function canonicalTopicScope(scope) {
  if (!scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX)) return scope;
  const key = scopedRuleKey(scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length));
  return key === null ? scope : `${TOPIC_PROJECT_SCOPE_PREFIX}${key}`;
}
function isTopicScope(value) {
  if (value === TOPIC_PERSONAL_SCOPE) return true;
  return (
    typeof value === "string" &&
    value.length <= 200 &&
    value.startsWith(TOPIC_PROJECT_SCOPE_PREFIX) &&
    value.slice(TOPIC_PROJECT_SCOPE_PREFIX.length).trim() !== "" &&
    !/[\r\n]/.test(value)
  );
}
function text(value, max = TOPIC_TEXT_MAX) {
  return typeof value === "string" && value.trim() !== "" && value.length <= max;
}
function textOrNull(value) {
  return value === null || text(value);
}
function line(value, max = TOPIC_TEXT_MAX) {
  return text(value, max) && !/[\r\n]/.test(value);
}
function lineOrNull(value) {
  return value === null || line(value);
}
function idList(value, valid) {
  return Array.isArray(value) && value.length > 0 && value.every(valid);
}
function itemRejection(kind, body) {
  if (body["removed"] === true) return isItemId(body["item"]) ? null : "a removal needs an item id";
  if (body["item"] !== undefined && !isItemId(body["item"])) return "invalid item id";
  if (!text(body["text"])) return "text must be a non-empty string";
  if (kind === TOPIC_LOG_KIND) {
    const cls = body["class"];
    if (typeof cls !== "string" || !TOPIC_LOG_CLASSES.includes(cls)) {
      return `class must be one of ${TOPIC_LOG_CLASSES.join(", ")}`;
    }
    if (body["reason"] !== undefined && !text(body["reason"])) return "invalid reason";
  }
  if (kind === TOPIC_DECISION_KIND && body["serves"] !== undefined) {
    const serves = body["serves"];
    if (!(Array.isArray(serves) && (serves.length === 0 || idList(serves, isItemId)))) {
      return "serves must list item ids";
    }
  }
  return null;
}
function topicBodyRejection(kind, topic, body) {
  if (!isTopicRecordKind(kind)) return `not a topic record kind: ${kind}`;
  if (topic === null || !isUlid(topic)) return "the envelope topic must be a topic id";
  if (!isAuthority(body["authority"])) return "missing or invalid authority";
  if (isTopicItemKind(kind)) return itemRejection(kind, body);
  switch (kind) {
    case TOPIC_CREATE_KIND:
      if (!line(body["title"], TOPIC_TITLE_MAX)) return "title must be a non-empty single line";
      if (!isTopicScope(body["scope"])) return "scope must be personal or project:<project>";
      if (body["description"] !== undefined && !lineOrNull(body["description"])) {
        return "description must be a single line or null";
      }
      if (body["goal"] !== undefined && !textOrNull(body["goal"])) return "invalid goal";
      return null;
    case TOPIC_RENAME_KIND:
      if (body["title"] === undefined && body["description"] === undefined) {
        return "a rename needs a title or a description";
      }
      if (body["title"] !== undefined && !line(body["title"], TOPIC_TITLE_MAX)) {
        return "title must be a non-empty single line";
      }
      if (body["description"] !== undefined && !lineOrNull(body["description"])) {
        return "description must be a single line or null";
      }
      return null;
    case TOPIC_STATUS_KIND:
      if (!TOPIC_STATUSES.includes(body["status"])) {
        return `status must be one of ${TOPIC_STATUSES.join(", ")}`;
      }
      if (
        body["resolved"] !== undefined &&
        !(typeof body["resolved"] === "string" && DAY_RE.test(body["resolved"]))
      ) {
        return "resolved must be a YYYY-MM-DD day";
      }
      return null;
    case TOPIC_GOAL_KIND:
      return textOrNull(body["goal"]) ? null : "goal must be a non-empty string or null";
    case TOPIC_QUESTION_RESOLVED_KIND:
      if (!isItemId(body["question"])) return "question must be an item id";
      return body["answer"] === undefined || text(body["answer"]) ? null : "invalid answer";
    case TOPIC_MILESTONE_DONE_KIND:
      if (!isItemId(body["milestone"])) return "milestone must be an item id";
      return body["evidence"] === undefined || text(body["evidence"]) ? null : "invalid evidence";
    case TOPIC_ASSIGN_KIND:
    case TOPIC_UNASSIGN_KIND:
    case TOPIC_UNDO_KIND:
      return isUlid(body["record"]) ? null : "record must be a record id";
    case TOPIC_MERGE_KIND:
      if (!isUlid(body["into"])) return "into must be a topic id";
      return body["into"] === topic ? "a topic cannot merge into itself" : null;
    case TOPIC_SPLIT_KIND:
      if (!isUlid(body["into"]) || body["into"] === topic) return "into must be another topic id";
      if (body["items"] === undefined && body["records"] === undefined) {
        return "a split needs items or records";
      }
      if (body["items"] !== undefined && !idList(body["items"], isItemId)) return "invalid items";
      if (body["records"] !== undefined && !idList(body["records"], isUlid))
        return "invalid records";
      return null;
    case TOPIC_LINK_KIND:
      if (!isUlid(body["to"]) || body["to"] === topic) return "to must be another topic id";
      return body["removed"] === undefined || body["removed"] === true ? null : "invalid removed";
    default:
      return `not a topic record kind: ${kind}`;
  }
}

// src/core/topics/undo-fold.ts
function voidedRecords(records) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const undoers = new Map();
  for (const r of records) {
    if (r.kind !== TOPIC_UNDO_KIND) continue;
    const target = r.body["record"];
    undoers.set(target, [...(undoers.get(target) ?? []), r]);
  }
  const memo = new Map();
  const visiting = new Set();
  const isVoided = (id) => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return false;
    visiting.add(id);
    const target = byId.get(id);
    const rank = target === undefined ? 0 : authorityRank(recordAuthority(target));
    const result = (undoers.get(id) ?? []).some(
      (u) => authorityRank(recordAuthority(u)) >= rank && !isVoided(u.id),
    );
    visiting.delete(id);
    memo.set(id, result);
    return result;
  };
  const out = new Set();
  for (const r of records) if (isVoided(r.id)) out.add(r.id);
  return out;
}

// src/core/topics/fold.ts
function routeKey(record, topic) {
  return `${record}\x00${topic}`;
}
function physical(record) {
  return parseHlc(record.hlc).physical;
}
function authorOf(record) {
  return {
    record: record.id,
    agent: record.agent,
    authority: recordAuthority(record),
    at: physical(record),
  };
}
function dayOf(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
function newRegisters() {
  return {
    title: new RegisterSet(),
    description: new RegisterSet(),
    goal: new RegisterSet(),
    status: new RegisterSet(),
    merge: new RegisterSet(),
    link: new RegisterSet(),
    item: new RegisterSet(),
    owner: new RegisterSet(),
    done: new RegisterSet(),
    resolved: new RegisterSet(),
    assign: new RegisterSet(),
  };
}
function entry(record, value) {
  return { record, authority: recordAuthority(record), value };
}
function linkKey(a, b) {
  return a < b ? `${a}\x00${b}` : `${b}\x00${a}`;
}
function itemKeyFor(s, topic, item) {
  const own = `${topic}\x00${item}`;
  if (s.itemFirst.has(own)) return own;
  return (s.itemKeys.get(item) ?? []).find((k) => s.regs.owner.get(k)?.value === topic) ?? null;
}
function applyItem(s, record) {
  const kind = record.kind;
  const id = typeof record.body["item"] === "string" ? record.body["item"] : record.id;
  const known = itemKeyFor(s, record.topic, id);
  const item = known ?? `${record.topic}\x00${id}`;
  const first = s.itemFirst.get(item);
  if (first !== undefined && first.kind !== kind) {
    s.rejected.push({ id: record.id, kind, reason: `item ${id} is a ${first.kind}` });
    return;
  }
  if (first === undefined) {
    s.itemFirst.set(item, record);
    s.itemKeys.set(id, [...(s.itemKeys.get(id) ?? []), item]);
    s.regs.owner.offer(item, entry(record, record.topic));
  }
  s.itemRecords.set(item, [...(s.itemRecords.get(item) ?? []), record.id]);
  if (record.body["removed"] === true) {
    s.regs.item.offer(item, entry(record, TOMBSTONE));
    return;
  }
  const body = record.body;
  const prior = s.regs.item.get(item);
  const serves = Array.isArray(body["serves"])
    ? body["serves"]
    : prior !== undefined && !prior.removed
      ? prior.value.serves
      : undefined;
  const value = {
    kind,
    text: body["text"],
    ...(typeof body["class"] === "string" ? { logClass: body["class"] } : {}),
    ...(typeof body["reason"] === "string" ? { reason: body["reason"] } : {}),
    ...(serves !== undefined ? { serves } : {}),
  };
  s.regs.item.offer(item, entry(record, value));
}
function touch(s, topic, record) {
  s.updated.set(topic, Math.max(s.updated.get(topic) ?? 0, physical(record)));
  const clock = parseHlc(record.hlc);
  const held = s.updatedClock.get(topic);
  s.updatedClock.set(topic, held === undefined ? clock : maxHlc(held, clock));
}
function applyRecord(s, record) {
  const topic = record.topic;
  const body = record.body;
  const authority = recordAuthority(record);
  touch(s, topic, record);
  if (isTopicItemKind(record.kind)) {
    applyItem(s, record);
    return;
  }
  switch (record.kind) {
    case TOPIC_CREATE_KIND:
      if (!s.creates.has(topic)) s.creates.set(topic, record);
      s.regs.title.offer(topic, entry(record, body["title"]));
      if (body["description"] !== undefined) {
        s.regs.description.offer(topic, entry(record, body["description"]));
      }
      if (body["goal"] !== undefined) {
        s.regs.goal.offer(topic, entry(record, body["goal"]));
      }
      return;
    case TOPIC_RENAME_KIND:
      if (body["title"] !== undefined) s.regs.title.offer(topic, entry(record, body["title"]));
      if (body["description"] !== undefined) {
        s.regs.description.offer(topic, entry(record, body["description"]));
      }
      return;
    case TOPIC_STATUS_KIND: {
      const status = body["status"];
      const resolved = status === "done" ? (body["resolved"] ?? dayOf(physical(record))) : null;
      s.regs.status.offer(topic, entry(record, { status, resolved }));
      return;
    }
    case TOPIC_GOAL_KIND:
      s.regs.goal.offer(topic, entry(record, body["goal"]));
      return;
    case TOPIC_MILESTONE_DONE_KIND: {
      const id = body["milestone"];
      const milestone = itemKeyFor(s, topic, id) ?? `${topic}\x00${id}`;
      const evidence = typeof body["evidence"] === "string" ? body["evidence"] : null;
      s.itemRecords.set(milestone, [...(s.itemRecords.get(milestone) ?? []), record.id]);
      if (authority === "human" || (authority === "agent" && evidence !== null)) {
        s.regs.done.offer(milestone, entry(record, evidence));
      } else {
        s.doneProposals.set(milestone, record);
      }
      return;
    }
    case TOPIC_QUESTION_RESOLVED_KIND: {
      const id = body["question"];
      const question = itemKeyFor(s, topic, id) ?? `${topic}\x00${id}`;
      const answer = typeof body["answer"] === "string" ? body["answer"] : null;
      s.itemRecords.set(question, [...(s.itemRecords.get(question) ?? []), record.id]);
      if (authority === "model") s.resolveProposals.set(question, record);
      else s.regs.resolved.offer(question, entry(record, answer));
      return;
    }
    case TOPIC_ASSIGN_KIND:
      s.regs.assign.offer(body["record"], entry(record, topic));
      return;
    case TOPIC_UNASSIGN_KIND:
      s.regs.assign.offer(body["record"], entry(record, TOMBSTONE));
      if (authority !== "model") s.blocked.add(routeKey(body["record"], topic));
      return;
    case TOPIC_MERGE_KIND:
      s.regs.merge.offer(topic, entry(record, body["into"]));
      return;
    case TOPIC_SPLIT_KIND:
      touch(s, body["into"], record);
      for (const id of body["items"] ?? []) {
        const item = itemKeyFor(s, topic, id);
        if (item !== null) s.regs.owner.offer(item, entry(record, body["into"]));
      }
      for (const id of body["records"] ?? []) {
        s.regs.assign.offer(id, entry(record, body["into"]));
      }
      return;
    case TOPIC_LINK_KIND:
      s.regs.link.offer(
        linkKey(topic, body["to"]),
        entry(record, body["removed"] === true ? TOMBSTONE : true),
      );
      return;
  }
}
function foldTopics(input, options = {}) {
  const privateIds = options.privateIds ?? new Set();
  const { records } = prepareRecords(input);
  const s = {
    regs: newRegisters(),
    creates: new Map(),
    itemFirst: new Map(),
    itemKeys: new Map(),
    itemRecords: new Map(),
    doneProposals: new Map(),
    resolveProposals: new Map(),
    updated: new Map(),
    updatedClock: new Map(),
    blocked: new Set(),
    rejected: [],
  };
  const valid = [];
  const repairs = [];
  for (const record of records) {
    if (record.kind === TOPIC_PROJECT_KIND || record.kind === TOPIC_DORMANT_KIND) {
      const reason = topicRepairRejection(record);
      if (reason === null) repairs.push(record);
      else s.rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    if (!isTopicRecordKind(record.kind)) continue;
    const reason = topicBodyRejection(record.kind, record.topic, record.body);
    if (reason === null) valid.push(record);
    else s.rejected.push({ id: record.id, kind: record.kind, reason });
  }
  const voided = voidedRecords(valid);
  const routeUndone = new Set(
    valid
      .filter(
        (u) => u.kind === TOPIC_UNDO_KIND && !voided.has(u.id) && u.body["authority"] !== "model",
      )
      .map((u) => u.body["record"]),
  );
  for (const record of valid) {
    if (voided.has(record.id)) {
      if (record.kind === TOPIC_ASSIGN_KIND && routeUndone.has(record.id)) {
        s.blocked.add(routeKey(record.body["record"], record.topic));
      }
      continue;
    }
    if (record.kind !== TOPIC_UNDO_KIND) applyRecord(s, record);
  }
  const touched = new Set();
  for (const record of valid) {
    if (record.kind === TOPIC_ASSIGN_KIND || record.kind === TOPIC_UNASSIGN_KIND) {
      touched.add(record.body["record"]);
    } else if (record.kind === TOPIC_SPLIT_KIND) {
      for (const id of record.body["records"] ?? []) touched.add(id);
    }
  }
  const undone = new Set(
    valid
      .filter((u) => u.kind === TOPIC_UNDO_KIND && !voided.has(u.id))
      .map((u) => u.body["record"]),
  );
  const standing = repairs.filter((r) => !undone.has(r.id));
  for (const r of repairs) if (undone.has(r.id)) voided.add(r.id);
  return { ...assemble(s, voided, privateIds, standing), touched };
}
function topicRepairRejection(record) {
  if (record.topic === null || !isUlid(record.topic))
    return "the envelope topic must be a topic id";
  if (record.body["authority"] !== "product")
    return "a topic repair record carries the product's authority";
  const repair = record.body["repair"];
  if (typeof repair !== "object" || repair === null || Array.isArray(repair)) {
    return "a topic repair record carries its repair provenance";
  }
  const { rule, target } = repair;
  if (typeof rule !== "string" || rule === "" || typeof target !== "string" || target === "") {
    return "a topic repair record's provenance names its rule and target";
  }
  if (record.kind === TOPIC_DORMANT_KIND) {
    const day = record.body["quiet_since"];
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return "quiet_since must be a day, YYYY-MM-DD";
    }
    const seen = record.body["seen"];
    if (seen !== undefined && (typeof seen !== "string" || parseHlc(seen) === null)) {
      return "seen must be a clock, physical.counter";
    }
  }
  if (record.kind === TOPIC_PROJECT_KIND) {
    const project = record.body["project"];
    if (typeof project !== "string" || scopedRuleKey(project) !== project) {
      return "project must be a project key";
    }
  }
  return null;
}
function repairsByTopic(repairs) {
  const project = new Map();
  const dormant = new Map();
  for (const r of repairs) {
    if (r.kind === TOPIC_PROJECT_KIND) project.set(r.topic, r.body["project"]);
    else {
      const seen = r.body["seen"];
      dormant.set(r.topic, (typeof seen === "string" ? parseHlc(seen) : null) ?? parseHlc(r.hlc));
    }
  }
  return { project, dormant };
}
function canonicalResolver(s) {
  const edges = new Map();
  const winners = s.regs.merge
    .keys()
    .map((source) => ({ source, state: s.regs.merge.get(source) }))
    .filter(({ state }) => !state.removed)
    .toSorted((a, b) => compareRecords(a.state.winner.record, b.state.winner.record));
  const resolve = (id) => {
    let at = id;
    const seen = new Set();
    while (edges.has(at) && !seen.has(at)) {
      seen.add(at);
      at = edges.get(at);
    }
    return at;
  };
  for (const { source, state } of winners) {
    const into = state.value;
    if (!s.creates.has(source) || !s.creates.has(into)) continue;
    if (resolve(into) === source) continue;
    edges.set(source, into);
  }
  return (id) => (s.creates.has(id) ? resolve(id) : null);
}
function goalProposals(s, topic) {
  const state = s.regs.goal.get(topic);
  if (state === undefined) return [];
  const winnerAt = state.history.indexOf(state.winner);
  const out = [];
  for (const offer of state.history.slice(winnerAt + 1)) {
    const goal = offer.value;
    if (typeof goal !== "string" || goal === state.value) continue;
    if (out.some((p) => p.goal === goal)) continue;
    out.push({ ...authorOf(offer.record), goal });
  }
  return out;
}
function buildItem(s, key, owner, privateIds) {
  const id = key.slice(key.indexOf("\x00") + 1);
  const state = s.regs.item.get(key);
  if (state === undefined || state.removed) return null;
  const value = state.value;
  const first = s.itemFirst.get(key);
  const done = s.regs.done.get(key);
  const resolved = s.regs.resolved.get(key);
  const proposedDone = s.doneProposals.get(key);
  const proposedResolve = s.resolveProposals.get(key);
  const isMilestone = value.kind === "milestone";
  const isQuestion = value.kind === "open-question";
  return {
    id,
    kind: value.kind,
    owner,
    text: value.text,
    ...(value.logClass !== undefined ? { logClass: value.logClass } : {}),
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
    ...(value.serves !== undefined ? { serves: value.serves } : {}),
    author: authorOf(state.winner.record),
    createdAt: physical(first),
    ...(isMilestone && done !== undefined
      ? { done: { ...authorOf(done.winner.record), evidence: done.value } }
      : {}),
    ...(isMilestone && done === undefined && proposedDone !== undefined
      ? { doneProposed: authorOf(proposedDone) }
      : {}),
    ...(isQuestion && resolved !== undefined
      ? { resolved: { ...authorOf(resolved.winner.record), answer: resolved.value } }
      : {}),
    ...(isQuestion && resolved === undefined && proposedResolve !== undefined
      ? { resolveProposed: authorOf(proposedResolve) }
      : {}),
    private: (s.itemRecords.get(key) ?? []).some((r) => privateIds.has(r)),
  };
}
function blockedThroughMerges(blocked, canonical) {
  const out = new Set(blocked);
  for (const key of blocked) {
    const [record, topic] = key.split("\x00");
    const home = canonical(topic);
    if (home !== null && home !== topic) out.add(routeKey(record, home));
  }
  return out;
}
function assemble(s, voided, privateIds, repairs) {
  const canonical = canonicalResolver(s);
  const repaired = repairsByTopic(repairs);
  const items = new Map();
  const activity = new Map();
  const activityClock = new Map();
  for (const [id, create] of s.creates) {
    const home = canonical(id);
    const at = s.updated.get(id) ?? physical(create);
    activity.set(home, Math.max(activity.get(home) ?? 0, at));
    const clock = s.updatedClock.get(id) ?? parseHlc(create.hlc);
    const held = activityClock.get(home);
    activityClock.set(home, held === undefined ? clock : maxHlc(held, clock));
  }
  const ordered = [...s.itemFirst.entries()].toSorted(([, a], [, b]) => compareRecords(a, b));
  for (const [id] of ordered) {
    const owner = s.regs.owner.get(id).value;
    const home = canonical(owner);
    if (home === null) continue;
    const item = buildItem(s, id, owner, privateIds);
    if (item !== null) items.set(home, [...(items.get(home) ?? []), item]);
  }
  const links = new Map();
  for (const key of s.regs.link.keys()) {
    if (s.regs.link.get(key).removed) continue;
    const [a, b] = key.split("\x00");
    if (!s.creates.has(a) || !s.creates.has(b)) continue;
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  }
  const topics = new Map();
  const winnerPrivate = (reg, id) => {
    const state = reg.get(id);
    return state !== undefined && privateIds.has(state.winner.record.id);
  };
  for (const [id, create] of s.creates) {
    const statusState = s.regs.status.get(id);
    const status = statusState?.value ?? { status: TOPIC_DEFAULT_STATUS, resolved: null };
    const home = canonical(id);
    const updatedAt = home === id ? activity.get(id) : (s.updated.get(id) ?? physical(create));
    const updatedClock =
      home === id ? activityClock.get(id) : (s.updatedClock.get(id) ?? parseHlc(create.hlc));
    const ownerStatus = statusState !== undefined && statusState.winner.authority === "human";
    const ownerCreate = recordAuthority(create) === "human";
    const dormantSeen = repaired.dormant.get(id);
    const dormant =
      dormantSeen !== undefined &&
      status.status === "active" &&
      !ownerStatus &&
      home === id &&
      compareHlc(updatedClock, dormantSeen) <= 0;
    const createScope = canonicalTopicScope(create.body["scope"]);
    const project = repaired.project.get(id);
    const scope =
      project !== undefined && createScope === TOPIC_PERSONAL_SCOPE && !ownerCreate
        ? `${TOPIC_PROJECT_SCOPE_PREFIX}${project}`
        : createScope;
    topics.set(id, {
      id,
      title: s.regs.title.get(id).value,
      firstTitle: typeof create.body["title"] === "string" ? create.body["title"] : "",
      description: s.regs.description.get(id)?.value ?? null,
      goal: s.regs.goal.get(id)?.value ?? null,
      goalProposals: goalProposals(s, id),
      status: dormant ? TOPIC_DORMANT_STATUS : status.status,
      resolved: status.resolved,
      statusAt: statusState === undefined ? null : physical(statusState.winner.record),
      scope,
      createdAt: physical(create),
      updatedAt,
      updatedClock: formatHlc(updatedClock),
      mergedInto: home === id ? null : home,
      links: (links.get(id) ?? []).toSorted(),
      items: home === id ? (items.get(id) ?? []) : [],
      private: privateIds.has(create.id),
      privateFields: {
        title: winnerPrivate(s.regs.title, id),
        description: winnerPrivate(s.regs.description, id),
        goal: winnerPrivate(s.regs.goal, id),
      },
    });
  }
  const assignments = new Map();
  for (const record of s.regs.assign.keys()) {
    const state = s.regs.assign.get(record);
    assignments.set(record, state.removed ? null : canonical(state.value));
  }
  return {
    topics,
    canonical,
    assignments,
    blockedRoutes: blockedThroughMerges(s.blocked, canonical),
    voided,
    movedAway: (topic, item) => {
      const key = `${topic}\x00${item}`;
      return s.itemFirst.has(key) && s.regs.owner.get(key)?.value !== topic;
    },
    itemRecorded: (topic, item) => {
      const home = canonical(topic);
      if (home === null) return false;
      return (s.itemKeys.get(item) ?? []).some((key) => {
        const first = key.slice(0, key.indexOf("\x00"));
        const owner = s.regs.owner.get(key)?.value;
        return canonical(first) === home || (owner != null && canonical(owner) === home);
      });
    },
    rejected: s.rejected,
  };
}

// src/core/board/constants.ts
var COLUMN_INBOX = "inbox";
var COLUMN_TODO = "todo";
var COLUMN_DOING = "doing";
var COLUMN_WAITING = "waiting";
var COLUMN_DONE = "done";
var BOARD_COLUMNS = Object.freeze([
  COLUMN_INBOX,
  COLUMN_TODO,
  COLUMN_DOING,
  COLUMN_WAITING,
  COLUMN_DONE,
]);
var OPEN_COLUMNS = Object.freeze([COLUMN_TODO, COLUMN_DOING, COLUMN_WAITING]);
var STATE_DEFERRED = "deferred";
var STATE_CANCELLED = "cancelled";
var STATE_DISMISSED = "dismissed";
var STATE_SUPERSEDED = "superseded";
var STATE_MERGED = "merged";
var STATE_EXPIRED = "expired";
var BOARD_HISTORY_STATES = Object.freeze([
  STATE_DEFERRED,
  STATE_CANCELLED,
  STATE_DISMISSED,
  STATE_SUPERSEDED,
  STATE_MERGED,
  STATE_EXPIRED,
]);
var CLOSE_REASONS = Object.freeze([
  COLUMN_DONE,
  STATE_CANCELLED,
  STATE_DISMISSED,
  STATE_SUPERSEDED,
  STATE_MERGED,
]);
var CLOSE_REASONS_WITH_TARGET = Object.freeze([STATE_SUPERSEDED, STATE_MERGED]);
var CREATE_COLUMNS = Object.freeze([COLUMN_INBOX, COLUMN_TODO, COLUMN_WAITING]);
var MOVE_COLUMNS = Object.freeze([COLUMN_TODO, COLUMN_DOING, COLUMN_WAITING]);
var ORIGIN_KINDS = Object.freeze([
  "next-step",
  "request",
  "promise",
  "discovered",
  "finding",
  COLUMN_WAITING,
  "candidate",
  "manual",
]);
var AGENT_INBOX_ORIGINS = Object.freeze(["discovered", "finding", "candidate"]);
var AGENT_ACCEPTED_ORIGINS = Object.freeze(["next-step", "promise", COLUMN_WAITING]);
var RELAYED_ORIGIN = "request";
var WAITING_ON = Object.freeze(["user", "agent", "other"]);
var PROJECT_VIA = Object.freeze(["linked", "repository", "explicit"]);
var CARD_CREATE_KIND = "card-create";
var CARD_MOVE_KIND = "card-move";
var CARD_CLOSE_KIND = "card-close";
var CARD_REOPEN_KIND = "card-reopen";
var CARD_DEFER_KIND = "card-defer";
var CARD_EXPIRE_KIND = "card-expire";
var CARD_EDIT_KIND = "card-edit";
var CARD_EVIDENCE_KIND = "card-evidence";
var CARD_CLAIM_KIND = "card-claim";
var CARD_RELEASE_KIND = "card-release";
var CARD_NOTE_KIND = "card-note";
var CARD_PROPOSAL_KIND = "card-proposal";
var CARD_ACK_KIND = "card-ack";
var BOARD_PLACEMENT_KIND = "board-placement";
var BOARD_RECEIPT_KIND = "board-receipt";
var BOARD_DONE_KIND = "board-done";
var BOARD_UNDO_KIND = "board-undo";
var BOARD_RECORD_KINDS = Object.freeze([
  CARD_CREATE_KIND,
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_CLAIM_KIND,
  CARD_RELEASE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_ACK_KIND,
  BOARD_PLACEMENT_KIND,
  BOARD_RECEIPT_KIND,
  BOARD_DONE_KIND,
  BOARD_UNDO_KIND,
]);
var PROPOSAL_KINDS = Object.freeze(["looks-done", "merge", "quiet", "quote-missing"]);
var PROPOSAL_LOOKS_DONE = "looks-done";
var PROPOSAL_QUIET = "quiet";
var BOARD_RULES = Object.freeze(["expiry", "corroborated", "routed"]);
var RULE_EXPIRY = "expiry";
var RULE_CORROBORATED = "corroborated";
var RULE_ROUTED = "routed";
var BOARD_ACTORS = Object.freeze(["human", "agent", "model", "rule"]);
var GROUP_LIFECYCLE = "lifecycle";
var GROUP_TITLE = "title";
var GROUP_DUE = "due";
var GROUP_WAITING = "waiting";
var GROUP_TOPIC = "topic";
var GROUP_PARENT = "parent";
var GROUP_PROJECT = "project";
var BOARD_FIELD_GROUPS = Object.freeze([
  GROUP_LIFECYCLE,
  GROUP_TITLE,
  GROUP_DUE,
  GROUP_WAITING,
  GROUP_TOPIC,
  GROUP_PARENT,
  GROUP_PROJECT,
]);
var CAPTURE_STEPS = Object.freeze(["create", "evidence", "accept", "on-board"]);
var RETRY_STEP_SEPARATOR = "/";
function parseRetryValue(value) {
  if (typeof value !== "string") return null;
  const at = value.lastIndexOf(RETRY_STEP_SEPARATOR);
  if (at <= 0) return null;
  const step = value.slice(at + RETRY_STEP_SEPARATOR.length);
  if (!CAPTURE_STEPS.includes(step)) return null;
  return { key: value.slice(0, at), step };
}
var HISTORY_ALIAS = "alias";
var EVIDENCE_ROLES = Object.freeze(["user", "assistant", "tool"]);
var LINEAGE_UNKNOWN = "unknown";
var PROJECTED_KINDS = Object.freeze(["pledge", "obligation", "milestone"]);
var CARD_ID_PREFIX = "c-";
var BOARD_CLAIM_STALE_MS = 24 * 60 * 60 * 1000;
var BOARD_PROJECT_NAME_MAX_CHARS = 200;
var BOARD_TITLE_MAX_CHARS = 200;
var BOARD_LINE_MAX_CHARS = 500;
var BOARD_TEXT_MAX_CHARS = 4000;
var BOARD_PROJECTED_IDENTITY_MAX_CHARS = 256;
var REFUSAL_NEEDS_RELAY = "needs-relay";
var REFUSAL_OPEN_CHILDREN = "open-children";
var REFUSAL_PARENT_CLOSED = "parent-closed";
var REFUSAL_NOT_PERMITTED = "not-permitted";
var REFUSAL_INVALID_PROJECT = "invalid-project";
var REFUSAL_UNKNOWN_TARGET = "unknown-target";
var REFUSAL_GRANDCHILD = "grandchild";
var REFUSAL_LOOKS_DONE = PROPOSAL_LOOKS_DONE;
var REFUSAL_UNKNOWN_RULE = "unknown-rule";
var REFUSAL_WEAKER_AUTHORITY = "weaker-authority";
var REFUSAL_CORROBORATION = "corroboration-not-held";
var REFUSAL_EXPIRY_NOT_DUE = "expiry-not-due";
var REFUSAL_ROUTE_NOT_HELD = "route-not-held";
var REFUSAL_TARGET_CLOSED = "target-closed";
var REFUSAL_MALFORMED = "malformed";
var REFUSAL_FOREIGN_DEVICE = "foreign-device";
var REFUSAL_NOT_PRIVATE = "not-private";
var REFUSAL_NO_DEVICE = "no-device";
var ENDED_TOPIC_STATUSES = Object.freeze(["done", "closed"]);
var CONFLICT_OPEN_CHILD = "open-child";
var SWITCH = Object.freeze(["on", "off"]);
var BOARD_SETTINGS = Object.freeze([
  { key: "board.capture", default: "on", values: SWITCH },
  { key: "board.session_cards", default: 3, min: 0, max: 3 },
  { key: "board.vault_board", default: "off", values: SWITCH },
  { key: "board.vault_notes", default: "on", values: SWITCH },
  { key: "board.vault_cap", default: 300, min: 50, max: 1000 },
  { key: "board.obligation_lead_days", default: 7, min: 1 },
  { key: "board.due_soon_days", default: 3, min: 1 },
  { key: "board.inbox_expiry_days", default: 30, min: 1 },
  { key: "board.quiet_days", default: 30, min: 1 },
  { key: "board.done_window_days", default: 14, min: 1 },
  { key: "board.trigger_daily_cap", default: 3, min: 1 },
]);
var BOARD_INBOX_EXPIRY_DAYS_DEFAULT = 30;
var ENGLISH_COLUMN_LABELS = Object.freeze({
  inbox: "Inbox",
  todo: "To do",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
});
function isBoardColumn(value) {
  return typeof value === "string" && BOARD_COLUMNS.includes(value);
}
function isBoardHistoryState(value) {
  return typeof value === "string" && BOARD_HISTORY_STATES.includes(value);
}

// src/core/board/fold-index.ts
class ChildIndex {
  order = new Map();
  children = new Map();
  add(card, parent) {
    if (!this.order.has(card)) this.order.set(card, this.order.size);
    if (parent !== null) this.attach(card, parent);
  }
  move(card, before, after) {
    if (before === after) return;
    if (before !== null) this.children.get(before)?.delete(card);
    if (after !== null) this.attach(card, after);
  }
  has(parent) {
    return (this.children.get(parent)?.size ?? 0) > 0;
  }
  of(parent) {
    const held = this.children.get(parent);
    if (held === undefined || held.size === 0) return [];
    return [...held].toSorted((a, b) => this.order.get(a) - this.order.get(b));
  }
  attach(card, parent) {
    let held = this.children.get(parent);
    if (held === undefined) {
      held = new Set();
      this.children.set(parent, held);
    }
    held.add(card);
  }
}
var byTime = (a, b) => a.atMs - b.atMs || (a.record < b.record ? -1 : a.record > b.record ? 1 : 0);

class ProposalBook {
  next = 0;
  sortedBelow = 0;
  entries = new Map();
  byCard = new Map();
  byRecord = new Map();
  push(proposal) {
    const key = this.next++;
    this.entries.set(key, proposal);
    this.index(this.byCard, proposal.card, key);
    this.index(this.byRecord, proposal.record, key);
  }
  ofCard(card) {
    return this.take(this.byCard.get(card));
  }
  ofRecord(record) {
    return this.take(this.byRecord.get(record));
  }
  removeRecords(records) {
    for (const record of records) {
      for (const key of this.byRecord.get(record) ?? []) this.remove(key);
    }
  }
  removeOfCard(card, proposal) {
    let removed = false;
    for (const key of this.byCard.get(card) ?? []) {
      if (this.entries.get(key).proposal !== proposal) continue;
      this.remove(key);
      removed = true;
    }
    return removed;
  }
  restore(back) {
    for (const proposal of back) this.push(proposal);
    this.sortedBelow = this.next;
  }
  list() {
    return this.take(new Set(this.entries.keys()));
  }
  compare(a, b) {
    const sortedA = a < this.sortedBelow;
    const sortedB = b < this.sortedBelow;
    if (sortedA !== sortedB) return sortedA ? -1 : 1;
    if (sortedA) {
      const byClock = byTime(this.entries.get(a), this.entries.get(b));
      if (byClock !== 0) return byClock;
    }
    return a - b;
  }
  take(keys) {
    if (keys === undefined || keys.size === 0) return [];
    return [...keys].toSorted((a, b) => this.compare(a, b)).map((key) => this.entries.get(key));
  }
  remove(key) {
    const proposal = this.entries.get(key);
    if (proposal === undefined) return;
    this.entries.delete(key);
    this.byCard.get(proposal.card)?.delete(key);
    this.byRecord.get(proposal.record)?.delete(key);
  }
  index(map, name, key) {
    let held = map.get(name);
    if (held === undefined) {
      held = new Set();
      map.set(name, held);
    }
    held.add(key);
  }
}
function groupBy(items, nameOf) {
  const out = new Map();
  for (const item of items) {
    const name = nameOf(item);
    if (name === null) continue;
    const group = out.get(name);
    if (group === undefined) out.set(name, [item]);
    else group.push(item);
  }
  return out;
}

// src/core/board/heads.ts
var FIELD_GROUPS = BOARD_FIELD_GROUPS;
var LIFECYCLE_KINDS = new Set([
  CARD_CREATE_KIND,
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
]);
var EDIT_GROUPS = Object.freeze([
  ["title", GROUP_TITLE],
  ["due", GROUP_DUE],
  ["waiting_for", GROUP_WAITING],
  ["waiting_on", GROUP_WAITING],
  ["topic", GROUP_TOPIC],
  ["parent", GROUP_PARENT],
  ["project", GROUP_PROJECT],
]);
function groupOfRecord(kind, body) {
  if (LIFECYCLE_KINDS.has(kind)) return [GROUP_LIFECYCLE];
  if (kind === CARD_EDIT_KIND) {
    const groups = [];
    for (const [field, group] of EDIT_GROUPS) {
      if (body[field] !== undefined && !groups.includes(group)) groups.push(group);
    }
    return groups;
  }
  if (kind === BOARD_UNDO_KIND) {
    const seen = body["seen"];
    if (typeof seen !== "object" || seen === null) return [];
    return FIELD_GROUPS.filter((group) => Object.hasOwn(seen, group));
  }
  return [];
}
function seenOf(body, group) {
  const seen = body["seen"];
  if (typeof seen !== "object" || seen === null) return null;
  const heads = seen[group];
  return Array.isArray(heads) ? heads.filter((id) => typeof id === "string") : null;
}
function groupHeads(records, group) {
  const inGroup = records.filter((record) =>
    groupOfRecord(record.kind, record.body).includes(group),
  );
  const namedLater = new Set();
  const heads = [];
  for (let index = inGroup.length - 1; index >= 0; index--) {
    const record = inGroup[index];
    if (!namedLater.has(record.id)) heads.push(record.id);
    for (const id of seenOf(record.body, group) ?? []) namedLater.add(id);
  }
  return heads.toReversed();
}

// src/core/board/permissions.ts
var OK = Object.freeze({ ok: true });
var no = (reason) => ({ ok: false, reason });
var NOT_PERMITTED = no(REFUSAL_NOT_PERMITTED);
var DAY_MS2 = 24 * 60 * 60 * 1000;
function hasText(body, field) {
  const value = body[field];
  return typeof value === "string" && value.trim() !== "";
}
var relayed = (body) => hasText(body, "relay");
function isOpenColumn(state) {
  return OPEN_COLUMNS.includes(state);
}
function isOpenState(state) {
  return state === COLUMN_INBOX || isOpenColumn(state);
}
function isClosedState(state) {
  return state === COLUMN_DONE || isBoardHistoryState(state);
}
function humanOrRelay(actor, body) {
  if (actor === "human") return OK;
  if (actor === "agent") return relayed(body) ? OK : no(REFUSAL_NEEDS_RELAY);
  return NOT_PERMITTED;
}
function humanOrAgent(actor) {
  return actor === "human" || actor === "agent" ? OK : NOT_PERMITTED;
}
function corroboratingRoots(entries) {
  const roots = new Set();
  for (const entry of entries ?? []) {
    if (entry.checked !== true || entry.generated !== false || entry.role !== "user") continue;
    const root = entry.lineage_root;
    if (typeof root !== "string" || root.trim() === "" || root === LINEAGE_UNKNOWN) continue;
    roots.add(root);
  }
  return roots;
}
function rootsDiffer(a, b) {
  for (const one of a) {
    for (const other of b) if (one !== other) return true;
  }
  return false;
}
function corroborationHolds(body, rules) {
  const refs = body["references"];
  if (!Array.isArray(refs) || refs.length !== 2 || refs[0] === refs[1]) return false;
  const [a, b] = refs.map((ref) => corroboratingRoots(rules.evidence?.get(String(ref))));
  return rootsDiffer(a, b);
}
function permitColumnChange(from, to, actor, body, rules) {
  if (from === COLUMN_INBOX && isOpenColumn(to)) {
    if (actor === "rule") {
      if (body["rule"] !== RULE_CORROBORATED || to !== COLUMN_TODO) return NOT_PERMITTED;
      return corroborationHolds(body, rules) ? OK : no(REFUSAL_CORROBORATION);
    }
    return humanOrRelay(actor, body);
  }
  if (isOpenColumn(from) && isOpenColumn(to)) return humanOrAgent(actor);
  return NOT_PERMITTED;
}
function permitClose(from, actor, body, rules) {
  const reason = body["reason"];
  let verdict;
  if (reason === COLUMN_DONE) {
    if (from === COLUMN_INBOX) verdict = humanOrRelay(actor, body);
    else if (isOpenColumn(from)) {
      if (actor === "human") verdict = OK;
      else if (actor === "agent") {
        verdict = hasText(body, "evidence") || relayed(body) ? OK : no(REFUSAL_LOOKS_DONE);
      } else if (actor === "model") verdict = no(REFUSAL_LOOKS_DONE);
      else verdict = NOT_PERMITTED;
    } else verdict = NOT_PERMITTED;
  } else {
    verdict = isOpenState(from) ? humanOrRelay(actor, body) : NOT_PERMITTED;
  }
  if (!verdict.ok) return verdict;
  if (CLOSE_REASONS_WITH_TARGET.includes(reason) && rules.into !== undefined) {
    if (rules.into === null) return no(REFUSAL_UNKNOWN_TARGET);
    if (!isOpenState(rules.into.state)) return no(REFUSAL_TARGET_CLOSED);
  }
  if ((rules.openChildren ?? []).length > 0) return no(REFUSAL_OPEN_CHILDREN);
  return OK;
}
function permitParent(body, rules) {
  const parent = body["parent"];
  if (parent === undefined || parent === null || rules.parent === undefined) return OK;
  if (rules.parent === null) return no(REFUSAL_UNKNOWN_TARGET);
  if (isClosedState(rules.parent.state)) return no(REFUSAL_PARENT_CLOSED);
  if (rules.parent.hasParent || rules.hasChildren === true) return no(REFUSAL_GRANDCHILD);
  return OK;
}
function permitCreate(to, actor, body, rules) {
  const origin = body["origin"];
  let verdict;
  if (to === COLUMN_INBOX) {
    if (actor === "human") verdict = OK;
    else if (actor === "agent" || actor === "model") {
      verdict = AGENT_INBOX_ORIGINS.includes(origin) ? OK : NOT_PERMITTED;
    } else verdict = NOT_PERMITTED;
  } else if (isBoardColumn(to) && to !== COLUMN_DONE) {
    if (actor === "human") verdict = OK;
    else if (actor === "agent") {
      if (AGENT_ACCEPTED_ORIGINS.includes(origin)) verdict = OK;
      else if (origin === RELAYED_ORIGIN) verdict = relayed(body) ? OK : no(REFUSAL_NEEDS_RELAY);
      else verdict = NOT_PERMITTED;
    } else verdict = NOT_PERMITTED;
  } else verdict = NOT_PERMITTED;
  return verdict.ok ? permitParent(body, rules) : verdict;
}
function permitEdit(from, actor, body, rules) {
  if (!isOpenState(from)) return NOT_PERMITTED;
  const touched = (field) => body[field] !== undefined;
  const verdicts = [];
  if (actor === "rule") {
    const onlyTopic = ["title", "due", "waiting_for", "waiting_on", "parent", "project"].every(
      (field) => !touched(field),
    );
    if (body["rule"] !== RULE_ROUTED || !touched("topic") || !onlyTopic) return NOT_PERMITTED;
    const status = rules.topicStatus ?? null;
    const routable =
      (rules.currentTopic ?? null) === null &&
      status !== null &&
      !ENDED_TOPIC_STATUSES.includes(status);
    return routable ? OK : no(REFUSAL_ROUTE_NOT_HELD);
  }
  for (const field of ["title", "due", "parent", "project"]) {
    if (touched(field)) verdicts.push(humanOrRelay(actor, body));
  }
  for (const field of ["waiting_for", "waiting_on", "topic"]) {
    if (touched(field)) verdicts.push(humanOrAgent(actor));
  }
  const refusal = verdicts.find((verdict) => !verdict.ok);
  if (refusal !== undefined) return refusal;
  return permitParent(body, rules);
}
function permitExpire(from, actor, body, rules) {
  if (actor !== "rule" || body["rule"] !== RULE_EXPIRY || from !== COLUMN_INBOX)
    return NOT_PERMITTED;
  const days = rules.inboxExpiryDays ?? BOARD_INBOX_EXPIRY_DAYS_DEFAULT;
  const last = rules.lastRecordMs ?? null;
  if (last === null || rules.atMs === undefined) return no(REFUSAL_EXPIRY_NOT_DUE);
  return rules.atMs - last > days * DAY_MS2 ? OK : no(REFUSAL_EXPIRY_NOT_DUE);
}
function permitUndo(input) {
  const { from, to, actor, record, rules } = input;
  const undone = rules.undone;
  if (undone === undefined) return no(REFUSAL_UNKNOWN_TARGET);
  const authority = record.body["authority"];
  if (!isAuthority(authority) || authorityRank(authority) < authorityRank(undone.authority)) {
    return no(REFUSAL_WEAKER_AUTHORITY);
  }
  const body = record.body;
  if (from === to) {
    const { rule: _rule, ...rest } = undone.body ?? {};
    const effect = { ...rest, authority, relay: body["relay"], evidence: body["evidence"] };
    return permitTransition({ ...input, record: { kind: undone.kind, body: effect } });
  }
  if (isClosedState(from) && isBoardColumn(to) && to !== COLUMN_DONE) {
    return humanOrRelay(actor, body);
  }
  if (isOpenState(from) && isOpenColumn(to))
    return permitColumnChange(from, to, actor, body, rules);
  if (isOpenState(from) && to === COLUMN_DONE) {
    if (from === COLUMN_INBOX) return humanOrRelay(actor, body);
    if (actor === "human") return OK;
    return actor === "agent" && (hasText(body, "evidence") || relayed(body))
      ? OK
      : no(REFUSAL_NEEDS_RELAY);
  }
  if (isOpenState(from) && isBoardHistoryState(to) && to !== STATE_EXPIRED) {
    if (to === STATE_DEFERRED && from === COLUMN_INBOX) return NOT_PERMITTED;
    return humanOrRelay(actor, body);
  }
  return NOT_PERMITTED;
}
function permitTransition(input) {
  const { from, to, actor, record, rules } = input;
  const body = record.body;
  const rule = body["rule"];
  if (rule !== undefined && !BOARD_RULES.includes(rule)) {
    return no(REFUSAL_UNKNOWN_RULE);
  }
  if (from === "projected") {
    if (record.kind === BOARD_PLACEMENT_KIND) {
      return isOpenColumn(to) || to === from ? humanOrAgent(actor) : NOT_PERMITTED;
    }
    if (record.kind === BOARD_RECEIPT_KIND || record.kind === BOARD_DONE_KIND) {
      return humanOrAgent(actor);
    }
    return NOT_PERMITTED;
  }
  switch (record.kind) {
    case CARD_CREATE_KIND:
      return from === "nothing" ? permitCreate(to, actor, body, rules) : NOT_PERMITTED;
    case CARD_MOVE_KIND:
      if (from === to && isOpenColumn(from)) return humanOrAgent(actor);
      return permitColumnChange(from, to, actor, body, rules);
    case CARD_CLAIM_KIND:
      if (from === to) return from === "nothing" ? NOT_PERMITTED : humanOrAgent(actor);
      return permitColumnChange(from, to, actor, body, rules);
    case CARD_RELEASE_KIND:
      return from === "nothing" ? NOT_PERMITTED : humanOrAgent(actor);
    case CARD_CLOSE_KIND:
      return permitClose(from, actor, body, rules);
    case CARD_DEFER_KIND:
      return isOpenColumn(from) ? humanOrRelay(actor, body) : NOT_PERMITTED;
    case CARD_REOPEN_KIND:
      return isClosedState(from) && isBoardColumn(to) && to !== COLUMN_DONE
        ? humanOrRelay(actor, body)
        : NOT_PERMITTED;
    case CARD_EXPIRE_KIND:
      return permitExpire(from, actor, body, rules);
    case CARD_EDIT_KIND:
      return permitEdit(from, actor, body, rules);
    case CARD_EVIDENCE_KIND:
    case CARD_PROPOSAL_KIND:
      if (from === "nothing") return NOT_PERMITTED;
      return actor === "rule" ? NOT_PERMITTED : OK;
    case CARD_NOTE_KIND:
      return from === "nothing" ? NOT_PERMITTED : humanOrAgent(actor);
    case CARD_ACK_KIND:
      if (from === "nothing") return NOT_PERMITTED;
      if (rules.proposalHeld === false) return no(REFUSAL_UNKNOWN_TARGET);
      if (actor === "agent" && !isOpenColumn(from)) return humanOrRelay(actor, body);
      return humanOrAgent(actor);
    case BOARD_UNDO_KIND:
      return permitUndo(input);
    default:
      return NOT_PERMITTED;
  }
}
function claimColumn(from) {
  return from === COLUMN_TODO || from === COLUMN_INBOX ? COLUMN_DOING : from;
}

// src/core/board/project.ts
function boardProjectKey(name) {
  if (/[\r\n\u2028\u2029]/u.test(name)) return null;
  if ([...name].length > BOARD_PROJECT_NAME_MAX_CHARS) return null;
  return scopedRuleKey(name);
}

// src/core/board/records.ts
function shortCardId(id) {
  return `${CARD_ID_PREFIX}${id.slice(-8).toLowerCase()}`;
}
function isCardIdentity(value) {
  return /^c-[0-9a-z]{8}$/.test(value) || isUlid(value);
}
var SLUG_RE = /^[^\s/\\:*?"<>|@]+$/u;
var isSlug = (value) =>
  SLUG_RE.test(value) && !value.endsWith(".") && [...value].every((c) => c.codePointAt(0) >= 32);
var ITEM_ID_RE2 = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function projectedRestHolds(kind, rest) {
  if (kind === "pledge") return isSlug(rest);
  if (kind === "obligation") {
    const at = rest.lastIndexOf("@");
    if (at <= 0) return false;
    const slug = rest.slice(0, at);
    return isSlug(slug) && isDay(rest.slice(at + 1));
  }
  if (kind === "milestone") {
    const slash = rest.indexOf("/");
    return slash > 0 && isUlid(rest.slice(0, slash)) && ITEM_ID_RE2.test(rest.slice(slash + 1));
  }
  return false;
}
function isProjectedIdentity(value) {
  if (typeof value !== "string" || isCardIdentity(value)) return false;
  if (value.length > BOARD_PROJECTED_IDENTITY_MAX_CHARS) return false;
  const colon = value.indexOf(":");
  if (colon <= 0) return false;
  const kind = value.slice(0, colon);
  return PROJECTED_KINDS.includes(kind) && projectedRestHolds(kind, value.slice(colon + 1));
}
var ABSENT_FIELDS = Object.freeze(["priority", "estimate", "sprint", "assignee"]);
var PRIVACY_FIELDS = Object.freeze(["privacy", "private"]);
var PROJECTED_TEXT_FIELDS = Object.freeze(["title", "due", "completed", "completion", "fulfilled"]);
var CARD_KINDS = new Set([
  CARD_CREATE_KIND,
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_CLAIM_KIND,
  CARD_RELEASE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_ACK_KIND,
]);
var SEEN_KINDS = new Set([
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_CLAIM_KIND,
  CARD_RELEASE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_ACK_KIND,
  BOARD_PLACEMENT_KIND,
  BOARD_DONE_KIND,
  BOARD_UNDO_KIND,
]);
var COMMON_FIELDS = Object.freeze(["authority", "seen", "retry", "relay", VAULT_ID_FIELD]);
var KIND_FIELDS = Object.freeze({
  [CARD_CREATE_KIND]: [
    "card",
    "title",
    "column",
    "origin",
    "source",
    "evidence",
    "debtor",
    "due",
    "waiting_for",
    "waiting_on",
    "parent",
    "discovered_from",
    "topic",
    "project",
    "project_via",
  ],
  [CARD_MOVE_KIND]: ["card", "to", "waiting_for", "waiting_on", "rule", "references"],
  [CARD_CLOSE_KIND]: ["card", "reason", "into", "evidence"],
  [CARD_REOPEN_KIND]: ["card"],
  [CARD_DEFER_KIND]: ["card", "until", "condition"],
  [CARD_EXPIRE_KIND]: ["card", "rule"],
  [CARD_EDIT_KIND]: [
    "card",
    "title",
    "due",
    "waiting_for",
    "waiting_on",
    "topic",
    "parent",
    "project",
    "project_via",
    "rule",
    "references",
  ],
  [CARD_EVIDENCE_KIND]: ["card", "evidence"],
  [CARD_CLAIM_KIND]: ["card", "session"],
  [CARD_RELEASE_KIND]: ["card"],
  [CARD_NOTE_KIND]: ["card", "progress", "remainder", "session"],
  [CARD_PROPOSAL_KIND]: ["card", "proposal", "into"],
  [CARD_ACK_KIND]: ["card", "proposal"],
  [BOARD_PLACEMENT_KIND]: ["identity", "column", "waiting_for", "waiting_on", "claim"],
  [BOARD_RECEIPT_KIND]: ["identity"],
  [BOARD_DONE_KIND]: ["identity", "actor", "evidence"],
  [BOARD_UNDO_KIND]: ["target", "evidence"],
});
var EDIT_FIELDS = Object.freeze([
  "title",
  "due",
  "waiting_for",
  "waiting_on",
  "topic",
  "parent",
  "project",
]);
var problem = (field, reason) => ({ field, reason });
function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}
var charsOf = (value) => [...value].length;
function isTextWithin(value, max) {
  return isText(value) && charsOf(value) <= max;
}
function isLineWithin(value, max = BOARD_LINE_MAX_CHARS) {
  return isTextWithin(value, max) && !/[\r\n\u2028\u2029]/u.test(value);
}
function isLine(value) {
  return isLineWithin(value);
}
var isTitle = (value) => isLineWithin(value, BOARD_TITLE_MAX_CHARS);
function isDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}
function isNonNegativeInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isSourcePointer(value) {
  if (!isLine(value)) return false;
  const match = /^(session|note|card):(.+)$/.exec(value);
  if (match === null) return false;
  return match[1] === "card" ? isUlid(match[2]) : match[2].trim() !== "";
}
function isDebtor(value) {
  return value === "user" || (isLine(value) && /^agent:\S+$/.test(value));
}
function isActorName(value) {
  return value === "human" || (isLine(value) && /^agent:\S+$/.test(value));
}
function evidenceEntryProblem(entry) {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return "an evidence entry must be an object";
  }
  const e = entry;
  if (!isText(e["quote"])) return "an evidence entry needs its quote";
  if (!isTextWithin(e["quote"], BOARD_TEXT_MAX_CHARS)) {
    return `an evidence quote holds at most ${BOARD_TEXT_MAX_CHARS} characters`;
  }
  if (!EVIDENCE_ROLES.includes(e["role"])) {
    return `an evidence entry's role must be one of ${EVIDENCE_ROLES.join(", ")}`;
  }
  if (!isText(e["lineage_root"])) return "an evidence entry needs its lineage_root";
  if (typeof e["checked"] !== "boolean") return "an evidence entry needs checked";
  if (typeof e["generated"] !== "boolean") return "an evidence entry needs generated";
  if (e["session"] !== undefined && e["session"] !== null && !isText(e["session"])) {
    return "an evidence entry's session must be a text";
  }
  if (e["turn"] !== undefined && e["turn"] !== null && !isNonNegativeInt(e["turn"])) {
    return "an evidence entry's turn must be a non-negative integer";
  }
  const span = e["span"];
  if (span !== undefined && span !== null) {
    const s = span;
    if (
      typeof span !== "object" ||
      !isNonNegativeInt(s["start"]) ||
      !isNonNegativeInt(s["end"]) ||
      s["end"] < s["start"]
    ) {
      return "an evidence entry's span must be { start, end } with end not before start";
    }
  }
  return null;
}
function evidenceListProblem(value) {
  if (!Array.isArray(value) || value.length === 0) return "at least one evidence quote is required";
  for (const entry of value) {
    const reason = evidenceEntryProblem(entry);
    if (reason !== null) return reason;
  }
  return null;
}
function seenProblem(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "seen must map field groups to the head record ids read";
  }
  for (const [group, heads] of Object.entries(value)) {
    if (!BOARD_FIELD_GROUPS.includes(group)) {
      return `seen names "${group}", which is not a field group`;
    }
    if (!Array.isArray(heads) || !heads.every((id) => isUlid(id))) {
      return `seen.${group} must be a list of record ids`;
    }
  }
  return null;
}
function projectProblem(body, nullable) {
  const project = body["project"];
  if (project === undefined || (nullable && project === null)) {
    return body["project_via"] !== undefined
      ? problem("project_via", "project_via needs a project")
      : null;
  }
  if (typeof project !== "string" || boardProjectKey(project) === null) {
    return problem("project", REFUSAL_INVALID_PROJECT);
  }
  if (boardProjectKey(project) !== project) {
    return problem("project", "a stored project is a project key");
  }
  if (!PROJECT_VIA.includes(body["project_via"])) {
    return problem("project_via", `project_via must be one of ${PROJECT_VIA.join(", ")}`);
  }
  return null;
}
function waitingProblem(body, waiting) {
  const waitingOn = body["waiting_on"];
  if (waitingOn !== undefined && !WAITING_ON.includes(waitingOn)) {
    return problem("waiting_on", `waiting_on must be one of ${WAITING_ON.join(", ")}`);
  }
  if (waiting && !isText(body["waiting_for"])) {
    return problem("waiting_for", "a card waits for something: waiting_for is required");
  }
  if (waiting && !isLine(body["waiting_for"])) {
    return problem(
      "waiting_for",
      `waiting_for is one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
    );
  }
  if (!waiting && (body["waiting_for"] !== undefined || waitingOn !== undefined)) {
    return problem("waiting_for", "waiting_for and waiting_on belong to a Waiting card");
  }
  return null;
}
function cardRefProblem(body, field, card) {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (!isUlid(value)) return problem(field, `${field} must be a card id`);
  if (value === card) return problem(field, `${field} cannot be the card itself`);
  return null;
}
var TITLE_REASON = `a card needs a one-line title of at most ${BOARD_TITLE_MAX_CHARS} characters`;
function createProblem(body) {
  if (!isTitle(body["title"])) return problem("title", TITLE_REASON);
  if (!CREATE_COLUMNS.includes(body["column"])) {
    return problem("column", `a card is created in one of ${CREATE_COLUMNS.join(", ")}`);
  }
  if (!ORIGIN_KINDS.includes(body["origin"])) {
    return problem("origin", `origin must be one of ${ORIGIN_KINDS.join(", ")}`);
  }
  if (!isSourcePointer(body["source"])) {
    return problem("source", "a card needs its source: session:<id>, note:<path> or card:<id>");
  }
  const evidence = evidenceListProblem(body["evidence"]);
  if (evidence !== null) return problem("evidence", evidence);
  if (!isDebtor(body["debtor"])) return problem("debtor", "debtor must be user or agent:<name>");
  if (body["due"] !== undefined && !isDay(body["due"])) {
    return problem("due", "due must be a date YYYY-MM-DD");
  }
  const waiting = waitingProblem(body, body["column"] === COLUMN_WAITING);
  if (waiting !== null) return waiting;
  for (const field of ["parent", "discovered_from"]) {
    const ref = cardRefProblem(body, field, body["card"]);
    if (ref !== null) return ref;
  }
  if (body["topic"] !== undefined && !isUlid(body["topic"])) {
    return problem("topic", "topic must be a topic id");
  }
  return projectProblem(body, false);
}
function closeProblem(body) {
  const reason = body["reason"];
  if (!CLOSE_REASONS.includes(reason)) {
    return problem("reason", `a close needs a reason: ${CLOSE_REASONS.join(", ")}`);
  }
  if (CLOSE_REASONS_WITH_TARGET.includes(reason)) {
    if (!isUlid(body["into"]))
      return problem("into", `${String(reason)} names the card it goes into`);
    if (body["into"] === body["card"]) return problem("into", "a card cannot go into itself");
  } else if (body["into"] !== undefined) {
    return problem("into", "only a merge or a supersede names a card in into");
  }
  if (body["evidence"] !== undefined && !isTextWithin(body["evidence"], BOARD_TEXT_MAX_CHARS)) {
    return problem(
      "evidence",
      `a close's evidence is a text of at most ${BOARD_TEXT_MAX_CHARS} characters`,
    );
  }
  return null;
}
function editProblem(body) {
  if (!EDIT_FIELDS.some((field) => body[field] !== undefined)) {
    return problem("card", `an edit changes one of ${EDIT_FIELDS.join(", ")}`);
  }
  if (body["title"] !== undefined && !isTitle(body["title"])) {
    return problem("title", TITLE_REASON);
  }
  if (body["due"] !== undefined && body["due"] !== null && !isDay(body["due"])) {
    return problem("due", "due must be a date YYYY-MM-DD or null");
  }
  const waitingOn = body["waiting_on"];
  if (waitingOn !== undefined && !WAITING_ON.includes(waitingOn)) {
    return problem("waiting_on", `waiting_on must be one of ${WAITING_ON.join(", ")}`);
  }
  const waitingFor = body["waiting_for"];
  if (waitingFor !== undefined && waitingFor !== null && !isLine(waitingFor)) {
    return problem(
      "waiting_for",
      `waiting_for must be one line of at most ${BOARD_LINE_MAX_CHARS} characters, or null`,
    );
  }
  if (body["topic"] !== undefined && body["topic"] !== null && !isUlid(body["topic"])) {
    return problem("topic", "topic must be a topic id or null");
  }
  const parent = cardRefProblem(body, "parent", body["card"]);
  if (parent !== null) return parent;
  return projectProblem(body, true);
}
function projectedProblem(body) {
  const identity = body["identity"];
  if (typeof identity === "string" && isCardIdentity(identity)) {
    return problem("identity", "names a card; a projected item's identity is required");
  }
  if (!isProjectedIdentity(identity)) {
    return problem("identity", "a projected item's identity (pledge:, obligation:, milestone:)");
  }
  for (const field of PROJECTED_TEXT_FIELDS) {
    if (body[field] !== undefined)
      return problem(field, `a ${field} belongs to the item's own record`);
  }
  return null;
}
function kindProblem(kind, body, actor) {
  switch (kind) {
    case CARD_CREATE_KIND:
      return createProblem(body);
    case CARD_MOVE_KIND:
      if (!MOVE_COLUMNS.includes(body["to"])) {
        return problem("to", `a move goes to one of ${MOVE_COLUMNS.join(", ")}`);
      }
      if (body["rule"] === RULE_CORROBORATED && body["references"] === undefined) {
        return problem("references", "a corroborated move names its evidence records");
      }
      return waitingProblem(body, body["to"] === COLUMN_WAITING);
    case CARD_CLOSE_KIND:
      return closeProblem(body);
    case CARD_DEFER_KIND:
      if ((body["until"] === undefined) === (body["condition"] === undefined)) {
        return problem("until", "a deferral names a date in until or a text in condition");
      }
      if (body["until"] !== undefined && !isDay(body["until"])) {
        return problem("until", "until must be a date YYYY-MM-DD");
      }
      if (body["condition"] !== undefined && !isLine(body["condition"])) {
        return problem(
          "condition",
          `condition is one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
        );
      }
      return null;
    case CARD_EXPIRE_KIND:
      return body["rule"] === RULE_EXPIRY ? null : problem("rule", "an expiry names rule: expiry");
    case CARD_EDIT_KIND:
      return editProblem(body);
    case CARD_EVIDENCE_KIND: {
      const evidence = evidenceListProblem(body["evidence"]);
      return evidence === null ? null : problem("evidence", evidence);
    }
    case CARD_NOTE_KIND: {
      if (!isText(body["progress"]) && !isText(body["remainder"])) {
        return problem("progress", "a note holds progress or a remainder");
      }
      for (const field of ["progress", "remainder"]) {
        if (body[field] !== undefined && !isLine(body[field])) {
          return problem(
            field,
            `${field} is one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
          );
        }
      }
      return null;
    }
    case CARD_PROPOSAL_KIND:
      if (!PROPOSAL_KINDS.includes(body["proposal"])) {
        return problem("proposal", `proposal must be one of ${PROPOSAL_KINDS.join(", ")}`);
      }
      return cardRefProblem(body, "into", body["card"]);
    case CARD_ACK_KIND:
      return isUlid(body["proposal"])
        ? null
        : problem("proposal", "an ack names the proposal record");
    case BOARD_PLACEMENT_KIND: {
      const projected = projectedProblem(body);
      if (projected !== null) return projected;
      if (!MOVE_COLUMNS.includes(body["column"])) {
        return problem("column", `a placement holds one of ${MOVE_COLUMNS.join(", ")}`);
      }
      if (body["claim"] !== undefined && typeof body["claim"] !== "boolean") {
        return problem("claim", "claim must be true (claim) or false (release)");
      }
      return waitingProblem(body, body["column"] === COLUMN_WAITING);
    }
    case BOARD_RECEIPT_KIND:
      if (!isText(body["retry"])) return problem("retry", "a receipt names its retry key");
      return projectedProblem(body);
    case BOARD_DONE_KIND: {
      const projected = projectedProblem(body);
      if (projected !== null) return projected;
      if (!isActorName(body["actor"]))
        return problem("actor", "actor must be human or agent:<name>");
      const byAgent = actor === "agent" || String(body["actor"]).startsWith("agent:");
      if (byAgent && !isText(body["evidence"]) && !isText(body["relay"])) {
        return problem("evidence", "an agent's completion carries evidence or relay");
      }
      if (body["evidence"] !== undefined && !isTextWithin(body["evidence"], BOARD_TEXT_MAX_CHARS)) {
        return problem(
          "evidence",
          `evidence is a text of at most ${BOARD_TEXT_MAX_CHARS} characters`,
        );
      }
      return null;
    }
    case BOARD_UNDO_KIND:
      return isUlid(body["target"])
        ? null
        : problem("target", "an undo names the record it undoes");
    default:
      return null;
  }
}
function validateBoardRecord(kind, body, actor) {
  if (!BOARD_RECORD_KINDS.includes(kind)) {
    return problem("kind", `"${kind}" is not a board record kind`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return problem("body", "a record body is an object");
  }
  for (const field of PRIVACY_FIELDS) {
    if (body[field] !== undefined) return problem(field, "every board record is private");
  }
  for (const field of ABSENT_FIELDS) {
    if (body[field] !== undefined) return problem(field, `a card has no ${field}`);
  }
  if (!isAuthority(body["authority"])) {
    return problem("authority", "authority must be human, agent or model");
  }
  if (body["rule"] !== undefined && !BOARD_RULES.includes(body["rule"])) {
    return problem("rule", `rule must be one of ${BOARD_RULES.join(", ")}`);
  }
  for (const field of ["relay", "retry"]) {
    if (body[field] !== undefined && !isLine(body[field])) {
      return problem(
        field,
        `${field} must be one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
      );
    }
  }
  const allowed = KIND_FIELDS[kind];
  for (const field of Object.keys(body)) {
    if (body[field] === undefined) continue;
    if (!COMMON_FIELDS.includes(field) && !allowed.includes(field)) {
      return problem(field, `a ${kind} record does not carry ${field}`);
    }
  }
  if (body["session"] !== undefined && !isLine(body["session"])) {
    return problem(
      "session",
      `session must be one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
    );
  }
  const references = body["references"];
  if (
    references !== undefined &&
    (!Array.isArray(references) || !references.every((id) => isUlid(id)))
  ) {
    return problem("references", "references must be a list of record ids");
  }
  if (CARD_KINDS.has(kind) && !isUlid(body["card"])) {
    return problem("card", "a card record names its card id");
  }
  if (SEEN_KINDS.has(kind) && body["seen"] === undefined) {
    return problem("seen", "a transition carries the heads its writer read");
  }
  if (body["seen"] !== undefined) {
    const seen = seenProblem(body["seen"]);
    if (seen !== null) return problem("seen", seen);
  }
  return kindProblem(kind, body, actor);
}

// src/core/board/fold-card.ts
var NOTHING_TAKEN = Object.freeze({ claims: [], proposals: [] });
function priorStateOf(effect) {
  if (effect?.kind === "life") return effect.prior.state;
  if (effect?.kind === "presence" && effect.life !== null) return effect.life.prior.state;
  return null;
}
var atMsOf = (record) => parseHlc(record.hlc).physical;
var clockCounterOf = (record) => parseHlc(record.hlc).counter;
var text2 = (value) => (typeof value === "string" ? value : null);
var outcomeKey = (record, group) => `${record}\x00${group}`;
function actorOf(body) {
  if (body["rule"] !== undefined) return "rule";
  return isAuthority(body["authority"]) ? body["authority"] : null;
}
function isOpen(state) {
  return state === COLUMN_INBOX || (isBoardColumn(state) && state !== COLUMN_DONE);
}
function isClosed(state) {
  return state === COLUMN_DONE || isBoardHistoryState(state);
}
function groupValue(card, group) {
  if (group === GROUP_LIFECYCLE) return card.life.state;
  if (group === GROUP_WAITING) {
    return JSON.stringify([card.life.waitingFor, card.life.waitingOn]);
  }
  const key = group;
  return JSON.stringify(card.fields[key] ?? null);
}
function proposalOf(record, card, proposal, into) {
  return { record: record.id, card, proposal, into, agent: record.agent, atMs: atMsOf(record) };
}
function newCardScratch(record) {
  const body = record.body;
  const column = body["column"];
  const card = {
    id: body["card"],
    create: record,
    fields: {
      title: body["title"],
      due: text2(body["due"]),
      topic: text2(body["topic"]),
      parent: text2(body["parent"]),
      project: text2(body["project"]),
      projectVia: text2(body["project_via"]) ?? null,
    },
    life: {
      state: column,
      before: null,
      closeReason: null,
      into: null,
      deferUntil: null,
      deferCondition: null,
      waitingFor: text2(body["waiting_for"]),
      waitingOn: column === COLUMN_WAITING ? (text2(body["waiting_on"]) ?? null) : null,
    },
    attach: text2(body["parent"]) === null ? null : record.id,
    updatedMs: atMsOf(record),
    evidence: [{ record: record.id, entries: body["evidence"] }],
    notes: [],
    claims: [],
    voided: new Set(),
    applied: [],
    appliedAt: new Map(),
    outcomes: new Map(),
    lifeAfter: new Map(),
    effects: new Map(),
    undid: new Map(),
  };
  return card;
}
function setLife(card, record, after, removed = NOTHING_TAKEN, restored = NOTHING_TAKEN) {
  card.effects.set(record.id, { kind: "life", prior: { ...card.life }, after, removed, restored });
  card.life = after;
}
var byTime2 = (a, b) => a.atMs - b.atMs || (a.record < b.record ? -1 : a.record > b.record ? 1 : 0);
function exchange(ctx, card, back, away) {
  const gone = new Set([...away.claims, ...away.proposals].map((item) => item.record));
  const claims = card.claims.filter((c) => !gone.has(c.record));
  card.claims = back.claims.length === 0 ? claims : [...claims, ...back.claims].toSorted(byTime2);
  ctx.proposals.removeRecords(gone);
  if (back.proposals.length > 0) ctx.proposals.restore(back.proposals);
}
var presence = (record, life = null) => ({
  kind: "presence",
  target: record.id,
  prior: false,
  after: true,
  life,
});
function applyCardRecord(ctx, card, record, from, to) {
  const body = record.body;
  const base = { ...card.life };
  const beforeColumn = isBoardColumn(from.state) ? from.state : from.before;
  switch (record.kind) {
    case CARD_MOVE_KIND: {
      const waiting = to === COLUMN_WAITING;
      setLife(card, record, {
        ...base,
        state: to,
        before: null,
        closeReason: null,
        into: null,
        deferUntil: null,
        deferCondition: null,
        waitingFor: waiting ? text2(body["waiting_for"]) : null,
        waitingOn: waiting ? (text2(body["waiting_on"]) ?? null) : null,
      });
      return;
    }
    case CARD_CLOSE_KIND: {
      const removed = {
        claims: card.claims,
        proposals: ctx.proposals.ofCard(card.id).filter((p) => p.proposal === PROPOSAL_LOOKS_DONE),
      };
      exchange(ctx, card, NOTHING_TAKEN, removed);
      setLife(
        card,
        record,
        {
          ...base,
          state: to,
          before: beforeColumn,
          closeReason: body["reason"],
          into: text2(body["into"]),
        },
        removed,
      );
      return;
    }
    case CARD_DEFER_KIND:
      setLife(card, record, {
        ...base,
        state: STATE_DEFERRED,
        before: beforeColumn,
        deferUntil: text2(body["until"]),
        deferCondition: text2(body["condition"]),
      });
      return;
    case CARD_EXPIRE_KIND:
      setLife(card, record, { ...base, state: STATE_EXPIRED, before: COLUMN_INBOX });
      return;
    case CARD_REOPEN_KIND:
      setLife(card, record, {
        ...base,
        state: to,
        before: null,
        closeReason: null,
        into: null,
        deferUntil: null,
        deferCondition: null,
      });
      return;
    case CARD_EDIT_KIND:
      applyEdit(card, record);
      return;
    case CARD_EVIDENCE_KIND:
      card.evidence.push({
        record: record.id,
        entries: body["evidence"],
      });
      card.effects.set(record.id, presence(record));
      return;
    case CARD_NOTE_KIND:
      card.notes.push({
        record: record.id,
        agent: record.agent,
        atMs: atMsOf(record),
        progress: text2(body["progress"]),
        remainder: text2(body["remainder"]),
        session: text2(body["session"]),
      });
      card.effects.set(record.id, presence(record));
      return;
    case CARD_CLAIM_KIND: {
      let life = null;
      if (card.life.state === COLUMN_INBOX || card.life.state === COLUMN_TODO) {
        const prior = { ...card.life };
        card.life = { ...card.life, state: claimColumn(card.life.state) };
        life = { prior, after: { ...card.life } };
      }
      card.claims.push({
        agent: record.agent,
        atMs: atMsOf(record),
        record: record.id,
        session: text2(body["session"]),
      });
      card.effects.set(record.id, presence(record, life));
      return;
    }
    case CARD_RELEASE_KIND: {
      const removed = {
        claims: card.claims.filter((claim) => claim.agent === record.agent),
        proposals: [],
      };
      exchange(ctx, card, NOTHING_TAKEN, removed);
      card.effects.set(record.id, { kind: "taken", removed, restored: NOTHING_TAKEN });
      return;
    }
    case CARD_PROPOSAL_KIND:
      ctx.proposals.push(proposalOf(record, card.id, body["proposal"], text2(body["into"])));
      card.effects.set(record.id, presence(record));
      return;
    case CARD_ACK_KIND: {
      const removed = {
        claims: [],
        proposals: ctx.proposals.ofRecord(text2(body["proposal"]) ?? ""),
      };
      exchange(ctx, card, NOTHING_TAKEN, removed);
      card.effects.set(record.id, { kind: "taken", removed, restored: NOTHING_TAKEN });
      return;
    }
    case BOARD_UNDO_KIND:
      applyUndo(ctx, card, record);
      return;
    default:
      return;
  }
}
function applyEdit(card, record) {
  const body = record.body;
  const prior = {};
  const after = {};
  for (const field of ["title", "due", "topic", "parent", "project"]) {
    if (body[field] === undefined) continue;
    prior[field] = card.fields[field];
    after[field] = field === "title" ? body[field] : text2(body[field]);
  }
  if (body["project"] !== undefined) {
    prior.projectVia = card.fields.projectVia;
    after.projectVia = text2(body["project_via"]) ?? null;
  }
  const before = {
    fields: prior,
    ...(body["parent"] !== undefined ? { attach: card.attach } : {}),
    ...(body["waiting_for"] !== undefined || body["waiting_on"] !== undefined
      ? { waiting: [card.life.waitingFor, card.life.waitingOn] }
      : {}),
  };
  card.fields = { ...card.fields, ...after };
  if (body["parent"] !== undefined) card.attach = text2(body["parent"]) === null ? null : record.id;
  if (body["waiting_for"] !== undefined || body["waiting_on"] !== undefined) {
    const life = { ...card.life };
    if (body["waiting_for"] !== undefined) life.waitingFor = text2(body["waiting_for"]);
    if (body["waiting_on"] !== undefined) life.waitingOn = text2(body["waiting_on"]);
    card.life = life;
  }
  const changed = {
    fields: after,
    ...(before.attach !== undefined ? { attach: card.attach } : {}),
    ...(before.waiting !== undefined
      ? { waiting: [card.life.waitingFor, card.life.waitingOn] }
      : {}),
  };
  card.effects.set(record.id, { kind: "fields", prior: before, after: changed });
}
function restoreEdit(card, state) {
  card.fields = { ...card.fields, ...state.fields };
  if (state.attach !== undefined) card.attach = state.attach;
  if (state.waiting !== undefined) {
    card.life = { ...card.life, waitingFor: state.waiting[0], waitingOn: state.waiting[1] };
  }
}
function applyUndo(ctx, card, record) {
  const target = record.body["target"];
  const effect = card.effects.get(target);
  if (effect.kind === "life") {
    exchange(ctx, card, effect.removed, effect.restored);
    setLife(card, record, { ...effect.prior }, effect.restored, effect.removed);
  } else if (effect.kind === "fields") {
    card.effects.set(record.id, { kind: "fields", prior: effect.after, after: effect.prior });
    restoreEdit(card, effect.prior);
  } else if (effect.kind === "taken") {
    exchange(ctx, card, effect.removed, effect.restored);
    card.effects.set(record.id, {
      kind: "taken",
      removed: effect.restored,
      restored: effect.removed,
    });
  } else {
    if (effect.prior) card.voided.delete(effect.target);
    else card.voided.add(effect.target);
    if (effect.life !== null) card.life = { ...effect.life.prior };
    card.effects.set(record.id, {
      kind: "presence",
      target: effect.target,
      prior: effect.after,
      after: effect.prior,
      life: effect.life === null ? null : { prior: effect.life.after, after: effect.life.prior },
    });
  }
  card.undid.set(record.id, target);
  for (const id of new Set([...card.undid.keys(), ...card.undid.values()])) {
    ctx.markOutcome(card.id, id, inForce(card, id) ? "applied" : "undone");
  }
}
function inForce(card, id) {
  for (const [undo, target] of card.undid) {
    if (target === id && inForce(card, undo)) return false;
  }
  return true;
}
function undoApplies(card, target) {
  if (!inForce(card, target)) return false;
  let root = target;
  let depth = 1;
  for (let next = card.undid.get(root); next !== undefined; next = card.undid.get(root)) {
    root = next;
    depth += 1;
  }
  return depth % 2 === 1 ? inForce(card, root) : !inForce(card, root);
}
function shownOnce(items) {
  const out = [];
  const held = new Set();
  for (const item of items) {
    const key = entryKey(item.entry);
    if (held.has(key)) continue;
    held.add(key);
    out.push(item);
  }
  return out;
}
var field = (value) => (value === undefined ? ["missing"] : ["is", value]);
function entryKey(entry) {
  const { session, turn, role, quote } = entry;
  const span = entry.span;
  const where =
    span === undefined
      ? ["no-span", quote]
      : span === null
        ? ["null-span", quote]
        : ["span", span.start, span.end];
  return JSON.stringify([field(session), field(turn), field(role), where]);
}
function pushApplied(card, record) {
  card.appliedAt.set(record.id, card.applied.length);
  card.applied.push(record);
}
function lastLifeNamed(card, named) {
  let last = -1;
  let found = null;
  for (const id of named) {
    const position = card.appliedAt.get(id);
    const life = card.lifeAfter.get(id);
    if (position !== undefined && life !== undefined && position > last) {
      last = position;
      found = life;
    }
  }
  return found;
}

// src/core/board/fold.ts
var ALIAS_RESOLVED_FIELDS = Object.freeze(["card", "parent", "into", "discovered_from"]);
class BoardFolder {
  topics;
  options;
  cards = new Map();
  history = new Map();
  historyFirst = new Map();
  placements = new Map();
  completions = new Map();
  proposals = new ProposalBook();
  childIndex = new ChildIndex();
  byId = new Map();
  retries = new Map();
  aliases = new Map();
  cardAliases = new Map();
  constructor(topics, options) {
    this.topics = topics;
    this.options = options;
  }
  log(key, record, outcome, reason, extra = {}) {
    if (key === record.id && record.kind === BOARD_UNDO_KIND) return;
    const entries = this.history.get(key) ?? [];
    const first = `${key}\x00${record.id}`;
    entries.push({
      record: record.id,
      kind: record.kind,
      authority: isAuthority(record.body["authority"]) ? record.body["authority"] : null,
      actor: actorOf(record.body),
      agent: record.agent,
      atMs: atMsOf(record),
      reason,
      field: extra.field ?? null,
      names: extra.names ?? [],
      outcome,
    });
    if (!this.historyFirst.has(first)) this.historyFirst.set(first, entries.at(-1));
    this.history.set(key, entries);
  }
  markOutcome(key, record, outcome) {
    const entry = this.historyFirst.get(`${key}\x00${record}`);
    if (entry !== undefined) entry.outcome = outcome;
  }
  seenLife(card, body, group) {
    return lastLifeNamed(card, new Set(seenOf(body, group) ?? [])) ?? card.life;
  }
  openChildrenFor(card, body) {
    const read = seenOf(body, GROUP_PARENT);
    const out = [];
    for (const child of this.childIndex.of(card.id).map((id) => this.cards.get(id))) {
      if (!isOpen(child.life.state)) continue;
      if (read === null || (child.attach !== null && read.includes(child.attach))) {
        out.push(shortCardId(child.id));
      }
    }
    return out;
  }
  rulesFor(card, record) {
    const body = record.body;
    const parentId = text2(body["parent"]);
    const intoId = text2(body["into"]);
    const topicId = text2(body["topic"]);
    const parent = parentId === null ? undefined : this.cards.get(parentId);
    const into = intoId === null ? undefined : this.cards.get(intoId);
    const evidence = new Map();
    for (const item of card?.evidence ?? []) {
      if (!card.voided.has(item.record)) evidence.set(item.record, item.entries);
    }
    const canonical = topicId === null ? null : this.topics.canonical(topicId);
    const target = text2(body["target"]);
    let undone;
    if (record.kind === BOARD_UNDO_KIND && target !== null && card !== null) {
      const targetRecord = this.byId.get(target);
      if (targetRecord !== undefined && card.effects.has(target) && undoApplies(card, target)) {
        let root = targetRecord;
        while (root.kind === BOARD_UNDO_KIND && card.undid.has(root.id))
          root = this.byId.get(card.undid.get(root.id));
        undone = {
          kind: root.kind,
          authority: isAuthority(targetRecord.body["authority"])
            ? targetRecord.body["authority"]
            : "human",
          body: root.body,
        };
      }
    }
    const proposalHeld =
      record.kind === CARD_ACK_KIND && card !== null
        ? this.proposals
            .ofRecord(text2(body["proposal"]) ?? "")
            .some((p) => p.card === card.id && !card.voided.has(p.record))
        : undefined;
    return {
      atMs: atMsOf(record),
      lastRecordMs: card?.updatedMs ?? null,
      ...(proposalHeld === undefined ? {} : { proposalHeld }),
      ...(this.options.inboxExpiryDays !== undefined
        ? { inboxExpiryDays: this.options.inboxExpiryDays }
        : {}),
      evidence,
      topicStatus: canonical === null ? null : (this.topics.topics.get(canonical)?.status ?? null),
      currentTopic: card?.fields.topic ?? null,
      ...(parentId === null
        ? {}
        : {
            parent:
              parent === undefined
                ? null
                : {
                    state: this.seenLife(parent, body, GROUP_PARENT).state,
                    hasParent: parent.fields.parent !== null,
                  },
          }),
      hasChildren: card === null ? false : this.childIndex.has(card.id),
      ...(record.kind === CARD_CLOSE_KIND && card !== null
        ? { openChildren: this.openChildrenFor(card, body) }
        : {}),
      ...(intoId === null ? {} : { into: into === undefined ? null : { state: into.life.state } }),
      ...(undone === undefined ? {} : { undone }),
    };
  }
  destination(card, record, from) {
    const body = record.body;
    const state = from?.state ?? "nothing";
    switch (record.kind) {
      case CARD_CREATE_KIND:
        return body["column"];
      case CARD_MOVE_KIND:
        return body["to"];
      case CARD_CLOSE_KIND:
        return body["reason"];
      case CARD_DEFER_KIND:
        return STATE_DEFERRED;
      case CARD_EXPIRE_KIND:
        return STATE_EXPIRED;
      case CARD_REOPEN_KIND:
        return from?.before ?? COLUMN_TODO;
      case CARD_CLAIM_KIND:
        return isBoardColumn(state) ? claimColumn(state) : state;
      case BOARD_UNDO_KIND:
        return priorStateOf(card?.effects.get(text2(body["target"]) ?? "")) ?? state;
      default:
        return state;
    }
  }
  resolveRefs(record) {
    let body = null;
    for (const field of ALIAS_RESOLVED_FIELDS) {
      const named = text2(record.body[field]);
      const resolved = named === null ? undefined : this.aliases.get(named);
      if (resolved === undefined) continue;
      body = { ...(body ?? record.body), [field]: resolved };
    }
    return body === null ? record : { ...record, body };
  }
  indexRetry(record, target) {
    const retry = parseRetryValue(record.body["retry"]);
    if (retry !== null && !this.retries.has(retry.key)) this.retries.set(retry.key, target);
  }
  aliasTarget(record) {
    if (record.kind !== CARD_CREATE_KIND) return null;
    const retry = parseRetryValue(record.body["retry"]);
    const held = retry === null ? undefined : this.retries.get(retry.key);
    return held === undefined ? null : (this.cards.get(held) ?? null);
  }
  answerQuiet(card) {
    this.proposals.removeOfCard(card.id, PROPOSAL_QUIET);
  }
  applyAlias(card, record) {
    const body = record.body;
    const id = body["card"];
    this.aliases.set(id, card.id);
    card.evidence.push({ record: record.id, entries: body["evidence"] });
    card.updatedMs = atMsOf(record);
    this.answerQuiet(card);
    const aliases = this.cardAliases.get(card.id) ?? [];
    aliases.push({
      id,
      identity: shortCardId(id),
      record: record.id,
      project: text2(body["project"]),
      projectVia: text2(body["project_via"]) ?? null,
      agent: record.agent,
      atMs: atMsOf(record),
    });
    this.cardAliases.set(card.id, aliases);
    this.log(card.id, record, "applied", HISTORY_ALIAS, { names: [shortCardId(id)] });
  }
  localRefusal(record, partitions) {
    if (typeof record.device !== "string" || record.device === "") return REFUSAL_NO_DEVICE;
    if ([...partitions].some((partition) => partition !== "private")) return REFUSAL_NOT_PRIVATE;
    const device = this.options.device;
    if (device !== undefined && record.device !== device) return REFUSAL_FOREIGN_DEVICE;
    return null;
  }
  apply(input, partitions) {
    const local = this.localRefusal(input, partitions);
    if (local !== null) {
      this.log(this.keyOf(input), input, "refused", local);
      return;
    }
    const actor = actorOf(input.body);
    const invalid = validateBoardRecord(input.kind, input.body, actor ?? "agent");
    if (invalid !== null) {
      this.log(this.keyOf(input), input, "refused", REFUSAL_MALFORMED, { field: invalid.field });
      return;
    }
    const record = this.resolveRefs(input);
    const body = record.body;
    const key = this.keyOf(record);
    this.byId.set(record.id, record);
    if (
      record.kind === BOARD_PLACEMENT_KIND ||
      record.kind === BOARD_RECEIPT_KIND ||
      record.kind === BOARD_DONE_KIND
    ) {
      this.applyProjected(record, actor, key);
      return;
    }
    const existing = this.cards.get(key) ?? null;
    if (record.kind !== CARD_CREATE_KIND && existing === null) {
      this.log(key, record, "refused", REFUSAL_UNKNOWN_TARGET);
      return;
    }
    const from = existing === null ? null : this.seenLife(existing, body, GROUP_LIFECYCLE);
    const to = this.destination(existing, record, from);
    const rules = this.rulesFor(existing, record);
    const verdict = permitTransition({
      from: from?.state ?? "nothing",
      to,
      actor,
      record,
      rules,
    });
    if (
      !verdict.ok &&
      !(verdict.reason === REFUSAL_LOOKS_DONE && record.kind === CARD_CLOSE_KIND)
    ) {
      const names = verdict.reason === REFUSAL_OPEN_CHILDREN ? (rules.openChildren ?? []) : [];
      this.log(key, record, "refused", verdict.reason, { names: [...names] });
      return;
    }
    if (!verdict.ok) {
      this.proposals.push(proposalOf(record, key, PROPOSAL_LOOKS_DONE, null));
      this.log(key, record, "refused", REFUSAL_LOOKS_DONE);
      return;
    }
    const joins = existing === null ? this.aliasTarget(record) : null;
    if (joins !== null) {
      this.applyAlias(joins, record);
      return;
    }
    const card = existing ?? this.createCard(record);
    if (existing !== null) {
      card.updatedMs = atMsOf(record);
      if (record.kind !== CARD_PROPOSAL_KIND && record.kind !== CARD_ACK_KIND) {
        this.answerQuiet(card);
      }
      const parent = card.fields.parent;
      applyCardRecord(this, card, record, from, to);
      this.childIndex.move(card.id, parent, card.fields.parent);
      if (record.kind === CARD_ACK_KIND) this.answerQuiet(card);
    }
    pushApplied(card, record);
    for (const group of groupOfRecord(record.kind, body)) {
      card.outcomes.set(outcomeKey(record.id, group), groupValue(card, group));
    }
    if (
      groupOfRecord(record.kind, body).includes(GROUP_LIFECYCLE) ||
      record.kind === CARD_CREATE_KIND
    ) {
      card.lifeAfter.set(record.id, { ...card.life });
    }
    const reason = text2(body["reason"]) ?? text2(body["proposal"]);
    this.log(key, record, "applied", record.kind === CARD_ACK_KIND ? null : reason);
    this.indexRetry(record, card.id);
  }
  keyOf(record) {
    let current = record;
    for (let hops = 0; current !== undefined && hops < 64; hops++) {
      const own = text2(current.body["card"]) ?? text2(current.body["identity"]);
      if (own !== null) return own;
      if (current.kind !== BOARD_UNDO_KIND) break;
      current = this.byId.get(text2(current.body["target"]) ?? "");
    }
    return record.id;
  }
  createCard(record) {
    const card = newCardScratch(record);
    this.cards.set(card.id, card);
    this.childIndex.add(card.id, card.fields.parent);
    return card;
  }
  applyProjected(record, actor, identity) {
    const body = record.body;
    const prior = this.placements.get(identity);
    const verdict = permitTransition({
      from: "projected",
      to: record.kind === BOARD_PLACEMENT_KIND ? body["column"] : "projected",
      actor,
      record,
      rules: { atMs: atMsOf(record) },
    });
    if (!verdict.ok) {
      this.log(identity, record, "refused", verdict.ok ? null : verdict.reason);
      return;
    }
    if (record.kind === BOARD_RECEIPT_KIND) {
      this.indexRetry(record, identity);
    } else if (record.kind === BOARD_DONE_KIND) {
      this.completions.set(identity, [...(this.completions.get(identity) ?? []), record]);
    } else if (record.kind === BOARD_PLACEMENT_KIND) {
      const column = body["column"];
      let claims = (prior?.claims ?? []).filter((claim) => claim.agent !== record.agent);
      if (body["claim"] === true)
        claims = [
          ...claims,
          { agent: record.agent, atMs: atMsOf(record), record: record.id, session: null },
        ];
      else if (body["claim"] === undefined) claims = prior?.claims.slice() ?? [];
      const waiting = column === COLUMN_WAITING;
      this.placements.set(identity, {
        identity,
        column,
        waitingFor: waiting ? text2(body["waiting_for"]) : null,
        waitingOn: waiting ? (text2(body["waiting_on"]) ?? null) : null,
        claims,
        record: record.id,
      });
    }
    this.log(identity, record, "applied", null);
  }
  conflictsOf(card, children) {
    const out = [];
    for (const group of FIELD_GROUPS) {
      const heads = groupHeads(card.applied, group);
      if (heads.length < 2) continue;
      const values = new Set(heads.map((id) => card.outcomes.get(outcomeKey(id, group))));
      if (values.size > 1) out.push({ card: card.id, kind: "heads", group, heads, names: [] });
    }
    if (isClosed(card.life.state)) {
      const open = children
        .filter((child) => isOpen(child.life.state))
        .map((child) => shortCardId(child.id));
      if (open.length > 0)
        out.push({ card: card.id, kind: CONFLICT_OPEN_CHILD, group: null, heads: [], names: open });
    }
    return out;
  }
  result() {
    const cards = new Map();
    const conflicts = [];
    const all = [...this.cards.values()];
    const childrenOf = groupBy(all, (c) => c.fields.parent);
    const mergedInto = groupBy(all, (c) => (c.life.state === STATE_MERGED ? c.life.into : null));
    for (const card of all) {
      const children = childrenOf.get(card.id) ?? [];
      const merged = mergedInto.get(card.id) ?? [];
      const own = this.conflictsOf(card, children);
      conflicts.push(...own);
      const evidence = shownOnce(
        [card, ...merged].flatMap((source) =>
          source.evidence
            .filter((item) => !source.voided.has(item.record))
            .flatMap((item) =>
              item.entries.map((entry) => ({ record: item.record, card: source.id, entry })),
            ),
        ),
      );
      cards.set(card.id, {
        id: card.id,
        identity: shortCardId(card.id),
        title: card.fields.title,
        project: card.fields.project,
        projectVia: card.fields.projectVia,
        topic: card.fields.topic,
        due: card.fields.due,
        waitingFor: card.life.waitingFor,
        waitingOn: card.life.waitingOn,
        parent: card.fields.parent,
        discoveredFrom: text2(card.create.body["discovered_from"]),
        origin: card.create.body["origin"],
        source: card.create.body["source"],
        debtor: card.create.body["debtor"],
        agent: card.create.agent,
        authority: card.create.body["authority"],
        createdMs: atMsOf(card.create),
        createdCounter: clockCounterOf(card.create),
        updatedMs: card.updatedMs,
        state: card.life.state,
        column: isBoardColumn(card.life.state) ? card.life.state : null,
        before: card.life.before,
        closeReason: card.life.closeReason,
        into: card.life.into,
        mergedFrom: merged.map((c) => c.id),
        deferUntil: card.life.deferUntil,
        deferCondition: card.life.deferCondition,
        evidence,
        notes: card.notes.filter((note) => !card.voided.has(note.record)),
        claims: card.claims.filter((claim) => !card.voided.has(claim.record)),
        children: children.map((c) => c.id),
        openChildren: children.filter((c) => isOpen(c.life.state)).map((c) => c.id),
        proposals: this.proposals.ofCard(card.id).filter((p) => !card.voided.has(p.record)),
        conflicts: own,
        aliases: this.cardAliases.get(card.id) ?? [],
      });
    }
    const voided = new Set(all.flatMap((card) => [...card.voided]));
    return {
      cards,
      aliases: this.aliases,
      retries: this.retries,
      placements: this.placements,
      completions: this.completions,
      proposals: this.proposals.list().filter((p) => !voided.has(p.record)),
      conflicts,
      history: this.history,
    };
  }
}
function foldBoard(placedRecords, options = {}) {
  const placed = [...placedRecords];
  const partitionsOf = new Map();
  for (const { record, partition } of placed) {
    const held = partitionsOf.get(record.id) ?? new Set();
    held.add(partition);
    partitionsOf.set(record.id, held);
  }
  const privateIds = new Set(
    placed.filter((p) => p.partition === "private").map((p) => p.record.id),
  );
  const topics = foldTopics(
    placed.map((p) => p.record),
    { privateIds },
  );
  const { records } = prepareRecords(placed.map((p) => p.record));
  const folder = new BoardFolder(topics, options);
  for (const record of records) {
    if (BOARD_RECORD_KINDS.includes(record.kind)) {
      folder.apply(record, partitionsOf.get(record.id) ?? new Set());
    }
  }
  return folder.result();
}
export { foldBoard };

/*
 * forward-core.h: what the two forwarders of the shared MCP process share,
 * o2b-forward.c (Linux and macOS) and o2b-forward-win.c (Windows).
 *
 * The limits and exit codes, the words of the switch, the hello line, the scan
 * of a JSON-RPC line, the requests in flight, the cached handshake and what
 * becomes of the lines of both directions. Nothing here opens, reads or writes
 * anything: the program that includes this file gives `to_session`, and the
 * core never asks for the time or the environment. Standard C only.
 *
 * Included once, by one program: everything is static, the state included.
 */

#ifndef O2B_FORWARD_CORE_H
#define O2B_FORWARD_CORE_H

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ---------- limits and codes ---------- */

#define PROTOCOL 2
#define LINE_MAX_BYTES (1024 * 1024)
/* The longest hello the server reads (SHARED_HELLO_MAX_BYTES in
   src/core/serving/shared/protocol.ts; a test holds the two equal). */
#define HELLO_MAX_BYTES (1024 * 1024)
/* How long a shared process may take to answer the replayed `initialize`. */
#define REPLAY_REPLY_MS 10000
/* A shared process that owes this session an answer, or room for a line, and sends nothing for
   ASK_MS is asked whether it is there; after QUIET_SPANS such spans in a row it counts as lost.
   Spans are counted, not the clock read: a machine that slept slept for both sides. */
#define ASK_MS 5000
#define QUIET_SPANS 5
/* The line that asks and the line that answers, below the JSON-RPC lines, which hold neither
   byte (ASK_LINE and THERE_LINE in src/core/serving/shared/protocol.ts). */
#define ASK_LINE "\x05\n"
#define THERE_BYTE 0x06
/* The losses of the shared process after which a session connects to it again;
   after the next one it goes on with a server of its own (reconnect). */
#define RECONNECTS 3
/* A connection that lasted this long says that the shared process works: the
   losses before it no longer count (O2B_FORWARD_STEADY_MS). */
#define STEADY_MS 600000
/* The time to reach a shared process that welcomes the session, over every try. */
#define START_MS 5000
/* The largest value O2B_FORWARD_START_MS may have. */
#define START_MOST_MS 60000
/* Two starts at once, the second when the first neither ends nor answers. */
#define STARTS 2
/* The log of the shared process begins anew above this size. */
#define LOG_MAX_BYTES (4 * 1024 * 1024)

/* Milliseconds of a clock that never goes back. */
typedef long long ms_t;

/* The exit codes of a shared process that ended before it served (a test holds them equal to
   src/cli/mcp-shared.ts): another process serves already, this machine cannot share, and its
   place did not come free. */
#define SERVED_ALREADY 0
#define CANNOT_SHARE 2
#define NO_PLACE 3

/* What a wait for a line ends with besides 0 and -1: the peer hung up first. */
#define PEER_CLOSED (-2)
/* What a replay ends with besides those: the host ended the session meanwhile. */
#define HOST_GONE (-3)
/* What a handshake ends with when the process refuses because it is ending. */
#define PEER_ENDING 2

/*
 * Variables that name one session, its agent or its secret, never the shared
 * process (SHARED_SESSION_ONLY_ENV in src/core/runtime/connection-context.ts; a test holds
 * the two lists equal): removed from the environment the shared process starts
 * with, so the first session's identity is not the process's own.
 */
static const char *const SESSION_ONLY_ENV[] = {
    "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
    "OPEN_SECOND_BRAIN_SESSION_ID",
    "CLAUDE_CODE_SESSION_ID",
    "OPEN_SECOND_BRAIN_SESSION_ROLE",
    "OPEN_SECOND_BRAIN_LANE_ID",
    "OPEN_SECOND_BRAIN_WORK_ID",
    "VAULT_AGENT_NAME",
};
#define SESSION_ONLY_COUNT (sizeof SESSION_ONLY_ENV / sizeof *SESSION_ONLY_ENV)

/* ---------- what a session reads on stderr ---------- */

#define OWN_FROM_THE_START "%s; running this session as a process of its own"
#define OWN_FROM_NOW_ON "%s; continuing with a server of this session's own"
#define USAGE_TEXT \
  "usage: o2b-forward [--print-socket] <code-root> <bun> mcp [argv...], or --surroundings"

#define WHY_NO_VERSION "cannot read the installed version"
#define WHY_PASSPHRASE "the session carries the secret store's passphrase"
#define WHY_LATE "the shared server did not start in time"
#define WHY_CANNOT_SHARE "the shared server cannot serve on this machine"
#define WHY_ENDED_TWICE "the shared server ended twice before it served"
#define WHY_NOT_STARTED "the shared server cannot be started"
#define WHY_NO_HELLO "the hello of this session cannot be written"
#define WHY_LONG_HELLO "the environment of this session is larger than the shared server reads"
#define WHY_NO_ANSWER "the shared server did not answer the hello"
#define WHY_LOST_OFTEN "the shared server was lost too often"
#define WHY_NO_REPLAY "the shared server does not answer the handshake"
#define WHY_UNREACHED "the shared server cannot be reached"
#define WHY_SILENT "the shared server no longer answers"
#define WHY_SWITCHED_OFF "the shared server is switched off"
#define WHY_APART "the rights of this session cannot be compared with those of others (%s)"
#define NOTE_OWN_ENDED "the server of this session's own ended; ending this session"
#define NOTE_OWN_NOT_STARTED \
  "the server of this session's own cannot be started; ending this session"

/* What the session reads for a request in flight at a loss. Neither text says
   that nothing was done: the lost server may have done it, or still do it. */
static const char LOST_SHARED[] =
    "the shared MCP server stopped, or stopped answering, while this request ran; the session "
    "continues on a new server. The request may have been carried out, in full or in part, or "
    "may still be: check its effect before you send it again";
static const char LOST_OWN[] =
    "the MCP server of this session stopped while this request ran, and the session ends. The "
    "request may have been carried out, in full or in part: check its effect before you send it "
    "again in a new session";

/* ---------- a growable byte buffer ---------- */

typedef struct {
  char *data;
  size_t len, cap;
} buf_t;

/* One read of either direction. */
#define READ_CHUNK_BYTES 16384

/* An emptied buffer gives back what one long line needed: the forwarder idles for hours. */
static void buf_settle(buf_t *b) {
  if (b->len > 0 || b->cap <= READ_CHUNK_BYTES) return;
  free(b->data);
  *b = (buf_t){0};
}

static int buf_add(buf_t *b, const char *s, size_t n) {
  if (b->len + n + 1 > b->cap) {
    size_t cap = b->cap ? b->cap : 4096;
    while (cap < b->len + n + 1) cap *= 2;
    char *d = realloc(b->data, cap);
    if (!d) return -1;
    b->data = d;
    b->cap = cap;
  }
  if (n > 0) memcpy(b->data + b->len, s, n);
  b->len += n;
  b->data[b->len] = 0;
  return 0;
}

static int buf_str(buf_t *b, const char *s) { return buf_add(b, s, strlen(s)); }

/* Append the `n` bytes of `s` as a JSON string literal. */
static int buf_json_n(buf_t *b, const char *s, size_t n) {
  if (buf_str(b, "\"")) return -1;
  for (size_t i = 0; i < n; i++) {
    const unsigned char c = (unsigned char)s[i];
    char esc[8];
    if (c == '"' || c == '\\') {
      esc[0] = '\\';
      esc[1] = (char)c;
      if (buf_add(b, esc, 2)) return -1;
    } else if (c < 0x20) {
      snprintf(esc, sizeof esc, "\\u%04x", c);
      if (buf_str(b, esc)) return -1;
    } else if (buf_add(b, s + i, 1)) {
      return -1;
    }
  }
  return buf_str(b, "\"");
}

static int buf_json(buf_t *b, const char *s) { return buf_json_n(b, s, strlen(s)); }

/* ---------- what a process inherits ---------- */

/*
 * What a process passes on to the ones it starts and what no process can change
 * for one of its sessions alone: a server started from one session reads and
 * writes for all of them with these. Each program fills `g_inherited` with one
 * JSON object of facts, a text or null for one that cannot be read; the hello
 * carries it, the shared process is told the same object by the forwarder that
 * starts it, and a session with another one is refused
 * (`surroundingsProblem` in src/core/serving/shared/protocol.ts).
 */
static buf_t g_inherited;
/* The first fact that could not be read, or NULL. */
static const char *g_unread;

static int fact(const char *name, const char *value) {
  if (!value && !g_unread) g_unread = name;
  return buf_str(&g_inherited, g_inherited.len ? "," : "{") || buf_json(&g_inherited, name) ||
                 buf_str(&g_inherited, ":") ||
                 (value ? buf_json(&g_inherited, value) : buf_str(&g_inherited, "null"))
             ? -1
             : 0;
}

/* The end of the hello's environment and the facts after it. */
static int hello_inherited(buf_t *b) {
  return buf_str(b, "},\"surroundings\":") || buf_add(b, g_inherited.data, g_inherited.len) ? -1
                                                                                         : 0;
}

/* ---------- the key ---------- */

#define FNV_BEGIN 0xcbf29ce484222325ULL

static uint64_t fnv_add(uint64_t h, const char *s, int nul) {
  for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
    h ^= *p;
    h *= 0x100000001b3ULL;
  }
  if (nul) h *= 0x100000001b3ULL; /* the NUL byte: h ^= 0 then multiply */
  return h;
}

/* The key of a shared process: code root, version, machine config and home folder. */
static uint64_t key_of(const char *root, const char *version, const char *config,
                       const char *home) {
  uint64_t h = fnv_add(FNV_BEGIN, root, 1);
  h = fnv_add(h, version, 1);
  h = fnv_add(h, config, 1);
  return fnv_add(h, home, 0);
}

/* The version `text`, a package.json, names, into `out`: 0, or -1. */
static int version_in(const char *text, char *out, size_t size) {
  const char *p = strstr(text, "\"version\"");
  if (!p) return -1;
  p = strchr(p + 9, '"');
  if (!p) return -1;
  const char *q = strchr(++p, '"');
  if (!q || (size_t)(q - p) >= size) return -1;
  memcpy(out, p, (size_t)(q - p));
  out[q - p] = 0;
  return 0;
}

/* The value of the last --config among the `argc` words after "mcp" (argv[0]), or NULL. */
static const char *config_word(int argc, char **argv) {
  const char *found = NULL;
  for (int i = 1; i <= argc; i++) {
    const char *w = argv[i];
    if (strcmp(w, "--config") == 0 && i + 1 <= argc) {
      found = argv[i + 1];
      i++;
    } else if (strncmp(w, "--config=", 9) == 0) {
      found = w + 9;
    }
  }
  return found && found[0] ? found : NULL;
}

/* `v` as a number of milliseconds up to `most`, else `fallback`. */
static ms_t ms_of(const char *v, long most, long fallback) {
  long ms = v ? strtol(v, NULL, 10) : 0;
  return ms > 0 && ms <= most ? ms : fallback;
}

/* ---------- the switch ---------- */

/* `*s` of length `*n` without the characters of `blank` around it. */
static void trim(const char **s, size_t *n, const char *blank) {
  while (*n > 0 && strchr(blank, **s)) {
    (*s)++;
    (*n)--;
  }
  while (*n > 0 && strchr(blank, (*s)[*n - 1])) (*n)--;
}

static char lower(char c) { return c >= 'A' && c <= 'Z' ? (char)(c - 'A' + 'a') : c; }

/* 1 for a word that says on, 0 for one that says off, -1 for any other text (`onOffWord` in
   src/core/config.ts; tests/scripts/shared-switch.test.ts holds the readers equal). */
static int on_off_word(const char *s, size_t n) {
  static const char *const words[] = {"on", "1", "true", "yes", "off", "0", "false", "no"};
  trim(&s, &n, " \t");
  for (int i = 0; i < 8; i++) {
    size_t at = 0;
    while (at < n && words[i][at] && lower(s[at]) == words[i][at]) at++;
    if (at == n && !words[i][at]) return i < 4;
  }
  return -1;
}

/*
 * What the machine config `text` says for `mcp_shared_server`, as on_off_word:
 * the last line of the key counts, read as `parseSimpleYaml`
 * (src/core/paths/config-file.ts) reads it. An editor may begin the file with
 * the mark of its encoding; one of UTF-16 cannot be read and may say off.
 */
static int setting_word(const char *text, size_t text_len) {
  static const char blank[] = " \t\r\n\v\f";
  int word = -1;
  const char *end = text + text_len;
  if (text_len >= 2 &&
      (memcmp(text, "\xFF\xFE", 2) == 0 || memcmp(text, "\xFE\xFF", 2) == 0)) {
    return 0;
  }
  if (text_len >= 3 && memcmp(text, "\xEF\xBB\xBF", 3) == 0) text += 3;
  while (text < end) {
    const char *nl = memchr(text, '\n', (size_t)(end - text));
    const char *line = text;
    const char *line_end = nl ? nl : end;
    text = nl ? nl + 1 : end;
    const char *key = line;
    const char *colon = memchr(line, ':', (size_t)(line_end - line));
    if (!colon) continue;
    size_t key_len = (size_t)(colon - line);
    trim(&key, &key_len, blank);
    if (key_len != 17 || memcmp(key, "mcp_shared_server", 17) != 0) continue;
    const char *value = colon + 1;
    size_t len = (size_t)(line_end - value);
    trim(&value, &len, blank);
    if (len >= 2 && (*value == '"' || *value == '\'') && value[len - 1] == *value) {
      value++;
      len -= 2;
    }
    word = on_off_word(value, len);
  }
  return word;
}

/* ---------- the hello ---------- */

/* The hello of a session up to its environment. The variables follow (hello_env), and then
   the end of the object, which each program writes itself. */
static int hello_begin(buf_t *b, const char *version, const char *root, int argc, char **argv,
                       const char *cwd) {
  char num[32];
  snprintf(num, sizeof num, "%d", PROTOCOL);
  int bad = buf_str(b, "{\"o2b_hello\":1,\"protocol\":") || buf_str(b, num) ||
            buf_str(b, ",\"version\":") || buf_json(b, version) || buf_str(b, ",\"root\":") ||
            buf_json(b, root) || buf_str(b, ",\"argv\":[");
  for (int i = 1; !bad && i <= argc; i++) {
    bad = (i > 1 && buf_str(b, ",")) || buf_json(b, argv[i]);
  }
  return bad || buf_str(b, "],\"cwd\":") || buf_json(b, cwd) || buf_str(b, ",\"env\":{") ? -1 : 0;
}

/* One entry `NAME=value` of the environment; one without a name is no variable. */
static int hello_env(buf_t *b, const char *entry) {
  const char *eq = strchr(entry, '=');
  if (!eq || eq == entry) return 0;
  return (b->data[b->len - 1] != '{' && buf_str(b, ",")) ||
                 buf_json_n(b, entry, (size_t)(eq - entry)) || buf_str(b, ":") ||
                 buf_json(b, eq + 1)
             ? -1
             : 0;
}

/* Whether `line` holds a whole line: it is cut out and what follows it goes to `rest`.
   1, 0 when there is none, -1 without memory. */
static int cut_line(buf_t *line, buf_t *rest) {
  char *nl = line->len ? memchr(line->data, '\n', line->len) : NULL;
  if (!nl) return 0;
  size_t keep = (size_t)(nl - line->data);
  if (buf_add(rest, nl + 1, line->len - keep - 1)) return -1;
  line->len = keep;
  line->data[keep] = 0;
  return 1;
}

/* What the reply to a hello says: 0 welcomed, 1 refused (the message in `why_buf`), or
   PEER_ENDING. */
static int read_reply(const char *line, char *why_buf, size_t why_len) {
  if (strstr(line, "\"o2b_welcome\"")) return 0;
  snprintf(why_buf, why_len, "the shared server refused this session: %.400s", line);
  return strstr(line, "\"o2b_refused\":\"draining\"") ? PEER_ENDING : 1;
}

/* ---------- a JSON-RPC line ---------- */

/*
 * The top level of one JSON-RPC line: the raw text of its "id" value (a
 * number or a closed string, as written) and of its "method" value (a closed
 * string). Nested objects, arrays and strings are skipped, so an "id" or a
 * "method" inside "params" is never taken for the message's own. -1 when the
 * line is not an object or a string in it never closes; an id that is neither
 * a closed string nor a number token is not taken.
 */
typedef struct {
  const char *id;
  size_t id_len;
  const char *method; /* the string literal, quotes included */
  size_t method_len;
} frame_t;

/* l[i] is an opening quote: the index after its closing one, or 0 when it never closes. */
static size_t skip_string(const char *l, size_t i, size_t len) {
  for (i++; i < len; i++) {
    if (l[i] == '\\') i++;
    else if (l[i] == '"') return i + 1;
  }
  return 0;
}

static int number_char(char c) {
  return (c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E';
}

static int scan_frame(const char *l, size_t len, frame_t *f) {
  f->id = NULL;
  f->id_len = 0;
  f->method = NULL;
  f->method_len = 0;
  if (memchr(l, 0, len)) return -1; /* a NUL is no JSON */
  size_t i = 0;
  while (i < len && (l[i] == ' ' || l[i] == '\t' || l[i] == '\r')) i++;
  if (i >= len || l[i] != '{') return -1;
  i++;
  int depth = 1;
  int expect_key = 1;
  const char *key = NULL;
  size_t key_len = 0;
  while (i < len && depth > 0) {
    char c = l[i];
    if (c == '"') {
      size_t end = skip_string(l, i, len);
      if (end == 0) return -1;
      if (depth == 1 && expect_key) {
        key = l + i + 1;
        key_len = end - i - 2;
      } else if (depth == 1 && key && key_len == 2 && memcmp(key, "id", 2) == 0) {
        f->id = l + i;
        f->id_len = end - i;
      } else if (depth == 1 && key && key_len == 6 && memcmp(key, "method", 6) == 0) {
        f->method = l + i;
        f->method_len = end - i;
      }
      i = end;
      continue;
    }
    if (c == '{' || c == '[') {
      depth++;
    } else if (c == '}' || c == ']') {
      depth--;
    } else if (depth == 1 && c == ':') {
      expect_key = 0;
    } else if (depth == 1 && c == ',') {
      expect_key = 1;
      key = NULL;
    } else if (depth == 1 && !expect_key && key && key_len == 2 && memcmp(key, "id", 2) == 0 &&
               number_char(c)) {
      size_t start = i;
      while (i < len && number_char(l[i])) i++;
      f->id = l + start;
      f->id_len = i - start;
      continue;
    }
    i++;
  }
  return depth == 0 ? 0 : -1;
}

/* Whether a frame's method is `name`. */
static int method_is(const frame_t *f, const char *name) {
  size_t n = strlen(name);
  return f->method && f->method_len == n + 2 && memcmp(f->method + 1, name, n) == 0;
}

/* ---------- the requests in flight ---------- */

/* Write to the host's side of the session: 0, or -1 when the host stopped reading. */
static int to_session(const char *data, size_t len);

/* The ids of requests the session sent that the server has not answered yet. */
static char **g_pending;
static size_t g_pending_len, g_pending_cap;

static void pending_add(const char *id, size_t len) {
  if (g_pending_len == g_pending_cap) {
    size_t cap = g_pending_cap ? g_pending_cap * 2 : 16;
    char **d = realloc(g_pending, cap * sizeof *d);
    if (!d) return;
    g_pending = d;
    g_pending_cap = cap;
  }
  char *copy = malloc(len + 1);
  if (!copy) return;
  memcpy(copy, id, len);
  copy[len] = 0;
  g_pending[g_pending_len++] = copy;
}

static void pending_remove(const char *id, size_t len) {
  for (size_t i = 0; i < g_pending_len; i++) {
    if (strlen(g_pending[i]) == len && memcmp(g_pending[i], id, len) == 0) {
      free(g_pending[i]);
      g_pending[i] = g_pending[--g_pending_len];
      return;
    }
  }
}

/* A line the session sent: a request (an id and a method) is in flight until answered. */
static void note_outgoing(const char *line, size_t len) {
  frame_t f;
  if (scan_frame(line, len, &f) == 0 && f.id && f.method) pending_add(f.id, f.id_len);
}

/* A line the server sent: an answer (an id, no method) ends that request. */
static void note_incoming(const char *line, size_t len) {
  frame_t f;
  if (scan_frame(line, len, &f) == 0 && f.id && !f.method) pending_remove(f.id, f.id_len);
}

/* Answer every request in flight with an error: the server that held it is gone. */
static int answer_pending(const char *message) {
  int rc = 0;
  for (size_t i = 0; i < g_pending_len; i++) {
    buf_t b = {0};
    if (buf_str(&b, "{\"jsonrpc\":\"2.0\",\"id\":") == 0 && buf_str(&b, g_pending[i]) == 0 &&
        buf_str(&b, ",\"error\":{\"code\":-32603,\"message\":") == 0 &&
        buf_json(&b, message) == 0 && buf_str(&b, "}}\n") == 0) {
      if (to_session(b.data, b.len) != 0) rc = -1;
    }
    free(b.data);
    free(g_pending[i]);
  }
  g_pending_len = 0;
  return rc;
}

/* ---------- the lines of both directions ---------- */

static buf_t g_init, g_inited; /* cached handshake lines, newline included */

/* Look at whole lines of the session as they pass, to cache the handshake. */
static buf_t g_inbuf;
static void watch_stdin(const char *data, size_t n) {
  if (g_init.len && g_inited.len) return;
  buf_add(&g_inbuf, data, n);
  char *start = g_inbuf.data;
  char *end = g_inbuf.data + g_inbuf.len;
  char *nl;
  while ((nl = memchr(start, '\n', (size_t)(end - start))) != NULL) {
    size_t len = (size_t)(nl - start) + 1;
    frame_t f;
    if (scan_frame(start, len - 1, &f) == 0) {
      if (!g_init.len && f.id && method_is(&f, "initialize")) buf_add(&g_init, start, len);
      else if (!g_inited.len && method_is(&f, "notifications/initialized"))
        buf_add(&g_inited, start, len);
    }
    start = nl + 1;
  }
  size_t left = (size_t)(end - start);
  memmove(g_inbuf.data, start, left);
  g_inbuf.len = left;
  if (g_inbuf.len > LINE_MAX_BYTES) g_inbuf.len = 0; /* a giant line is never a handshake */
  buf_settle(&g_inbuf);
}

/*
 * Set while the answer to a replayed `initialize` is awaited: from_server drops
 * that one line, which the session read when it opened.
 */
static int g_replaying;

/* Bytes of each direction since its last whole line, and whole lines no server took. */
static buf_t g_up, g_down;

/*
 * Whether a line of the server is an answer (an id, no method). The first one
 * after a replay is that of the `initialize`: every server answers it before
 * what follows, and ids are not compared, since a server may write one another
 * way than the session did.
 */
static int is_answer(const char *line, size_t len) {
  frame_t f;
  return scan_frame(line, len, &f) == 0 && f.id && !f.method;
}

/* Take what came from the server: write its whole lines to the session, noting answers. */
static int from_server(const char *data, size_t n) {
  if (buf_add(&g_down, data, n)) return -1;
  char *start = g_down.data;
  char *end = g_down.data + g_down.len;
  char *nl;
  char *done = start; /* written to the session, or dropped, up to here */
  int rc = 0;
  while ((nl = memchr(start, '\n', (size_t)(end - start))) != NULL) {
    const int there = nl - start == 1 && *start == THERE_BYTE;
    if (there || (g_replaying && is_answer(start, (size_t)(nl - start)))) {
      if (!there) g_replaying = 0;
      if (start > done) rc = to_session(done, (size_t)(start - done));
      done = nl + 1;
      if (rc != 0) break;
    } else {
      note_incoming(start, (size_t)(nl - start));
    }
    start = nl + 1;
  }
  if (rc == 0 && start > done) rc = to_session(done, (size_t)(start - done));
  size_t left = (size_t)(end - start);
  memmove(g_down.data, start, left);
  g_down.len = left;
  buf_settle(&g_down);
  return rc;
}

/*
 * The server took `sent` bytes of the whole lines in `g_up`: note their
 * requests and drop them. A line it took a part of counts as sent, so none is
 * ever sent twice; the lines it took no byte of stay for the next one.
 */
static void up_taken(size_t sent) {
  size_t start = 0;
  while (start < sent) {
    size_t len = (size_t)((char *)memchr(g_up.data + start, '\n', g_up.len - start) -
                          (g_up.data + start)) + 1;
    watch_stdin(g_up.data + start, len);
    note_outgoing(g_up.data + start, len - 1);
    start += len;
  }
  if (start == 0) return;
  memmove(g_up.data, g_up.data + start, g_up.len - start);
  g_up.len -= start;
  buf_settle(&g_up);
}

/* Count what is left in `g_up` as sent, when no other server will take it: its requests are
   in flight. */
static void note_rest(void) {
  size_t start = 0;
  while (start < g_up.len) {
    char *nl = memchr(g_up.data + start, '\n', g_up.len - start);
    size_t len = nl ? (size_t)(nl - (g_up.data + start)) : g_up.len - start;
    note_outgoing(g_up.data + start, len);
    start += len + 1;
  }
  g_up.len = 0;
}

/* ---------- a server that says nothing ---------- */

typedef struct {
  ms_t ask;  /* the length of one span */
  ms_t next; /* when the span under way ends; 0 while nothing is owed */
  int spans; /* spans that ended without a byte from the server */
  int asked; /* whether the question of this silence went out */
} quiet_t;

/* The server owes nothing, or sent something. */
static void quiet_ends(quiet_t *q) {
  q->next = 0;
  q->spans = 0;
  q->asked = 0;
}

/* The milliseconds until the span ends, one that begins now included. */
static ms_t quiet_left(quiet_t *q, ms_t now) {
  if (!q->next) q->next = now + q->ask;
  return q->next > now ? q->next - now : 0;
}

#define QUIET_WAIT 0
#define QUIET_ASK 1
#define QUIET_LOST 2

/* What the end of a wait means for the span under way. A question that could not be sent, which
   the caller tells by leaving `asked` alone, is due again after the next span. */
static int quiet_turn(quiet_t *q, ms_t now) {
  if (!q->next || now < q->next) return QUIET_WAIT;
  q->next = now + q->ask;
  q->spans++;
  if (q->spans >= QUIET_SPANS) return QUIET_LOST;
  return q->asked ? QUIET_WAIT : QUIET_ASK;
}

#endif

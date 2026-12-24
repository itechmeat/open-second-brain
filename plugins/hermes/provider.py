"""Native Hermes ``MemoryProvider`` for Open Second Brain.

The provider is a thin orchestrator: it owns a ``BrainBridge`` to the
deterministic TypeScript core and maps the Hermes memory contract onto the
existing ``brain_*`` MCP tools. No deterministic memory logic lives here.

Required surface (this module): ``name``, ``is_available``, ``initialize``,
``get_tool_schemas``, ``handle_tool_call``, ``get_config_schema``,
``save_config``. Lifecycle hooks (prefetch, sync_turn, on_pre_compress, ...)
and the optional readback hook ``get_status_config`` are added alongside.
"""

from __future__ import annotations

import atexit
import contextlib
import hashlib
import json
import logging
import os
import shutil
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping

from . import config
from ._base import MemoryProvider
from ._board_contract import BOARD_CONTRACT
from ._schemas import static_tool_schemas
from .bridge import (
    BrainBridge,
    BridgeBusyError,
    BridgeError,
    BridgeRefusedError,
    BridgeTransportError,
    BridgeUnavailableError,
    McpBrainBridge,
    _error_code,
    resolve_request_timeout,
)

# ``http_bridge`` is imported where an address is set and nowhere else: it loads
# ``ssl`` and ``http.client``, which a gateway with a local child has no use for.

logger = logging.getLogger(__name__)

# Curated, memory-relevant subset of the full MCP tool surface. Schemas still
# come from the live server's `tools/list`; only this name allowlist is kept
# locally, which keeps the agent's tool context small (the full server
# advertises 60+ tools) without risking schema drift.
MEMORY_TOOLS: tuple[str, ...] = (
    # writers
    "brain_feedback",
    "brain_apply_evidence",
    "brain_note",
    "brain_pinned_context",
    # recall / query / context
    "brain_query",
    "brain_search",
    "brain_recall_gate",
    "brain_context",
    "brain_context_pack",
    "brain_context_pack_outcome",
    # continuity
    "brain_pre_compact_extract",
    # the task board (capture works on hosts without hooks)
    "brain_board",
)

# Curated writers with an optional ``agent`` argument, which a server fills with
# its own configured name. A local child runs under the profile's name, so the
# default is right there; a shared server is told the name instead.
_AGENT_ARGUMENT_TOOLS = frozenset(
    {"brain_feedback", "brain_apply_evidence", "brain_note", "brain_board"}
)


class _ConfigField(NamedTuple):
    """One config field the setup wizard collects and this provider persists."""

    #: Key as it appears in the Open Second Brain config file.
    key: str
    #: Wizard-facing explanation of what the field controls.
    description: str
    #: Whether the provider is unusable without it.
    required: bool
    #: How the value is resolved once written, used to verify the write took.
    resolve: Callable[[], str | None]
    #: Written value -> the effective value it should resolve to.
    normalize: Callable[[str], str]


# The config surface, once. `get_config_schema()` and the write loop used to be
# the same three keys written out twice, so a fourth field could half-land: the
# wizard would collect it and the writer would drop it (or the reverse) with
# nothing failing. Both are derived from this tuple, in the order the wizard
# shows them.
_CONFIG_FIELDS: tuple[_ConfigField, ...] = (
    _ConfigField(
        key="vault",
        description=(
            "Path to the Obsidian vault; memory lives in its Brain/ subtree, or in "
            "the brain store once this machine is switched to it."
        ),
        required=True,
        resolve=config.resolve_vault,
        normalize=config.expand_tilde,
    ),
    _ConfigField(
        key="agent_name",
        description="Agent identity recorded on every Brain write.",
        required=False,
        resolve=config.resolve_agent_name,
        normalize=lambda value: value,
    ),
    _ConfigField(
        key="timezone",
        description="IANA timezone for daily and scheduled Brain operations.",
        required=False,
        resolve=config.resolve_timezone,
        normalize=lambda value: value,
    ),
)

_CONFIG_KEYS: tuple[str, ...] = tuple(field.key for field in _CONFIG_FIELDS)


def _resolved_config_values() -> dict[str, str]:
    """Every config field's effective value, keyed as the wizard names it.

    This provider stores its config in the canonical Open Second Brain file
    (see :meth:`OpenSecondBrainMemoryProvider.save_config`), which is outside
    ``hermes_home``. The host cannot read that file: it looks for provider
    state in ``$HERMES_HOME/<name>.json``, ``$HERMES_HOME/<name>/config.json``
    and the ``memory.<name>`` block of its own config, finds nothing for this
    provider, and concludes the provider is unconfigured - permanently, since
    a save writes the native file the host still cannot read. The dashboard
    then refuses its own save with "not ready (needs config)".

    The host's documented way for a provider to report a value it holds is the
    schema field's ``default``, so this is what the two readback hooks -
    :meth:`OpenSecondBrainMemoryProvider.get_config_schema` and
    :meth:`OpenSecondBrainMemoryProvider.get_status_config` - report. No copy
    of the config is written anywhere: one store stays the truth, and the host
    is told what is in it rather than being asked to find it.

    The EFFECTIVE value is reported, not the config file's line, because that
    is what readiness means here - ``o2b mcp`` runs against the same
    resolution chain, so a vault supplied by ``VAULT_DIR`` or a project
    pointer is a configured provider.

    A field whose config cannot be read contributes nothing: it renders as
    unset, and the unreadable file is named by :meth:`is_available`, which
    refuses instead of reporting the provider as merely unconfigured.
    """
    resolved: dict[str, str] = {}
    for field in _CONFIG_FIELDS:
        try:
            value = field.resolve()
        except config.ConfigReadError:
            continue
        if value:
            resolved[field.key] = value
    return resolved


# Durable per-session transcript written under ``hermes_home``.
SESSION_TRANSCRIPT_FILENAME = "session-transcript.jsonl"

# Token budget for the recall slice fetched on each prefetch. Enforced
# SERVER-side by `brain_context_pack`, which estimates tokens against the
# bodies it emits; the provider never re-spends it as a character budget,
# because the four-bytes-per-token heuristic that would take is wrong by two
# to four times on vaults in non-Latin scripts.
_PREFETCH_MAX_TOKENS = 1024
_PREFETCH_RECEIPT_HOST = "hermes"
# How `brain_context_pack` reads the turn: order the curated candidates by
# relevance rather than filtering them, so a natural-language turn spends the
# budget on what matters instead of substring-missing every page.
_PREFETCH_QUERY_MODE = "ranked"
# The ranked query limit counts Unicode codepoints; the gate counts UTF-16
# code units. At most 2,000 codepoints also fit the gate's 4,000-unit limit.
_PREFETCH_QUERY_MAX = 2000
_PREFETCH_QUERY_OMISSION = "\n...\n"


def _bounded_prefetch_query(query: str) -> str:
    """Keep both the opening context and the final question within the caps.

    A non-string, or a turn that is blank after trimming, travels unchanged,
    so the bridge refuses it as before; bounding a blank turn would leave
    only the omission marker, a non-blank query with nothing to recall on.
    """
    if not isinstance(query, str) or not query.strip() or len(query) <= _PREFETCH_QUERY_MAX:
        return query
    retained = _PREFETCH_QUERY_MAX - len(_PREFETCH_QUERY_OMISSION)
    head = retained // 2
    tail = retained - head
    return query[:head] + _PREFETCH_QUERY_OMISSION + query[-tail:]

# The longest that all calls to a shared server take together when a session
# closes, and before a compaction. Within it a server that is there answers; a
# host that waits cannot wait out the request deadline of each call.
_FLUSH_SECONDS = 30.0
# Less than this left, and no further batch is started: the limit would cut it
# off, and nobody would know whether it was stored. Measured: one second a batch.
_BATCH_SECONDS = 5.0
# Turns a shared server has not confirmed are kept for the next flush up to this
# many characters; beyond it the oldest go.
_KEPT_TURNS_CHARS = 8 * 1024 * 1024
# How much of one capture the core reads, in UTF-16 units (``DEFAULT_MAX_CHARS``
# in ``src/core/delivery/pre-compact-extract.ts``). It could be asked to read
# more, but every labelled line costs it time in which it answers nobody else.
_CAPTURE_UNITS = 40_000
# The codes of refusals that come before any work and may pass: a frozen brain,
# a running migration, a server that waits for its restart, files it cannot
# read at the moment.
_PASSING_REFUSALS = frozenset(
    {
        "vault_frozen",
        "migration_in_progress",
        "server_outdated",
        "config_unreadable",
        "vault_unreadable",
    }
)
# Our own code for a capture that reports errors and not one record: nothing of
# it was stored either.
_NOTHING_STORED = "nothing_stored"
# How much of what a tool reports as failed the log shows.
_REASON_CHARS = 300

# One buffered turn: what the user said, the answer, the session it belongs to.
_Turn = tuple[str, str, str]


def _turn_text(turn: _Turn) -> str:
    return f"User: {turn[0]}\nAssistant: {turn[1]}"


def _utf16_units(text: str) -> int:
    """The length the core sees, where a character outside the BMP counts twice."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def _first_units(text: str) -> str:
    """As much of ``text`` as the core reads, without half a character at the end."""
    units = text.encode("utf-16-le", "surrogatepass")[: 2 * _CAPTURE_UNITS]
    return units.decode("utf-16-le", "ignore")


# A provider instance is created per AIAgent, but the MCP server is a gateway
# resource rather than a session resource. Keep one bridge per effective server
# configuration in this Python process. Cache eviction deliberately calls
# AIAgent.release_clients() without shutting down memory providers, so
# constructing one Bun child per provider leaks a child for every new session.
# The trailing tuple is the identity the child runs under on a multiplexed
# gateway (agent name, timezone, config path, request deadline); it is empty
# without multiplexing, where those are constant for the whole process.
_SharedBridgeKey = tuple[str | None, str | None, tuple[str, ...], str | None, tuple[Any, ...]]
# A shared server is keyed by its address, a digest of the credential and the
# deadline: profiles that present different credentials write under different
# names, so they must not share one bridge.
_RemoteBridgeKey = tuple[str, str, bool, float | None]
_SHARED_BRIDGES: dict[_SharedBridgeKey | _RemoteBridgeKey, BrainBridge] = {}
_SHARED_BRIDGES_LOCK = threading.RLock()


def _shared_bridge_key(
    vault: str | None,
    repo_root: str | None,
    command: tuple[str, ...],
    env: Mapping[str, str] | None = None,
    identity: tuple[Any, ...] = (),
) -> _SharedBridgeKey:
    """Identity of a bridge: what it runs, where, and the ``PATH`` it runs with.

    ``PATH`` is the only part of the overlay this provider ever rewrites, and
    two children launched with different search paths are different servers -
    sharing one bridge between them would hand the second caller a child that
    resolved its runtime somewhere else.

    ``identity`` carries what a multiplexed gateway's profiles may differ in
    besides the vault: two profiles sharing a vault under different agent
    names must not share one child, or one of them writes as the other.
    """
    return (
        vault,
        repo_root,
        tuple(command),
        None if env is None else env.get("PATH"),
        tuple(identity),
    )


def _get_shared_bridge(
    *,
    vault: str | None,
    repo_root: str | None,
    command: tuple[str, ...],
    env: Mapping[str, str] | None = None,
    identity: tuple[Any, ...] = (),
    timeout: float | None = None,
) -> BrainBridge:
    """Return the one bridge for this gateway/configuration key.

    ``timeout`` is passed to the bridge only when given (a multiplexed
    gateway); otherwise the bridge reads its deadline at start, as before.
    """
    key = _shared_bridge_key(vault, repo_root, command, env, identity)
    with _SHARED_BRIDGES_LOCK:
        bridge = _SHARED_BRIDGES.get(key)
        if bridge is None:
            extra: dict[str, Any] = {} if timeout is None else {"timeout": timeout}
            bridge = McpBrainBridge(
                vault=vault,
                repo_root=repo_root,
                command=command,
                env=env,
                **extra,
            )
            _SHARED_BRIDGES[key] = bridge
        return bridge


def _get_remote_bridge(
    server: config.RemoteServer, timeout: float | None = None
) -> BrainBridge:
    """Return the one bridge to this server under this credential."""
    from .http_bridge import HttpBrainBridge

    credential = (server.api_key or "").encode("utf-8", "surrogatepass")
    digest = hashlib.sha256(credential).hexdigest()
    key = (server.url, digest, server.allow_insecure_http, timeout)
    with _SHARED_BRIDGES_LOCK:
        bridge = _SHARED_BRIDGES.get(key)
        if bridge is None:
            bridge = HttpBrainBridge(**server._asdict(), timeout=timeout)
            _SHARED_BRIDGES[key] = bridge
        return bridge


def _shutdown_shared_bridges() -> None:
    """Stop all gateway-owned bridges during normal interpreter shutdown."""
    with _SHARED_BRIDGES_LOCK:
        bridges = list(_SHARED_BRIDGES.values())
        _SHARED_BRIDGES.clear()
    for bridge in bridges:
        try:
            bridge.stop()
        except Exception:  # noqa: BLE001 - shutdown is best-effort
            pass


_scope_degrade_warned = False
_scope_degrade_lock = threading.Lock()


def _warn_scope_degrade_once() -> None:
    """One WARNING per process when ``prefetch`` runs with no profile scope."""
    global _scope_degrade_warned
    with _scope_degrade_lock:
        if _scope_degrade_warned:
            return
        _scope_degrade_warned = True
    logger.warning(
        "%s: no profile scope bound for this turn; the vault reminder is omitted",
        OpenSecondBrainMemoryProvider.PROVIDER_NAME,
    )


def _reset_scope_degrade_warning_for_tests() -> None:
    """Test-only: allow the prefetch degrade warning to fire again."""
    global _scope_degrade_warned
    with _scope_degrade_lock:
        _scope_degrade_warned = False


def _reset_shared_bridges_for_tests() -> None:
    """Clear the process registry without exposing it as provider API."""
    _shutdown_shared_bridges()


atexit.register(_shutdown_shared_bridges)


def _fallback_exe_dirs() -> tuple[Path, ...]:
    """Directories scanned for an executable when a tiny inherited ``PATH``
    hides it from ``shutil.which``. Computed per call so it tracks the current
    ``$HOME`` (and stays patchable in tests)."""
    home = Path.home()
    return (
        home / ".local" / "bin",
        home / ".bun" / "bin",
        home / ".hermes" / "node" / "bin",
        Path("/opt/homebrew/bin"),
        Path("/usr/local/bin"),
        Path("/usr/bin"),
        Path("/bin"),
    )


def _path_with_dir_prepended(
    directory: str, base: Mapping[str, str] | None = None
) -> dict[str, str]:
    """Copy of ``base`` (default ``os.environ``) with ``directory`` first on ``PATH``."""
    env = dict(os.environ if base is None else base)
    current = env.get("PATH", "")
    env["PATH"] = f"{directory}{os.pathsep}{current}" if current else directory
    return env


def _bun_start_flags(root: Path) -> tuple[str, ...]:
    """The flags a direct ``bun run`` of the checkout at ``root`` carries.

    Bun reads ``.env*``, ``bunfig.toml``, ``tsconfig.json`` and ``.npmrc``
    from the folder it starts in, here the gateway's, before the server runs.
    An empty file stands in for each, as in ``scripts/_bun-precheck.sh``.
    """
    none = str(root / "scripts" / "_empty-settings") if os.name == "nt" else "/dev/null"
    return (
        "--no-install",
        f"--config={none}",
        f"--env-file={none}",
        f"--tsconfig-override={none}",
    )


def _find_executable(name: str, search_dirs: Iterable[Path] | None = None) -> str | None:
    """Resolve ``name`` to an absolute executable path.

    ``shutil.which`` (which honours ``PATH``) wins when it can see the binary.
    Hermes can start the provider from a process with a minimal inherited
    ``PATH``; then ``which`` returns nothing even though the executable exists
    in a user-local bin, so fall back to scanning a curated directory set.

    On Windows the scan appends ``PATHEXT`` suffixes (``.EXE``/``.CMD``/...) to
    a bare name and does not gate on the POSIX execute bit, which has no meaning
    there; on POSIX it matches the exact name and requires ``X_OK``.
    """
    found = _which_not_in_cwd(name)
    if found:
        return found
    dirs = tuple(search_dirs) if search_dirs is not None else _fallback_exe_dirs()
    return _scan_dirs(name, dirs)


def _which_not_in_cwd(name: str) -> str | None:
    """``shutil.which``, minus the Windows current-directory lookup.

    On Windows ``shutil.which`` looks in the current directory before
    ``PATH`` (Python 3.12+ skips that only when
    ``NoDefaultCurrentDirectoryInExePath`` is set), the same order cmd.exe
    uses. Hermes runs in whatever project it was opened in, so a ``bun.cmd``
    or ``o2b.cmd`` committed to that project would be the one started. A
    hit in the current directory is therefore discarded, unless that
    directory is itself on ``PATH``, and ``PATH`` is scanned instead.
    """
    found = shutil.which(name)
    if not found or os.name != "nt":
        return found
    cwd = os.path.normcase(os.path.abspath(os.getcwd()))
    if os.path.normcase(os.path.dirname(os.path.abspath(found))) != cwd:
        return found
    path_dirs = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p and os.path.isabs(p)]
    if any(os.path.normcase(os.path.abspath(p)) == cwd for p in path_dirs):
        return found
    return _scan_dirs(name, path_dirs)


def _scan_dirs(name: str, dirs: Iterable[Path | str]) -> str | None:
    """The first ``name`` (with ``PATHEXT`` suffixes on Windows) in ``dirs``.

    ``os.path`` rather than ``pathlib``, so the scan does not depend on which
    ``Path`` flavour the platform instantiates."""
    if os.name == "nt" and not os.path.splitext(name)[1]:
        exts = [e for e in os.environ.get("PATHEXT", ".COM;.EXE;.BAT;.CMD").split(os.pathsep) if e]
        candidate_names = [name + ext for ext in exts]
    else:
        candidate_names = [name]
    for directory in dirs:
        for candidate_name in candidate_names:
            candidate = os.path.join(str(directory), candidate_name)
            if not os.path.isfile(candidate):
                continue
            if os.name == "nt" or os.access(candidate, os.X_OK):
                return candidate
    return None


class OpenSecondBrainMemoryProvider(MemoryProvider):
    """Open Second Brain as a first-class Hermes memory provider."""

    PROVIDER_NAME = config.PLUGIN_NAME

    def __init__(self, bridge: BrainBridge | None = None) -> None:
        self._bridge_override = bridge
        self._bridge: BrainBridge | None = None
        self._bridge_shared = False
        self._bridge_start_error: Exception | None = None
        # The agent name writes on a shared server carry; None with a local
        # child, which has the name already, or when none is configured.
        self._remote_agent: str | None = None
        # Whether the bridge is one to a shared server, and whom buffered turns
        # were captured for: bridge, agent name, Hermes home. Both outlive
        # ``shutdown``.
        self._remote = False
        self._turns_owner: tuple[BrainBridge | None, str | None, str] | None = None
        # What is left of the limit of a closing, and when its last step ended;
        # see _closing_step.
        self._closing: tuple[float, float] | None = None
        self._hermes_home: str | None = None
        self._session_id: str = ""
        self._buffer: list[_Turn] = []
        # Set when a busy bridge kept the turns of an interrupted close, so
        # the flush that finally sends them still reports the interruption.
        self._kept_interrupted = False
        self._lock = threading.Lock()
        self._sync_threads: list[threading.Thread] = []
        self._queued_query: str = ""


    # -- required surface ----------------------------------------------------

    @property
    def name(self) -> str:
        return self.PROVIDER_NAME

    def is_available(self) -> bool:
        """Activation eligibility without network calls: a vault is configured,
        or a shared server that holds one is.

        A present-but-unreadable config is NOT answered here. The host renders
        this boolean as a setup badge, and ``False`` on that badge means "you
        have not configured this yet" - which is the exact false statement
        GitHub #130 reported, and the reason a permissions fault on the config
        file was indistinguishable from a plugin nobody had set up. There is no
        third value in the host contract, so the only honest response to "I
        cannot tell" is to refuse: :class:`config.ConfigReadError` is logged
        with the file it names and re-raised, which reaches the gateway log
        carrying its own remedy instead of vanishing into a wrong badge.
        """
        try:
            return config.remote_server() is not None or config.resolve_vault() is not None
        except config.ConfigReadError as exc:
            logger.error("%s: cannot determine availability: %s", self.PROVIDER_NAME, exc)
            raise

    def initialize(self, session_id: str, **kwargs: Any) -> None:
        """Start the bridge to the TS core.

        Fail-soft about the BRIDGE - a gateway boot must survive an ``o2b mcp``
        that will not start - but not silent about it: the failure is logged
        with a traceback and remembered, so a later tool call names it instead
        of returning ``None`` forever with nothing anywhere saying why.

        A configuration the resolver cannot read is a different matter and
        propagates, for the reason :meth:`is_available` gives.

        Turns a busy bridge kept at the last flush belong to the session that
        is closing, so they are sent under its id before the new one takes
        over. A bridge that is busy at start is not a start failure: see the
        ``BridgeBusyError`` branch below.
        """
        if self._bridge is not None:
            with self._closing_step() as until:
                if self._remote:
                    self._drain_captures(until)
                if self._buffer:
                    self._flush_buffer(until=until)
        self._closing = None
        self._session_id = session_id or ""
        self._hermes_home = kwargs.get("hermes_home")
        self._bridge_start_error = None
        old_bridge = self._bridge
        old_bridge_shared = self._bridge_shared
        self._bridge = None
        self._bridge_shared = False
        self._remote_agent = None
        if old_bridge is not None and not old_bridge_shared:
            # Re-initialization (a new session on a reused instance) must not
            # leak an injected/test bridge's subprocess. Gateway bridges are
            # shared and intentionally remain alive for the gateway lifetime.
            try:
                old_bridge.stop()
            except Exception:  # noqa: BLE001 - a stale child must not block re-init
                logger.warning(
                    "%s: could not stop the previous bridge", self.PROVIDER_NAME, exc_info=True
                )
        remote = None if self._bridge_override is not None else config.remote_server()
        if self._bridge_override is not None:
            self._bridge = self._bridge_override
        elif remote is not None:
            # The server holds the vault, so none is resolved here and no
            # runtime is looked for. An address that cannot be used is a start
            # failure below, never a reason to start a local child instead.
            timeout = None
            if config.is_multiplexed():
                deadline = resolve_request_timeout()
                timeout = 0.0 if deadline is None else deadline
            agent = config.resolve_agent_name()
            self._remote_agent = None if agent == config.DEFAULT_AGENT else agent
            self._bridge = _get_remote_bridge(remote, timeout)
            self._bridge_shared = True
        else:
            vault = config.resolve_vault()
            repo_root = self._repo_root()
            command = self._resolve_command()
            env = self._resolve_env()
            if config.is_multiplexed():
                # Resolved here, once, where Hermes has bound this profile's
                # scope: the child and every restart of it must not consult
                # the gateway's environment, which is the launch profile's.
                env, identity, timeout = self._scoped_child(env)
                self._bridge = _get_shared_bridge(
                    vault=vault,
                    repo_root=repo_root,
                    command=command,
                    env=env,
                    identity=identity,
                    timeout=timeout,
                )
            else:
                self._bridge = _get_shared_bridge(
                    vault=vault,
                    repo_root=repo_root,
                    command=command,
                    env=env,
                )
            self._bridge_shared = True
        self._release_foreign_turns(remote is not None)
        try:
            assert self._bridge is not None
            self._bridge.start()
            if remote is not None:
                self._warn_missing_tools(self._bridge.list_tools())
        except BridgeUnavailableError as exc:
            # A shared server comes and goes without this gateway. Recording
            # this as a start failure would refuse every memory tool call of
            # the session, also once the server is back.
            logger.warning(
                "%s: no memory until the shared server answers; the session tries it again: %s",
                self.PROVIDER_NAME,
                exc,
            )
        except BridgeBusyError:
            # Another session held the bridge while its child was starting.
            # That says nothing about whether the child can start, and a
            # recorded start failure would refuse every memory tool call of
            # this session; the first call starts the child instead.
            logger.warning(
                "%s: the bridge was busy at session start; the first memory call starts it",
                self.PROVIDER_NAME,
            )
        except Exception as exc:  # noqa: BLE001 - boot survives; the failure is recorded
            self._bridge_start_error = exc
            logger.error(
                "%s: bridge to the Open Second Brain core failed to start; "
                "memory tool calls will be refused until it does",
                self.PROVIDER_NAME,
                exc_info=True,
            )

    def _release_foreign_turns(self, remote: bool) -> None:
        """Drop turns captured for another bridge or another profile when a
        shared server is involved.

        A provider instance can be initialized again for another profile. Turns
        still unsent then belong to the memory of the profile before. Two
        profiles with one address and one key share a bridge, so the agent name
        and the Hermes home tell them apart.
        """
        owner = (self._bridge, self._remote_agent, str(self._hermes_home or ""))
        moved = self._turns_owner is not None and self._turns_owner != owner
        if moved and (remote or self._remote):
            self._drain_captures()
            with self._lock:
                dropped = len(self._buffer)
                self._buffer.clear()
                self._kept_interrupted = False
            if dropped:
                logger.warning(
                    "%s: %s captured for another server or profile and never sent; dropped, "
                    "since this session writes elsewhere",
                    self.PROVIDER_NAME,
                    "1 turn was" if dropped == 1 else f"{dropped} turns were",
                )
        self._turns_owner = owner
        self._remote = remote

    def _warn_missing_tools(self, tools: list[dict[str, Any]]) -> None:
        """Name the curated tools a shared server does not offer."""
        offered = {tool.get("name") for tool in tools}
        missing = [name for name in MEMORY_TOOLS if name not in offered]
        if missing:
            logger.warning(
                "%s: the shared server does not offer %s; start it without a narrowed "
                "tool scope and with a release that matches this plugin",
                self.PROVIDER_NAME,
                ", ".join(missing),
            )

    @staticmethod
    def _repo_root() -> str | None:
        """Plugin checkout root that ships ``skills/`` (provider lives at
        ``<root>/plugins/hermes/provider.py``). Passed as ``--repo`` so the TS
        core's ``repoRoot`` resolves and in-repo skills become discoverable;
        without it ``skill_auto_attach`` returns an empty list."""
        root = Path(__file__).resolve().parents[2]
        return str(root) if (root / "skills").is_dir() else None

    @staticmethod
    def _scoped_child(
        base: Mapping[str, str] | None,
    ) -> tuple[dict[str, str], tuple[Any, ...], float]:
        """Child environment, bridge identity and deadline for this profile.

        Multiplexed gateways only. The child inherits the gateway's
        environment, and the TypeScript core reads the agent name, timezone
        and config path from it - so every profile-scoped name is removed and
        the scope's own non-empty values are set in its place; a name the
        scope leaves unset is resolved by the child from the config file, as
        the plugin resolves it. The config directories
        (:data:`config.SCOPE_FIRST_ENV`) are overridden only when the scope
        sets them, so the child looks for the same config file the plugin
        resolved. The deadline is fixed here (``0.0`` when
        disabled) so a restart never reads the scope from a thread that has
        none.

        :raises config.ProfileScopeError: when no profile scope is bound.
        """
        env = dict(os.environ if base is None else base)
        for name in config.PROFILE_SCOPED_ENV:
            env.pop(name, None)
        for name in config.PROFILE_SCOPED_ENV:
            value = config.env_setting(name)
            if value:
                env[name] = value
        for name in config.SCOPE_FIRST_ENV:
            value = config.scope_first_setting(name)
            if value:
                env[name] = value
        deadline = resolve_request_timeout()
        timeout = 0.0 if deadline is None else deadline
        identity = (
            config.resolve_agent_name(),
            config.resolve_timezone(),
            str(config.config_path()),
            timeout,
            # The core derives its config, data and state directories from
            # these, so two profiles that differ only here need two children.
            *(env.get(name) for name in config.SCOPE_FIRST_ENV),
        )
        return env, identity, timeout

    @staticmethod
    def _resolve_env() -> dict[str, str] | None:
        """Environment for the MCP child, or ``None`` to inherit this process's.

        Resolving an absolute ``o2b`` is only half the job: the wrapper is a
        bash script that runs ``command -v bun`` against its own ``PATH``, and
        a Hermes gateway can hand the provider a ``PATH`` with no Bun on it -
        so the wrapper exits 127 and the handshake dies at EOF. When Bun was
        found only by the fallback scan, put its directory on the child's
        ``PATH`` so every branch of :meth:`_resolve_command` launches into an
        environment where Bun resolves.

        ``None`` when ``PATH`` already resolves Bun (nothing to add) or when no
        Bun exists to point at, which keeps the common case inheriting exactly
        what it inherits today.
        """
        if _which_not_in_cwd("bun"):
            return None
        bun = _find_executable("bun")
        if not bun:
            return None
        return _path_with_dir_prepended(str(Path(bun).parent))

    @classmethod
    def _resolve_command(cls) -> tuple[str, ...]:
        """Determine the right argv prefix for the ``o2b mcp`` subprocess.

        Hermes memory providers can run with a tiny inherited ``PATH``, so
        resolve absolute executable paths via :func:`_find_executable` (which
        scans user-local and system bins when ``PATH`` hides the binary) before
        falling back to a bare command name.

        On Windows the ``scripts/o2b`` bash wrapper is not directly executable
        by ``subprocess.Popen``, so the o2b branch is POSIX-only; the
        cross-platform path is the repo-local TypeScript entry point via
        ``bun run``.
        """
        # The o2b wrapper is preferred - it also sources the macOS sqlite-vec
        # shim, which the bare entry point does not - but it is a bash script
        # whose first act is to check its own PATH for Bun. Preferring it when
        # no Bun exists anywhere buys a command that can only exit 127, so the
        # branch is gated on a Bun the child will be able to see: found here,
        # and put on the child's PATH by :meth:`_resolve_env`.
        bun = _find_executable("bun")
        if os.name != "nt" and bun:
            o2b = _find_executable("o2b")
            if o2b:
                return (o2b, "mcp")

        # Resolve via repo-local TypeScript entry point + bun.
        root = cls._repo_root()
        if root and bun:
            # The entry that installs the packages of a checkout without them
            # before it runs the command line, as the o2b launcher does: Bun
            # fetches none on its own under these flags.
            entry = Path(root) / "src" / "cli" / "deps-bootstrap.ts"
            if entry.is_file():
                return (bun, "run", *_bun_start_flags(Path(root)), str(entry), "mcp")

        # Last resort: hope o2b is reachable (e.g. npm global install on
        # Windows created an o2b.cmd shim, or the user's shell can run it).
        # On Windows resolve it to an absolute path first: CreateProcess only
        # appends ``.exe`` to a bare name, so ``Popen(["o2b", ...])`` cannot
        # start an ``o2b.cmd`` launcher even when it is on PATH.
        if os.name == "nt":
            o2b = _find_executable("o2b")
            if o2b:
                return (o2b, "mcp")
        return ("o2b", "mcp")

    def get_tool_schemas(self) -> list[dict[str, Any]]:
        """Return the memory-relevant subset of the server's advertised tools.

        Hermes builds its tool routing table from this method at provider
        registration time, BEFORE ``initialize()`` starts the bridge. The
        vendored static schemas cover that window (and a failed live listing),
        so the provider never registers with zero tools; once the bridge is
        up, live schemas from ``tools/list`` win.
        """
        if self._bridge is None:
            return static_tool_schemas()
        try:
            tools = self._bridge.list_tools()
        except Exception:  # noqa: BLE001 - static fallback rather than a crash
            # The fallback is right (Hermes needs a tool table now, and the
            # vendored schemas are generated from the live ones), but it looks
            # identical to a healthy listing. Say so, or a dead bridge hides
            # behind a plausible tool list for the life of the gateway.
            logger.warning(
                "%s: live tools/list failed; serving vendored static schemas instead",
                self.PROVIDER_NAME,
                exc_info=True,
            )
            return static_tool_schemas()
        filtered = []
        for t in tools:
            if t.get("name") not in MEMORY_TOOLS:
                continue
            # MCP uses "inputSchema"; Hermes adapters expect "parameters"
            if "inputSchema" in t and "parameters" not in t:
                t = dict(t)
                t["parameters"] = t.pop("inputSchema")
            filtered.append(t)
        return filtered

    def handle_tool_call(self, tool_name: str, args: dict[str, Any], **_kwargs: Any) -> str:
        """Forward an agent tool invocation to the TS core over the bridge.

        Hermes feeds the return value back to the model as tool-message
        content, and the chat-completions contract requires that content to
        be a string. The bridge yields the MCP ``tools/call`` result dict, so
        it is serialized here. Lenient providers (Anthropic) tolerate a raw
        dict, which is why this leaked undetected; strict ones (DeepSeek)
        reject it with HTTP 400. Coercing at this boundary - not in the
        caller - is what makes the provider portable across both.
        """
        if self._bridge is None:
            raise BridgeError("memory provider not initialized")
        if self._bridge_start_error is not None:
            raise BridgeError(
                "memory bridge failed to start: "
                f"{type(self._bridge_start_error).__name__}: {self._bridge_start_error}"
            )
        if tool_name not in MEMORY_TOOLS:
            # Enforce the curated surface at execution time, not just discovery.
            raise BridgeError(f"unsupported memory tool: {tool_name}")
        forward_args = dict(args or {})
        # Correlation defaults for the outcome POST only. `host` and
        # `session_id` are also READ filters on list/summary, so supplying
        # them there would narrow an agent's query to this host's rows
        # without ever telling it - the "narrowed without saying so" failure
        # the architecture notes call out by name.
        if tool_name == "brain_context_pack_outcome" and forward_args.get("operation") == "post":
            forward_args.setdefault("host", _PREFETCH_RECEIPT_HOST)
            if self._session_id:
                forward_args.setdefault("session_id", self._session_id)
        if self._remote_agent is not None and tool_name in _AGENT_ARGUMENT_TOOLS:
            if not forward_args.get("agent"):
                forward_args["agent"] = self._remote_agent
        return self._as_tool_content(self._bridge.call_tool(tool_name, forward_args))

    def get_config_schema(self) -> list[dict[str, Any]]:
        """The wizard's field list, derived from :data:`_CONFIG_FIELDS`.

        Each field carries the value this provider currently resolves as its
        ``default``, which is how a host that cannot read the native store
        learns the provider is configured; :func:`_resolved_config_values`
        explains what that closes. The wizard and the dashboard both render a
        default as the field's current value, so a re-run pre-fills what is in
        force rather than asking for it again.
        """
        current = _resolved_config_values()
        # A shared server holds the vault, so none has to be named here.
        remote = self._remote_server_or_none() is not None
        return [
            {
                "key": field.key,
                "description": field.description,
                "required": field.required and not remote,
                "default": current.get(field.key, ""),
            }
            for field in _CONFIG_FIELDS
        ]

    def get_status_config(self, provider_config: dict[str, Any]) -> dict[str, Any]:
        """What ``hermes memory status`` prints under ``<name> config:``.

        The host passes its own ``memory.<name>`` block, which is empty for
        this provider by design - nothing writes it, and duplicating the vault
        path there is exactly what step 4 of ``install/hermes.md`` promises not
        to do. Reporting it verbatim printed an empty block for a provider that
        was fully configured, so the resolved values are reported instead,
        alongside the file they come from: the confusion this closes is an
        operator looking for provider state in the Hermes config.
        """
        del provider_config  # the host's own store holds nothing for us
        status: dict[str, Any] = dict(_resolved_config_values())
        remote = self._remote_server_or_none()
        if remote is not None:
            # The vault configured here is not the one memory goes to.
            status.pop("vault", None)
            from .http_bridge import describe_url

            status["server"] = describe_url(remote.url)
        try:
            status["config_file"] = str(config.config_path())
        except config.ConfigReadError:
            # A multiplexed gateway with no profile scope bound: the path
            # cannot be resolved, so the field is skipped like any other
            # unreadable value rather than failing the status call.
            pass
        return status

    @staticmethod
    def _remote_server_or_none() -> config.RemoteServer | None:
        """``config.remote_server`` for the readback hooks, which never raise."""
        try:
            return config.remote_server()
        except config.ConfigReadError:
            return None

    def save_config(self, values: dict[str, Any], hermes_home: str) -> None:
        """Persist non-secret config to the canonical Open Second Brain config.

        The bridge spawns ``o2b mcp``, which resolves the vault from this same
        file, so the provider's config must land here rather than under
        ``hermes_home`` (which scopes only provider-local state). The host
        reads none of it back; :func:`_resolved_config_values` is how it is
        told what this file holds.

        Three rules, each replacing a way this used to lie about what it did:

        - A key the wizard did not send is left alone; a key it sent EMPTY is
          unset. Skipping every falsy value meant a field the operator cleared
          kept its old value and the wizard reported success.
        - The write is verified by re-resolving. Writing ``vault`` into a file
          that ``VAULT_DIR`` (or a project pointer, or an active profile)
          shadows leaves the operator with a config they can read and a vault
          they are not using; :class:`config.ConfigEffectError` names the
          shadowing source instead.
        - Values that cannot survive the read-back are refused, not encoded.
          This used to JSON-encode them, which made a Windows path round-trip
          through the plugin and read back as a DIFFERENT path in ``o2b``.

        :raises config.ConfigReadError: the existing config cannot be read, so
            a write would clobber content nothing has seen.
        :raises config.ConfigValueError: a value cannot survive the read-back.
        :raises config.ConfigEffectError: the write landed but does not take.
        """
        pending: dict[str, str | None] = {}
        for field in _CONFIG_FIELDS:
            if field.key not in values:
                continue
            raw = values[field.key]
            pending[field.key] = str(raw) if raw else None
        if not pending:
            return
        path = config.set_config_values(pending)
        self._verify_saved(pending, path)

    @staticmethod
    def _verify_saved(pending: dict[str, str | None], path: Path) -> None:
        """Refuse loudly when a written key does not resolve to what was written."""
        stored = config.parse_simple_yaml(path.read_text(encoding="utf-8"))
        for field in _CONFIG_FIELDS:
            if field.key not in pending:
                continue
            written = pending[field.key]
            if not written:
                if stored.get(field.key):
                    raise config.ConfigEffectError(
                        field.key, "", stored[field.key], "the key survived the unset"
                    )
                continue
            effective = field.resolve()
            expected = field.normalize(written)
            if effective != expected:
                raise config.ConfigEffectError(
                    field.key,
                    written,
                    effective,
                    config.shadowing_source(field.key)
                    or "something ahead of the config file in the resolution chain wins",
                )

    # -- lifecycle hooks -----------------------------------------------------

    @staticmethod
    def _receipt_id(pack: Any) -> str | None:
        """Return the server-issued opaque receipt id, if this pack has one."""
        structured = OpenSecondBrainMemoryProvider._structured(pack)
        receipt_id = structured.get("receipt_id")
        return str(receipt_id) if receipt_id else None

    def _log_pack_warnings(self, pack: Any) -> None:
        """Surface the pack's own warnings; a degraded recall must name itself.

        `brain_context_pack` reports injection-time tension warnings and the
        owner-scope observation. They describe the material about to enter the
        prompt - a memory that is the subject of an unresolved contradiction,
        for one - and are for the operator, not the model, so they go to the
        log rather than into the injected text.
        """
        warnings = self._structured(pack).get("warnings")
        if not isinstance(warnings, list):
            return
        for warning in warnings:
            text = str(warning).strip()
            if text:
                logger.warning("%s: brain_context_pack: %s", self.PROVIDER_NAME, text)

    def system_prompt_block(self) -> str:
        """Static provider context: the active-preferences body, then the board contract.

        The board contract (``_board_contract.py``, task-board WP10) is the
        segment the server renders in its instructions, which Hermes does not
        read; it stands after the body, and alone when the body is empty.
        """
        result = self._safe_call("brain_context", {})
        body = str(self._structured(result).get("content", "") or "")
        return f"{body}\n\n{BOARD_CONTRACT}" if body else BOARD_CONTRACT

    def prefetch(self, query: str, *, session_id: str = "", **_kwargs: Any) -> str:
        """Recall context before an API call, plus the per-turn identity reminder.

        The recall gate decides whether a retrieval runs; the identity reminder
        (the behaviour the retired ``pre_llm_call`` hook used to provide) is
        always appended when an agent identity is configured.

        Recall has exactly ONE lane, ``brain_context_pack``, and the turn's
        query rides it in ranked mode. That lane is where the prompt-injection
        guard, the curated preference pool, the tombstone and supersession-tip
        filters, owner-scope delivery, the enforced token budget, and the
        server-issued receipt live; a raw ``brain_search`` recall would have
        query-awareness and none of them. There is no second lane and no
        fallback: a lane that fails says so through ``_safe_call`` and this
        turn is injected nothing.
        """
        parts: list[str] = []
        sid = session_id or self._session_id
        turn_id = str(_kwargs.get("turn_id") or "")
        recall_query = _bounded_prefetch_query(query)
        if recall_query != query:
            logger.info(
                "%s: prefetch recall query reduced to %d codepoints (original %d)",
                self.PROVIDER_NAME, len(recall_query), len(query),
            )
        gate_args: dict[str, Any] = {
            "prompt": recall_query,
            "telemetry_host": _PREFETCH_RECEIPT_HOST,
        }
        if sid:
            gate_args["session_id"] = sid
        if turn_id:
            gate_args["turn_id"] = turn_id
        gate = self._structured(self._safe_call("brain_recall_gate", gate_args))
        if gate.get("retrieve"):
            pack_args: dict[str, Any] = {
                "max_tokens": _PREFETCH_MAX_TOKENS,
                "receipt": True,
                "receipt_host": _PREFETCH_RECEIPT_HOST,
                "telemetry": True,
                "telemetry_host": _PREFETCH_RECEIPT_HOST,
            }
            # Ranked mode ORDERS the curated candidates by relevance to this
            # turn and excludes none, so the budget decides what is dropped.
            # The server refuses a mode with no query, so both travel or
            # neither does.
            if recall_query.strip():
                pack_args["query"] = recall_query
                pack_args["query_mode"] = _PREFETCH_QUERY_MODE
            if sid:
                pack_args["session_id"] = sid
            if turn_id:
                pack_args["turn_id"] = turn_id
            pack = self._safe_call("brain_context_pack", pack_args)
            self._log_pack_warnings(pack)
            recalled = self._context_pack_text(pack)
            if recalled:
                parts.append(recalled)
                receipt_id = self._receipt_id(pack)
                if receipt_id:
                    parts.append(
                        "[O2B context-pack metadata] "
                        + json.dumps(
                            {
                                "sample_id": receipt_id,
                                "outcome": "unknown_until_explicit_tool_call",
                                "tool": "brain_context_pack_outcome",
                            },
                            ensure_ascii=False,
                        )
                    )
            else:
                # A gated turn that recalls nothing is a fact worth stating:
                # on an empty vault it is normal, and after a failed bridge
                # call it is the second half of the warning `_safe_call`
                # already emitted. Either way it is not a silent no-op.
                logger.info(
                    "%s: brain_context_pack returned no recall for a gated turn",
                    self.PROVIDER_NAME,
                )
        # Skill auto-attach (Agent Surface Suite): the TS side gates on the
        # skill_auto_attach config key and returns an empty block when off,
        # so the default injection stays byte-identical. Fail-soft like every
        # other lifecycle bridge call.
        attach = self._structured(self._safe_call("skills_attach", {"query": query}))
        skills_block = str(attach.get("block", "") or "")
        if attach.get("enabled") and skills_block:
            parts.append(skills_block)
        try:
            reminder = config.build_reminder()
        except config.ProfileScopeError:
            # Degrade like `_safe_call`: a turn with no bound profile scope
            # cannot know whose identity to remind of, and failing the turn
            # over a reminder would be worse than omitting it.
            _warn_scope_degrade_once()
            reminder = None
        if reminder:
            parts.append(reminder)
        return "\n\n".join(parts)

    def queue_prefetch(self, query: str, **_kwargs: Any) -> None:
        """Remember the next turn's query so a later prefetch can warm it."""
        self._queued_query = query or ""

    def sync_turn(
        self,
        user: str,
        assistant: str,
        *,
        session_id: str = "",
        messages: list | None = None,
        **_kwargs: Any,
    ) -> None:
        """Buffer the completed turn off the hot path (non-blocking, daemon thread)."""
        sid = session_id or self._session_id
        captured_in = self._session_id

        def _work() -> None:
            try:
                self._append_turn((user, assistant, captured_in), sid)
            except Exception:  # noqa: BLE001 - a turn must never fail on capture
                logger.warning(
                    "%s: capturing a turn failed; it is lost", self.PROVIDER_NAME, exc_info=True
                )

        self._closing = None  # a session that goes on is not closing
        # Drop references to finished capture threads so the list cannot grow
        # unbounded across a long-lived session.
        self._sync_threads = [t for t in self._sync_threads if t.is_alive()]
        thread = threading.Thread(target=_work, daemon=True)
        self._sync_threads.append(thread)
        thread.start()

    def on_pre_compress(self, messages: list, **_kwargs: Any) -> None:
        """Flush buffered turns into deterministic continuity storage before compaction."""
        until = time.monotonic() + _FLUSH_SECONDS if self._remote else None
        self._drain_captures(until)
        self._flush_buffer(until=until)

    def on_session_end(self, messages: list, *, interrupted: bool = False, **_kwargs: Any) -> None:
        """Flush any remaining buffered turns at session close.

        Hermes now fires this hook on an interrupted close too
        (SIGHUP/SIGTERM/force-quit/restart-drain, #50004/#50003/#50312),
        passing ``interrupted=True`` alongside the flushed in-flight transcript.
        Surfacing the flag onto the flush payload lets the TS core record an
        interrupted capture honestly; the flush itself already drains the same
        buffered turns whether the close was clean or interrupted, so no turn is
        lost. Python makes no capture decision - it only forwards the flag.
        """
        with self._closing_step() as until:
            self._drain_captures(until)
            self._flush_buffer(interrupted=bool(interrupted), retry_when_busy=True, until=until)

    def on_memory_write(
        self,
        action: str,
        target: str,
        content: str,
        metadata: dict[str, Any] | None = None,
        **_kwargs: Any,
    ) -> None:
        """Persist a Hermes built-in memory write into the Brain vault.

        Verified host contract (Hermes c253b0738): the manager dispatches one
        call per write with ``action`` in {add, replace} (``remove`` is filtered
        out host-side and never arrives) and ``target`` in {memory, user};
        batches are decomposed host-side, so a provider never receives an array.
        ``metadata`` carries structured provenance (write_origin, session_id,
        tool_name, ...).

        This is a thin adapter: it forwards the payload to the host-bridge tool,
        which is the single authority that validates the contract and persists a
        durable ``host_memory_write`` continuity record via the shared substrate.
        ``_safe_call`` degrades to a no-op (the bridge's own rejection of an
        unsupported payload, or a missing bridge, never breaks a turn) — matching
        Hermes' own fail-soft hook contract.
        """
        args: dict[str, Any] = {"action": action, "target": target, "content": content}
        if isinstance(metadata, dict) and metadata:
            args["metadata"] = metadata
        self._safe_call("brain_memory_bridge", args)

    def shutdown(self) -> None:
        """Drain captures, flush, and stop owned test bridges. Never raises."""
        with self._closing_step() as until:
            self._drain_captures(until)
            self._flush_buffer(retry_when_busy=True, until=until)
        if self._remote and self._buffer:
            logger.warning(
                "%s: the session ends with %d captured %s that never reached the shared "
                "server; %s",
                self.PROVIDER_NAME,
                len(self._buffer),
                "turn" if len(self._buffer) == 1 else "turns",
                f"see {self._transcript_path()}" if self._hermes_home else "no transcript is kept",
            )
        bridge = self._bridge
        bridge_shared = self._bridge_shared
        self._bridge = None
        self._bridge_shared = False
        # Shared production bridges belong to the gateway, not an evictable
        # session. The process registry/atexit hook owns their final stop.
        if bridge is not None and not bridge_shared:
            try:
                bridge.stop()
            except Exception:  # noqa: BLE001 - shutdown is best-effort
                pass

    # -- internals -----------------------------------------------------------

    @contextlib.contextmanager
    def _closing_step(self) -> Iterator[float | None]:
        """When this step of a closing has to be over; ``None`` with a local child.

        The end of the session, the shutdown after it and the flush before a new
        session are steps of one closing and have :data:`_FLUSH_SECONDS`
        together. Only the time they take counts: a closing that used it up gets
        no more, one that ended early may still find the server back. A step
        that starts a whole limit after the last one begins a closing of its own.
        """
        if not self._remote:
            yield None
            return
        began = time.monotonic()
        left = _FLUSH_SECONDS
        if self._closing is not None and began - self._closing[1] <= _FLUSH_SECONDS:
            left = self._closing[0]
        try:
            yield began + left
        finally:
            ended = time.monotonic()
            self._closing = (max(0.0, left - (ended - began)), ended)

    def _safe_call(self, name: str, args: dict[str, Any], *, busy_raises: bool = False) -> Any:
        """Bridge call that degrades to ``None`` instead of breaking a turn.

        ``busy_raises`` lets a ``BridgeBusyError`` through for a caller that
        keeps its payload for later: the error guarantees nothing was sent.
        """
        if self._bridge is None:
            logger.debug("%s: %s skipped, no bridge", self.PROVIDER_NAME, name)
            return None
        try:
            return self._bridge.call_tool(name, args)
        except Exception as exc:  # noqa: BLE001 - lifecycle hooks must not raise into Hermes
            if busy_raises and isinstance(exc, BridgeBusyError):
                raise
            if self._remote and isinstance(exc, BridgeError):
                logger.warning(
                    "%s: %s failed; degrading to no recall: %s", self.PROVIDER_NAME, name, exc
                )
            else:
                logger.warning("%s: %s failed; degrading to no recall", self.PROVIDER_NAME, name)
            return None

    @staticmethod
    def _as_tool_content(result: Any) -> str:
        """Coerce a bridge result into tool-message content (always a string).

        The Hermes memory contract types ``handle_tool_call`` as ``-> str``,
        but the bridge yields an MCP result dict. Serialize losslessly so the
        model still sees both the ``content`` and ``structuredContent``
        envelopes. ``default=str`` keeps non-JSON-native values (datetimes,
        Paths) from raising at the boundary; an already-string result passes
        through untouched.
        """
        if isinstance(result, str):
            return result
        return json.dumps(result, ensure_ascii=False, default=str)

    @staticmethod
    def _structured(result: Any) -> dict[str, Any]:
        if isinstance(result, dict) and isinstance(result.get("structuredContent"), dict):
            return result["structuredContent"]
        return {}

    @staticmethod
    def _text(result: Any) -> str:
        if not isinstance(result, dict):
            return ""
        content = result.get("content")
        if isinstance(content, list) and content:
            first = content[0]
            if isinstance(first, dict) and isinstance(first.get("text"), str):
                return first["text"]
        return ""

    @staticmethod
    def _context_pack_text(result: Any) -> str:
        """Recall text from ``brain_context_pack``: prefer structured bodies.

        Structured item bodies are the budgeted recall payload; using them also
        bypasses the MCP transport's preview envelope. ``content[0].text`` is
        the fallback for older servers that only expose legacy text.

        A server that answered with an ``items`` key has spoken the structured
        contract, so its answer stands even when it is empty: an empty pack
        means there was nothing to recall, and dropping to the text channel
        there would inject the raw pack JSON - vault paths and all - or the
        preview envelope into the prompt. Only a result with no ``items`` key
        at all is treated as legacy.
        """
        structured = OpenSecondBrainMemoryProvider._structured(result)
        if "items" in structured:
            return "\n\n".join(
                str(item.get("body"))
                for item in (structured.get("items") or [])
                if isinstance(item, dict) and str(item.get("body") or "").strip()
            )
        return OpenSecondBrainMemoryProvider._text(result)

    def _append_turn(self, turn: _Turn, session_id: str) -> None:
        with self._lock:
            self._buffer.append(turn)
        self._persist_turn(turn[0], turn[1], session_id)

    def _transcript_path(self) -> Path:
        return Path(self._hermes_home or "") / config.PLUGIN_NAME / SESSION_TRANSCRIPT_FILENAME

    def _persist_turn(self, user: str, assistant: str, session_id: str) -> None:
        """Append the raw turn to a transcript under hermes_home for durability."""
        if not self._hermes_home:
            return
        path = self._transcript_path()
        record = json.dumps(
            {"session_id": session_id, "user": user, "assistant": assistant},
            ensure_ascii=False,
        )
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8") as handle:
                handle.write(record + "\n")
        except OSError:
            logger.warning(
                "%s: could not append the session transcript at %s",
                self.PROVIDER_NAME,
                path,
                exc_info=True,
            )

    def _flush_buffer(
        self,
        interrupted: bool = False,
        *,
        retry_when_busy: bool = False,
        until: float | None = None,
    ) -> None:
        """Hand buffered turns to deterministic extraction, then clear the buffer.

        ``interrupted`` is forwarded to the extractor only when set, so a clean
        close emits a byte-identical payload (the field is absent by default).

        A bridge busy past its lock wait sent nothing, so the turns are not
        given up to it: ``retry_when_busy`` (the session's end and shutdown,
        the last flushes a session gets) tries once more, and turns still not
        sent go back to the front of the buffer for the next flush, with a
        WARNING naming how many. Any other failure degrades as before: a call
        that may have reached the core is not sent twice.

        A shared server has rules of its own, see :meth:`_send_turns`; ``until``
        bounds the calls to it.
        """
        with self._lock:
            turns = list(self._buffer)
            self._buffer.clear()
            interrupted = interrupted or self._kept_interrupted
            self._kept_interrupted = False
        if not turns:
            return
        attempts = 2 if retry_when_busy else 1
        if self._remote:
            kept, reason = self._send_turns(turns, interrupted, attempts, until)
            kept = self._within_kept_bound(kept)
            if kept:
                self._keep_turns(kept, interrupted)
                logger.warning(
                    "%s: %d captured %s kept for the next flush: %s",
                    self.PROVIDER_NAME,
                    len(kept),
                    "turn is" if len(kept) == 1 else "turns are",
                    reason,
                )
            return
        args = self._extract_args(turns, 0, interrupted)
        for _attempt in range(attempts):
            try:
                self._safe_call("brain_pre_compact_extract", args, busy_raises=True)
                return
            except BridgeBusyError:
                continue
        self._keep_turns(turns, interrupted)
        logger.warning(
            "%s: the memory bridge stayed busy; %d captured %s kept for the next flush",
            self.PROVIDER_NAME,
            len(turns),
            "turn is" if len(turns) == 1 else "turns are",
        )

    def _extract_args(
        self,
        turns: list[_Turn],
        start: int,
        interrupted: bool,
    ) -> dict[str, Any]:
        """The extractor's arguments for ``turns``, the first of which is number
        ``start`` of its flush."""
        # Turn bounds are turn *ids* on the server contract, so they go over as
        # strings — the tool reads them with `requiredStringArg`, which does not
        # coerce, and `_safe_call` swallows the `-32602` it raises. Sending ints
        # here loses the whole flushed segment with nothing on either side
        # saying so. Matches the sibling Aider bracket, which also sends "0".
        args: dict[str, Any] = {
            "session_id": self._session_id or "hermes",
            "turn_start": str(start),
            "turn_end": str(start + len(turns)),
            "text": "\n\n".join(map(_turn_text, turns)),
        }
        if interrupted:
            args["interrupted"] = True
        return args

    def _keep_turns(self, turns: list[_Turn], interrupted: bool) -> None:
        with self._lock:
            self._buffer[:0] = turns
            self._kept_interrupted = self._kept_interrupted or interrupted

    def _send_turns(
        self,
        turns: list[_Turn],
        interrupted: bool,
        attempts: int,
        until: float | None,
    ) -> tuple[list[_Turn], str]:
        """Send ``turns`` to the shared server in order, in batches of whole turns
        of one session, each no longer than the core reads; a single turn that is
        longer is cut there.

        Returns the turns that were certainly not taken over, and why. The first
        batch that finds no server, or whose fate is unknown, ends the flush: the
        next ones would only meet the same. A batch whose fate is unknown is
        never sent again. One the server answered with a refusal is kept when the
        refusal may pass and says that nothing was stored, else given up, alone.
        """
        bridge: Any = self._bridge
        kept: list[_Turn] = []
        why = ""
        sent = 0
        while sent < len(turns):
            if bridge is None:
                return kept + turns[sent:], "the session is over"
            if until is not None and until - time.monotonic() < _BATCH_SECONDS:
                return kept + turns[sent:], "too little time is left to send them"
            batch = turns[sent : self._batch_end(turns, sent)]
            args = self._extract_args(batch, sent, interrupted)
            args["session_id"] = batch[0][2] or "hermes"
            left_out = _utf16_units(args["text"]) - _CAPTURE_UNITS
            if left_out > 0:
                args["text"] = _first_units(args["text"])
            lost: str | None = None
            try:
                for attempt in range(1, attempts + 1):
                    try:
                        result = bridge.call_tool("brain_pre_compact_extract", args, until=until)
                        break
                    except BridgeBusyError:
                        if attempt == attempts:
                            raise
                self._assert_captured(result)
                if left_out > 0:
                    logger.warning(
                        "%s: a captured turn is longer than the shared server reads; its first "
                        "%d characters were sent and the other %d left out",
                        self.PROVIDER_NAME,
                        _CAPTURE_UNITS,
                        left_out,
                    )
            except BridgeBusyError as exc:
                return kept + turns[sent:], str(exc)
            except BridgeRefusedError as exc:
                # Nothing was done. A server that turns away the handshake too,
                # over the key for example, may take the turns later.
                try:
                    bridge.start(until=until)
                except BridgeBusyError as still:
                    return kept + turns[sent:], str(still)
                lost = str(exc)
            except BridgeTransportError as exc:
                self._warn_lost_turns(len(batch), str(exc))
                return kept + turns[sent + len(batch) :], "the call before them failed"
            except BridgeError as exc:
                if exc.code == _NOTHING_STORED or exc.code in _PASSING_REFUSALS:
                    kept += batch
                    why = str(exc)
                else:
                    lost = str(exc)
            except Exception as exc:  # noqa: BLE001 - lifecycle hooks must not raise into Hermes
                lost = type(exc).__name__
            if lost is not None:
                self._warn_lost_turns(len(batch), lost)
            sent += len(batch)
        return kept, why

    @staticmethod
    def _batch_end(turns: list[_Turn], start: int) -> int:
        """Where the batch from ``start`` ends: before a turn of another session or
        before the core would stop reading, but after one turn at least."""
        units = 0
        for index in range(start, len(turns)):
            units += _utf16_units(_turn_text(turns[index]))
            if index > start and (units > _CAPTURE_UNITS or turns[index][2] != turns[start][2]):
                return index
            units += 2  # the blank line between two turns
        return len(turns)

    def _assert_captured(self, result: Any) -> None:
        """Raise what the answer to a capture reports as failed.

        The core writes the records of a capture one by one. With errors and no
        record nothing was stored; with a record beside them a part was, and
        sending the batch again might store that part twice.
        """
        failed = isinstance(result, dict) and result.get("isError")
        structured = self._structured(result)
        errors = structured.get("errors")
        if not failed and not errors:
            return
        said = self._text(result) if failed else "; ".join(map(str, errors))
        said = " ".join(said.split())[:_REASON_CHARS] or "the tool reports an error"
        code = None
        if failed:
            meta = result.get("_meta")
            if isinstance(meta, dict):
                code = _error_code({"data": meta.get("open-second-brain/error")})
        elif structured.get("records") == []:
            code = _NOTHING_STORED
        else:
            said = f"only a part of their records was stored: {said}"
        raise BridgeError(said, code=code)

    def _warn_lost_turns(self, count: int, reason: str) -> None:
        logger.warning(
            "%s: %d captured %s given up: %s",
            self.PROVIDER_NAME,
            count,
            "turn is" if count == 1 else "turns are",
            reason,
        )

    def _within_kept_bound(self, turns: list[_Turn]) -> list[_Turn]:
        """``turns`` without the oldest, as many as :data:`_KEPT_TURNS_CHARS` asks."""
        length = sum(len(str(turn[0])) + len(str(turn[1])) for turn in turns)
        first = 0
        while length > _KEPT_TURNS_CHARS:
            length -= len(str(turns[first][0])) + len(str(turns[first][1]))
            first += 1
        if first:
            self._warn_lost_turns(first, f"at most {_KEPT_TURNS_CHARS} characters are kept")
        return turns[first:]

    def _drain_captures(self, until: float | None = None) -> None:
        """Join outstanding capture threads so a turn buffered just before a
        flush still reaches storage. Safe to call any time; used by the
        lifecycle hooks and by tests for determinism."""
        for thread in list(self._sync_threads):
            thread.join(timeout=5 if until is None else min(5, max(0, until - time.monotonic())))
        self._sync_threads.clear()

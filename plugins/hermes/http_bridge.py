"""``BrainBridge`` over HTTP: one shared ``o2b mcp --transport http`` server.

The provider normally owns a local ``o2b mcp`` child (``McpBrainBridge``). With
``OPEN_SECOND_BRAIN_MCP_URL`` set it talks to a server that already runs, so
several Hermes profiles, on one machine or many, use one brain.

What this transport holds to:

- **Bounded.** A request runs on a daemon thread whose caller leaves at the
  request deadline, whatever the server does: a slow name lookup, a server
  that never answers, one that sends a byte now and then. A connection that is
  not made within :data:`CONNECT_TIMEOUT_SECONDS` counts as no server, and an
  answer is read up to :data:`MAX_RESPONSE_BYTES`.
- **A server that is away is not waited for again and again.** After a wait
  without result every call fails at once for :data:`RETRY_PAUSE_SECONDS`, then
  the next one tries again. Not remembered are a refused connection, a failure
  that cost no time, and a call that hung while the server answered others.
- **No queue behind a call.** The server answers requests side by side and
  each has its own connection, so only the handshake is serialised (with the
  lock wait of the stdio bridge). A call that hangs holds up its own caller.
- **Nothing is sent twice.** A call that may have reached the server is never
  repeated. :class:`BridgeUnavailableError` and :class:`BridgeRefusedError` say
  that nothing was carried out, and this module sends one case again: the
  ``404`` the MCP specification assigns to a session the server no longer
  knows, which it answers before any work.
- **The key goes to the configured server only.** Plain http to another
  machine is refused without the operator's consent, ``http.client`` follows no
  redirect and reads no proxy setting, certificates are always verified, and no
  message, log line or ``repr`` carries the key or the query of the address.

Standard library only.
"""

from __future__ import annotations

import codecs
import http.client
import ipaddress
import json
import logging
import re
import socket
import ssl
import threading
import time
from collections.abc import Iterator
from typing import Any, NamedTuple
from urllib.parse import unquote_plus, urlsplit

from .bridge import (
    CLIENT_NAME,
    PROTOCOL_VERSION,
    BridgeBusyError,
    BridgeError,
    BridgeRefusedError,
    BridgeTimeoutError,
    BridgeTransportError,
    BridgeUnavailableError,
    _error_code,
    resolve_lock_wait,
    resolve_request_timeout,
)
from .config import MCP_ALLOW_INSECURE_HTTP_ENV, MCP_API_KEY_ENV, MCP_URL_ENV

logger = logging.getLogger(__name__)

#: Longest wait for a connection to one address. Far below the request
#: deadline: a tool call may take long, reaching a server may not, and an
#: unreachable one would otherwise cost every turn the whole deadline.
CONNECT_TIMEOUT_SECONDS = 10.0
#: How long calls fail at once after a handshake or a call that waited in vain.
#: One turn makes several calls and closing a session more; each would pay the
#: wait anew.
RETRY_PAUSE_SECONDS = 30.0
#: A failure faster than this is not remembered: there is no wait to save, and
#: a server that restarts is found again by the very next call.
QUICK_FAILURE_SECONDS = 1.0
#: The most of one answer that is read. Measured on the real server: 0.2 MB for
#: the listing of all tools, 0.4 MB for a thousand log events, 1.5 MB for a
#: capture with a thousand labelled lines, the longest found.
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
#: The largest request ``o2b mcp --transport http`` reads (``MAX_BODY_BYTES``
#: in ``src/core/serving/http.ts``).
MAX_REQUEST_BYTES = 1024 * 1024
#: What the server says in the 503 of a shutdown. It refuses such a request
#: before dispatch; a 503 of anything in front of it promises no such thing.
DRAIN_MARKER = "the MCP transport is shutting down"

_CHUNK_BYTES = 64 * 1024
_ERROR_BODY_BYTES = 2048
_ERROR_DETAIL_CHARS = 200
#: The same for a JSON-RPC error. Longer, since the agent reads it to correct
#: its call and the remedy often stands at the end.
_RPC_ERROR_CHARS = 2000
#: From this length on a single value in the query counts as a secret.
_SECRET_CHARS = 12
_DEFAULT_PORTS = {"http": 80, "https": 443}
_VISIBLE_ASCII = re.compile(r"[\x21-\x7e]+")
_MAYBE_DONE = "the call may have been carried out and is not sent again"


class _NeverSentError(BridgeUnavailableError, BridgeTimeoutError):
    """The deadline passed before the request left this machine."""


class _SessionExpiredError(BridgeRefusedError):
    """The server no longer knows the session id it handed out (HTTP 404)."""


class _TooLargeError(BridgeRefusedError):
    """The request is longer than the server reads."""


class _Endpoint(NamedTuple):
    scheme: str
    host: str
    port: int
    target: str
    #: Scheme, host and port: what messages name. The path and the query are
    #: left out, since an operator may have put something private there.
    label: str

    @property
    def loopback(self) -> bool:
        if self.host == "localhost":
            return True
        try:
            return ipaddress.ip_address(self.host).is_loopback
        except ValueError:
            return False


class _Live(NamedTuple):
    """One completed handshake. Replaced as a whole, never changed."""

    session_id: str | None
    protocol: str
    tools: tuple[dict[str, Any], ...]


_NO_SESSION = _Live(session_id=None, protocol="", tools=())


def parse_endpoint(url: str) -> _Endpoint:
    """The parts of a server address, or ``ValueError`` that never quotes it."""
    unusable = ValueError(
        f"{MCP_URL_ENV} is not a usable address; "
        "expected http://host:port/mcp or https://host/mcp"
    )
    if not _VISIBLE_ASCII.fullmatch(url):
        raise unusable
    try:
        parts = urlsplit(url)
        host, port = parts.hostname, parts.port
    except ValueError:
        # Raised anew: the text of urllib quotes a part of the address.
        raise unusable from None
    if parts.scheme not in _DEFAULT_PORTS or not host or port == 0:
        raise unusable
    if parts.username is not None or parts.password is not None:
        raise ValueError(
            f"{MCP_URL_ENV} must not carry a user name or a password; "
            f"the key belongs in {MCP_API_KEY_ENV}"
        )
    port = port or _DEFAULT_PORTS[parts.scheme]
    target = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
    shown = f"[{host}]" if ":" in host else host
    return _Endpoint(parts.scheme, host, port, target, f"{parts.scheme}://{shown}:{port}")


def _private_parts(target: str) -> list[str]:
    """What of a request target a server may echo and no message may show, the
    longest first: the whole, its query, its path and each long value in it."""
    path, _, query = target.partition("?")
    values = {pair.partition("=")[2] or pair for pair in query.split("&")}
    # A short value is a word of any text, not a secret; so is a short path,
    # and the usual one.
    parts = {value for value in values if len(value) >= _SECRET_CHARS}
    if query:
        parts |= {target, query}
    if len(path) > 3 and path != "/mcp":
        parts.add(path)
    parts |= {unquote_plus(part) for part in parts}
    return sorted(parts, key=len, reverse=True)


def describe_url(url: str) -> str:
    """The address as status output may show it: without path, query or key."""
    try:
        return parse_endpoint(url).label
    except ValueError:
        return f"(unusable {MCP_URL_ENV})"


class HttpBrainBridge:
    """``BrainBridge`` over a remote MCP Streamable HTTP endpoint.

    An unusable address or key does not raise here but from the first use, so
    the provider records it like any other bridge that does not start.

    ``timeout`` is the deadline of one operation in seconds, with the meaning
    it has for ``McpBrainBridge``: ``None`` reads the setting, a non-positive
    value removes the bound. ``allow_insecure_http`` accepts plain http to
    another machine, which is refused otherwise.
    """

    def __init__(
        self,
        *,
        url: str,
        api_key: str | None = None,
        allow_insecure_http: bool = False,
        timeout: float | None = None,
    ) -> None:
        self._endpoint: _Endpoint | None = None
        self._problem: str | None = None
        self._api_key: str | None = None
        self._plaintext = False
        try:
            self._endpoint = endpoint = parse_endpoint(url)
            # The rule of the other endpoints vault text and keys are sent to
            # (``assertHttpEgressEndpoint`` in src/core/egress/http-endpoint.ts).
            self._plaintext = endpoint.scheme == "http" and not endpoint.loopback
            if self._plaintext and not allow_insecure_http:
                raise ValueError(
                    f"{MCP_URL_ENV} must be an https address (plain http is accepted only "
                    "for this machine, for example through an SSH tunnel, or when "
                    f"{MCP_ALLOW_INSECURE_HTTP_ENV} is true)"
                )
            if api_key and not (api_key.isascii() and api_key.isprintable()):
                raise ValueError(f"{MCP_API_KEY_ENV} holds a character a header cannot carry")
            self._api_key = api_key or None
        except ValueError as exc:
            self._problem = str(exc)
        self._timeout = timeout
        self._deadline_seconds: float | None = None
        self._deadline_known = False
        # Held over the handshake only. `_state` guards the counters and is
        # never held over I/O.
        self._handshake_lock = threading.Lock()
        self._state = threading.Lock()
        self._next_id = 0
        self._live: _Live | None = None
        self._answered = 0
        self._failed_handshakes = 0
        self._last_unavailable = ""
        # Until when calls fail at once, and what the server did last.
        self._pause_until = 0.0
        self._pause_reason = ""

    # --- BrainBridge surface ----------------------------------------------

    def start(self, *, until: float | None = None) -> None:
        self._session(until=until)

    def list_tools(self) -> list[dict[str, Any]]:
        return list(self._session().tools)

    def call_tool(
        self, name: str, args: dict[str, Any], *, until: float | None = None
    ) -> dict[str, Any]:
        """``until``, a ``time.monotonic`` value, ends the call earlier than the
        request deadline would: closing a session has one limit for all its
        calls."""
        params = {"name": name, "arguments": args}
        live = self._session(until=until)
        began, answered = time.monotonic(), self._answered
        deadline = self._deadline(until)
        try:
            try:
                result = self._request("tools/call", params, live, deadline)
            except _SessionExpiredError:
                live = self._session(stale=live, until=until)
                answered, deadline = self._answered, self._deadline(until)
                result = self._request("tools/call", params, live, deadline)
        except _TooLargeError:
            raise  # says nothing about the server
        except BridgeTransportError as exc:
            # The next call shakes hands again: the server may come back as
            # another version, with other tools.
            waited = isinstance(exc, (BridgeTimeoutError, BridgeUnavailableError))
            with self._state:
                # Another session may have shaken hands since, or been answered
                # while this call hung: the server is there.
                if self._live is live:
                    self._live = None
                    if waited and self._answered == answered:
                        self._pause_after(exc, began, until, deadline)
            if isinstance(exc, (BridgeBusyError, BridgeRefusedError)):
                raise
            raise type(exc)(f"{exc}; {_MAYBE_DONE}") from exc
        return result if isinstance(result, dict) else {}

    def stop(self) -> None:
        """Forget the handshake. No connection outlives its request, so there
        is nothing to close, and a request under way keeps its own deadline."""
        with self._state:
            self._live = None
            self._pause_until = 0.0

    # --- handshake ----------------------------------------------------------

    def _session(self, stale: _Live | None = None, until: float | None = None) -> _Live:
        """The current handshake, or a new one; ``stale`` is never returned."""
        if self._problem is not None:
            raise BridgeError(self._problem)
        live = self._live
        if live is not None and live is not stale:
            return live
        self._refuse_during_pause()
        seen = self._failed_handshakes
        self._acquire(until)
        try:
            live = self._live
            if live is not None and live is not stale:
                return live
            if self._failed_handshakes != seen:
                # The caller ahead just found no server. Asking again one by
                # one would make every queued session wait for its own turn.
                raise BridgeUnavailableError(self._last_unavailable)
            self._refuse_during_pause()
            with self._state:
                self._live = None  # the stale one
            began = time.monotonic()
            deadline = self._deadline(until)
            try:
                live = self._handshake(deadline)
            except BridgeError as exc:
                # Whatever broke, it broke before the call was sent. An error
                # the server answers with counts too: it may pass.
                if not self._cut_short(exc, until, deadline):
                    self._last_unavailable = str(exc)
                    self._failed_handshakes += 1
                with self._state:
                    self._pause_after(exc, began, until, deadline)
                raise BridgeUnavailableError(str(exc)) from exc
            with self._state:
                self._live = live
                self._pause_until = 0.0
            return live
        finally:
            self._handshake_lock.release()

    def _refuse_during_pause(self) -> None:
        with self._state:
            left, reason = self._pause_until - time.monotonic(), self._pause_reason
        if left > 0:
            raise BridgeUnavailableError(
                f"{reason}; it is not asked again for {left:.0f}s, and this call was not sent"
            )

    @staticmethod
    def _cut_short(exc: BridgeError, until: float | None, deadline: float | None) -> bool:
        """Whether the limit of the caller ended the wait rather than one of
        this bridge. That says nothing about the server to other sessions."""
        return until is not None and deadline == until and isinstance(exc, BridgeTimeoutError)

    def _pause_after(
        self, exc: BridgeError, began: float, until: float | None, deadline: float | None
    ) -> None:
        """Remember a wait in vain. The caller holds ``_state``."""
        # A refusal is an answer of the machine, however long it took: Windows
        # tries a refused connection for two seconds.
        refused = isinstance(exc.__cause__, ConnectionRefusedError)
        if refused or self._cut_short(exc, until, deadline):
            return
        now = time.monotonic()
        if now - began >= QUICK_FAILURE_SECONDS or isinstance(exc, BridgeTimeoutError):
            self._pause_until = now + RETRY_PAUSE_SECONDS
            self._pause_reason = str(exc)

    def _acquire(self, until: float | None = None) -> None:
        wait = resolve_lock_wait(self._timeout_seconds())
        if until is not None:
            left = max(0.0, until - time.monotonic())
            wait = left if wait is None else min(wait, left)
        if not self._handshake_lock.acquire(timeout=-1 if wait is None else wait):
            raise BridgeBusyError(
                f"open-second-brain MCP bridge busy: waited {round(wait, 1):g}s while another "
                "session was connecting to the server; nothing was sent"
            )

    def _handshake(self, deadline: float | None) -> _Live:
        # One deadline for the three requests together, so the lock wait, which
        # is derived from one, outlasts the caller ahead.
        self._warn_plaintext()
        opened: list[str] = []
        result = self._request(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": CLIENT_NAME, "version": "1"},
            },
            _NO_SESSION,
            deadline,
            opened,
        )
        protocol = result.get("protocolVersion") if isinstance(result, dict) else None
        if not isinstance(protocol, str) or not _VISIBLE_ASCII.fullmatch(protocol):
            protocol = PROTOCOL_VERSION
        live = _Live(opened[0] if opened else None, protocol, ())
        self._exchange({"jsonrpc": "2.0", "method": "notifications/initialized"}, live, deadline)
        listed = self._request("tools/list", {}, live, deadline)
        tools = listed.get("tools") if isinstance(listed, dict) else None
        if not isinstance(tools, list):
            raise BridgeTransportError(f"{self._where()} listed no tools; is it an o2b mcp server?")
        # An entry without a usable name cannot be called, and is no reason to
        # do without the others.
        named = (t for t in tools if isinstance(t, dict) and isinstance(t.get("name"), str))
        return live._replace(tools=tuple(named))

    def _warn_plaintext(self) -> None:
        if self._problem is not None or not self._plaintext:
            return
        self._plaintext = False
        logger.warning(
            "%s is plain http because %s is true: memory and the key travel unencrypted to "
            "that host. Use it only on a network you trust, such as a VPN",
            self._where(),
            MCP_ALLOW_INSECURE_HTTP_ENV,
        )

    # --- requests -------------------------------------------------------------

    def _timeout_seconds(self) -> float | None:
        """Resolved once, so a malformed setting is reported once."""
        if not self._deadline_known:
            seconds = resolve_request_timeout() if self._timeout is None else self._timeout
            self._deadline_seconds = None if seconds is None or seconds <= 0 else seconds
            self._deadline_known = True
        return self._deadline_seconds

    def _deadline(self, until: float | None = None) -> float | None:
        seconds = self._timeout_seconds()
        if seconds is None:
            return until
        own = time.monotonic() + seconds
        return own if until is None else min(own, until)

    def _where(self) -> str:
        label = self._endpoint.label if self._endpoint is not None else "(no address)"
        return f"open-second-brain MCP server {label}"

    def _clean(self, text: str) -> str:
        """Text of the server, fit for a message: one line, never the key or
        what the address holds beyond its host."""
        if self._api_key:
            text = text.replace(self._api_key, "[key]")
        for private in _private_parts(self._endpoint.target) if self._endpoint else ():
            text = text.replace(private, "[address]")
        return " ".join("".join(c if c.isprintable() else " " for c in text).split())

    def _request(
        self,
        method: str,
        params: dict[str, Any],
        live: _Live,
        deadline: float | None,
        opened: list[str] | None = None,
    ) -> Any:
        with self._state:
            self._next_id += 1
            request_id = self._next_id
        frame = {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
        message = self._exchange(frame, live, deadline, opened)
        if message is None:
            raise BridgeTransportError(f"{self._where()} sent no usable answer to {method}")
        with self._state:
            self._answered += 1
        if "error" in message:
            error = message["error"]
            text = error.get("message") if isinstance(error, dict) else None
            said = self._clean(str(text or error))
            if len(said) > _RPC_ERROR_CHARS:
                said = f"{said[:_RPC_ERROR_CHARS]} (cut)"
            raise BridgeError(said, code=_error_code(error))
        return message["result"]

    def _exchange(
        self,
        frame: dict[str, Any],
        live: _Live,
        deadline: float | None,
        opened: list[str] | None = None,
    ) -> dict[str, Any] | None:
        """Send one frame; its answer, or ``None`` when the body holds none."""
        if self._endpoint is None or self._problem is not None:
            raise BridgeError(self._problem or f"{MCP_URL_ENV} is not usable")
        body = _encode(frame)
        if len(body) > MAX_REQUEST_BYTES:
            raise _TooLargeError(
                f"the request is {len(body)} bytes and the server reads at most "
                f"{MAX_REQUEST_BYTES}; nothing was sent"
            )
        exchange = _Exchange(self, self._endpoint, frame, body, live, deadline)
        if deadline is None:
            exchange.run()
        else:
            worker = threading.Thread(target=exchange.run, daemon=True, name="o2b-mcp-http")
            worker.start()
            worker.join(max(0.0, deadline - time.monotonic()))
            if worker.is_alive():
                raise exchange.give_up()
        if exchange.error is not None:
            raise exchange.error
        if opened is not None and exchange.session_id is not None:
            opened.append(exchange.session_id)
        return exchange.message

    def _headers(self, live: _Live) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "Connection": "close",
        }
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"
        if live.protocol:
            headers["MCP-Protocol-Version"] = live.protocol
        if live.session_id:
            headers["Mcp-Session-Id"] = live.session_id
        return headers

    def _refusal(self, status: int, detail: str, live: _Live) -> BridgeTransportError:
        """What an answer outside 2xx means."""
        if status == 404 and live.session_id is not None:
            return _SessionExpiredError(f"{self._where()} no longer knows this session")
        if status == 503 and DRAIN_MARKER in detail:
            return BridgeUnavailableError(f"{self._where()} is shutting down; nothing was done")
        if 300 <= status < 400:
            return BridgeRefusedError(
                f"{self._where()} answered HTTP {status}, a redirect; it is not followed, "
                f"since the key would go with it. Set {MCP_URL_ENV} to the final address"
            )
        said = self._clean(detail)[:_ERROR_DETAIL_CHARS]
        text = f"{self._where()} answered HTTP {status} {said}".rstrip()
        if status == 413:
            return _TooLargeError(text)
        if status == 401:
            text += f"; check {MCP_API_KEY_ENV}"
        return (BridgeRefusedError if status < 500 else BridgeTransportError)(text)


class _Exchange:
    """One POST and its answer, on a connection of its own.

    ``run`` never raises: it leaves ``message`` or ``error`` behind. ``give_up``
    is called by the waiting thread and ends the connection under it; an
    exchange given up before its connection stood sends nothing, and the error
    says so.
    """

    def __init__(
        self,
        bridge: HttpBrainBridge,
        endpoint: _Endpoint,
        frame: dict[str, Any],
        body: bytes,
        live: _Live,
        deadline: float | None,
    ) -> None:
        self._bridge = bridge
        self._endpoint = endpoint
        self._request_id = frame.get("id")
        self._body = body
        self._live = live
        self._deadline = deadline
        self._began = time.monotonic()
        self._sock: Any = None
        # Decides, once, whether the request left before the caller did.
        self._gate = threading.Lock()
        self._sent = False
        self._given_up = False
        self.message: dict[str, Any] | None = None
        self.session_id: str | None = None
        self.error: BridgeError | None = None

    def run(self) -> None:
        try:
            self._perform()
        except BridgeError as exc:
            self.error = exc
        except TimeoutError:
            self.error = self._timed_out()
        except Exception as exc:  # noqa: BLE001 - handed to the waiting caller
            # The type alone: the text of a header error quotes the header.
            self.error = BridgeTransportError(
                f"{self._bridge._where()} broke off the exchange ({type(exc).__name__})"
            )

    def give_up(self) -> BridgeTimeoutError:
        with self._gate:
            self._given_up = True
        sock = self._sock
        if sock is not None:
            try:
                # The plain method, also for TLS: SSLSocket.shutdown drops
                # state the reading thread is using.
                socket.socket.shutdown(sock, socket.SHUT_RDWR)
            except OSError:
                pass
        return self._timed_out()

    def _timed_out(self) -> BridgeTimeoutError:
        waited = round(time.monotonic() - self._began, 1)
        text = f"{self._bridge._where()} did not answer within {waited:g}s"
        return BridgeTimeoutError(text) if self._sent else _NeverSentError(f"{text}; nothing was sent")

    def _remaining(self) -> float | None:
        if self._deadline is None:
            return None
        remaining = self._deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError
        return remaining

    def _connect(self) -> http.client.HTTPConnection:
        remaining = self._remaining()
        wait = CONNECT_TIMEOUT_SECONDS if remaining is None else min(
            CONNECT_TIMEOUT_SECONDS, remaining
        )
        host, port = self._endpoint.host, self._endpoint.port
        conn: http.client.HTTPConnection
        if self._endpoint.scheme == "https":
            # An explicit context: a host process may have replaced the
            # default one of http.client by one that verifies nothing.
            context = ssl.create_default_context()
            conn = http.client.HTTPSConnection(host, port, timeout=wait, context=context)
        else:
            conn = http.client.HTTPConnection(host, port, timeout=wait)
        try:
            conn.connect()
        except (OSError, ValueError, http.client.HTTPException) as exc:
            conn.close()
            if isinstance(exc, TimeoutError) and wait < CONNECT_TIMEOUT_SECONDS:
                raise  # the deadline ended the wait, not the limit of a connection
            reason = str(exc) or type(exc).__name__
            raise BridgeUnavailableError(
                f"{self._bridge._where()} cannot be reached ({reason}); nothing was sent"
            ) from exc
        return conn

    def _perform(self) -> None:
        conn = self._connect()
        try:
            self._sock = conn.sock
            self._sock.settimeout(self._remaining())
            with self._gate:
                if self._given_up:
                    raise TimeoutError
                self._sent = True
            conn.request(
                "POST",
                self._endpoint.target,
                body=self._body,
                headers=self._bridge._headers(self._live),
            )
            response = conn.getresponse()
            try:
                self._read(response)
            finally:
                response.close()
        finally:
            conn.close()

    def _read(self, response: http.client.HTTPResponse) -> None:
        if not 200 <= response.status < 300:
            try:
                detail = response.read1(_ERROR_BODY_BYTES).decode("utf-8", errors="replace")
            except (OSError, http.client.HTTPException):
                detail = ""  # the status is the report
            raise self._bridge._refusal(response.status, detail, self._live)
        session_id = response.getheader("mcp-session-id")
        if session_id and _VISIBLE_ASCII.fullmatch(session_id):
            self.session_id = session_id
        if self._request_id is None:
            return
        kind = (response.getheader("content-type") or "").split(";")[0].strip().lower()
        if kind == "text/event-stream":
            for data in _sse_data(self._chunks(response)):
                self.message = _answer_to(self._request_id, data)
                if self.message is not None:
                    # The answer is in: a stream left open is not waited for.
                    return
        else:
            body = b"".join(self._chunks(response))
            self.message = _answer_to(self._request_id, body.decode("utf-8", errors="replace"))

    def _chunks(self, response: http.client.HTTPResponse) -> Iterator[bytes]:
        """The body in pieces. The deadline is asked before each: the socket's
        own limit starts anew with every byte that arrives."""
        total = 0
        while not response.isclosed():
            self._remaining()
            chunk = response.read1(_CHUNK_BYTES)
            if not chunk:
                return
            total += len(chunk)
            if total > MAX_RESPONSE_BYTES:
                raise BridgeTransportError(
                    f"{self._bridge._where()} sent more than {MAX_RESPONSE_BYTES} bytes"
                )
            yield chunk


def _encode(frame: dict[str, Any]) -> bytes:
    """UTF-8 as it is, since the server counts bytes and an escape is up to
    three times as long; a lone surrogate, which UTF-8 cannot hold, is escaped."""
    try:
        return json.dumps(frame, ensure_ascii=False).encode("utf-8")
    except UnicodeEncodeError:
        return json.dumps(frame).encode("utf-8")


def _answer_to(request_id: Any, text: str) -> dict[str, Any] | None:
    """``text`` as the JSON-RPC answer to ``request_id``, else ``None``.

    An error without an id is this request's: a server that could not read the
    request (one that is too large, say) has no id to repeat, and one POST
    carries one request.
    """
    try:
        message = json.loads(text)
    except (ValueError, RecursionError):
        return None
    if not isinstance(message, dict):
        return None
    if message.get("id") == request_id and ("result" in message or "error" in message):
        return message
    return message if message.get("id") is None and "error" in message else None


def _sse_data(chunks: Iterator[bytes]) -> Iterator[str]:
    """The data of each event of a ``text/event-stream`` body, as it arrives.

    Lines end at CRLF, LF or CR and nowhere else: a JSON text may hold U+2028
    or U+0085 as they are, where ``str.splitlines`` would cut it. An event the
    stream ends in the middle of still counts.
    """
    decoder = codecs.getincrementaldecoder("utf-8-sig")(errors="replace")
    data: list[str] = []
    for line in _sse_lines(decoder.decode(chunk) for chunk in chunks):
        if line == "":
            if data:
                yield "\n".join(data)
            data = []
            continue
        field, _, value = line.partition(":")
        if field == "data":
            data.append(value[1:] if value.startswith(" ") else value)
    if data:
        yield "\n".join(data)


def _sse_lines(pieces: Iterator[str]) -> Iterator[str]:
    open_line: list[str] = []
    after_cr = False
    for piece in pieces:
        if not piece:
            continue
        if after_cr and piece.startswith("\n"):
            piece = piece[1:]
            after_cr = False
            if not piece:
                continue
        after_cr = piece.endswith("\r")
        first, *rest = piece.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        open_line.append(first)
        for following in rest:
            yield "".join(open_line)
            open_line = [following]
    if any(open_line):
        yield "".join(open_line)


__all__ = [
    "BridgeUnavailableError",
    "HttpBrainBridge",
    "describe_url",
    "parse_endpoint",
]

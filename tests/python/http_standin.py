"""A stand-in MCP server on loopback whose every byte a test decides.

``http.server`` answers politely; the bridge has to survive servers that do
not. Each connection carries one request. ``on(method, reply)`` replaces the
answer to one JSON-RPC method: ``reply`` gets the socket and the parsed request
and writes what it likes, or nothing. Every wait of a reply ends with
``close()``, so no thread outlives its test.
"""

from __future__ import annotations

import json
import socket
import threading
from collections.abc import Callable
from typing import Any, NamedTuple

TOOLS = [{"name": "brain_note", "inputSchema": {}}, {"name": "brain_search", "inputSchema": {}}]


class Clock:
    """Put in place of the ``time`` of a module: it moves when a test moves it."""

    def __init__(self) -> None:
        self.now = 1000.0

    def monotonic(self) -> float:
        return self.now


class Request(NamedTuple):
    target: str
    headers: dict[str, str]
    body: dict[str, Any]
    raw: bytes

    @property
    def method(self) -> str:
        return self.body.get("method", "")


Reply = Callable[[socket.socket, Request], None]


def http(status: str, body: bytes = b"", headers: dict[str, str] | None = None) -> bytes:
    fields = {"Content-Length": str(len(body)), **(headers or {})}
    head = "".join(f"{name}: {value}\r\n" for name, value in fields.items())
    return f"HTTP/1.1 {status}\r\n{head}\r\n".encode() + body


def result(request: Request, value: Any) -> bytes:
    return json.dumps({"jsonrpc": "2.0", "id": request.body["id"], "result": value}).encode()


def send_json(value: Any, headers: dict[str, str] | None = None) -> Reply:
    def reply(conn: socket.socket, request: Request) -> None:
        fields = {"Content-Type": "application/json", **(headers or {})}
        conn.sendall(http("200 OK", result(request, value), fields))

    return reply


def send_raw(data: bytes) -> Reply:
    return lambda conn, _request: conn.sendall(data)


def send_sse(render: Callable[[Request], bytes]) -> Reply:
    """An event stream without a length: it ends when the connection does."""

    def reply(conn: socket.socket, request: Request) -> None:
        conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n" + render(request))

    return reply


class StandIn:
    def __init__(self) -> None:
        self.requests: list[Request] = []
        self.connections = 0
        self.closing = threading.Event()
        self._replies: dict[str, Reply] = {
            "initialize": send_json({"protocolVersion": "2025-06-18"}),
            "notifications/initialized": send_raw(http("204 No Content")),
            "tools/list": send_json({"tools": TOOLS}),
            "tools/call": send_json({"content": [{"type": "text", "text": "ok"}]}),
        }
        self._threads: list[threading.Thread] = []
        self._listener = socket.create_server(("127.0.0.1", 0))
        self._listener.settimeout(0.05)
        self.port = self._listener.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}/mcp"
        self._accepting = threading.Thread(target=self._accept, daemon=True)
        self._accepting.start()

    def on(self, method: str, reply: Reply) -> None:
        self._replies[method] = reply

    def calls(self, method: str) -> list[Request]:
        return [request for request in self.requests if request.method == method]

    def hang(self, _conn: socket.socket, _request: Request) -> None:
        """A reply that never comes."""
        self.closing.wait(60)

    def close(self) -> None:
        self.closing.set()
        self._accepting.join(5)
        self._listener.close()
        for thread in self._threads:
            thread.join(5)

    def _accept(self) -> None:
        while not self.closing.is_set():
            try:
                conn, _address = self._listener.accept()
            except TimeoutError:
                continue
            except OSError:
                return
            self.connections += 1
            thread = threading.Thread(target=self._serve, args=(conn,), daemon=True)
            self._threads.append(thread)
            thread.start()

    def _serve(self, conn: socket.socket) -> None:
        with conn:
            conn.settimeout(10)
            try:
                request = _read(conn)
                if request is None:
                    return
                self.requests.append(request)
                self._replies[request.method](conn, request)
            except OSError:
                return  # the client left; some tests make it


def _read(conn: socket.socket) -> Request | None:
    data = b""
    while b"\r\n\r\n" not in data:
        piece = conn.recv(65536)
        if not piece:
            return None
        data += piece
    head, _, body = data.partition(b"\r\n\r\n")
    first, *lines = head.decode("latin-1").split("\r\n")
    headers = {}
    for line in lines:
        name, _, value = line.partition(":")
        headers[name.strip().lower()] = value.strip()
    while len(body) < int(headers.get("content-length", "0")):
        piece = conn.recv(65536)
        if not piece:
            return None
        body += piece
    return Request(first.split(" ")[1], headers, json.loads(body), body)
